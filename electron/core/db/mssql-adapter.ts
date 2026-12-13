/**
 * Microsoft SQL Server (MSSQL) Adapter using pure-JS `mssql` (tedious TDS driver).
 * Supports multi-database browsing, schema.table hierarchy, OFFSET/FETCH pagination,
 * parameterized CRUD, structure/index/DDL inspection, and T-SQL execution.
 */
import sql from 'mssql'
import type {
  DbColumnInfo,
  DbConnectionConfig,
  DbDatabaseInfo,
  DbIndexInfo,
  DbQueryResult,
  DbRowDeleteRequest,
  DbRowInsertRequest,
  DbRowUpdateRequest,
  DbTableDataRequest,
  DbTableDataResult,
  DbTableInfo,
  DbTableStructure
} from '../../../src/shared/types'
import type { DbAdapter, DbResolvedEndpoint } from './types'
import { quoteMssqlId, serializeRow, splitSchemaTable } from './sql-helpers'

export class MssqlAdapter implements DbAdapter {
  private config: DbConnectionConfig
  private endpoint: DbResolvedEndpoint
  private pools = new Map<string, sql.ConnectionPool>()
  private defaultDb: string

  constructor(config: DbConnectionConfig, endpoint: DbResolvedEndpoint) {
    this.config = config
    this.endpoint = endpoint
    this.defaultDb = config.database?.trim() || 'master'
  }

  private async getPoolForDatabase(database?: string): Promise<sql.ConnectionPool> {
    const dbName = database?.trim() || this.defaultDb
    const existing = this.pools.get(dbName)
    if (existing && existing.connected) return existing

    const pool = new sql.ConnectionPool({
      server: this.endpoint.host,
      port: this.endpoint.port,
      user: this.config.username || 'sa',
      password: this.config.password || '',
      database: dbName,
      connectionTimeout: 15000,
      requestTimeout: 30000,
      options: {
        encrypt: Boolean(this.config.ssl),
        trustServerCertificate: true,
        enableArithAbort: true
      }
    })

    await pool.connect()
    this.pools.set(dbName, pool)
    return pool
  }

  async connect(): Promise<{ serverVersion: string; defaultDatabase?: string }> {
    const pool = await this.getPoolForDatabase(this.defaultDb)
    const res = await pool
      .request()
      .query('SELECT @@VERSION AS ver, DB_NAME() AS db')
    const rawVer = String(res.recordset?.[0]?.ver || 'SQL Server')
    const firstLine = rawVer.split(/\r?\n/)[0]?.trim() || 'SQL Server'
    const db = String(res.recordset?.[0]?.db || this.defaultDb)
    this.defaultDb = db
    return {
      serverVersion: firstLine.slice(0, 52),
      defaultDatabase: db
    }
  }

  async disconnect(): Promise<void> {
    const list = Array.from(this.pools.values())
    this.pools.clear()
    await Promise.all(list.map((p) => p.close().catch(() => {})))
  }

  async listDatabases(): Promise<DbDatabaseInfo[]> {
    const pool = await this.getPoolForDatabase(this.defaultDb)
    try {
      const res = await pool.request().query(`
        SELECT
          d.name AS name,
          d.collation_name AS collation,
          COALESCE(SUM(CAST(mf.size AS BIGINT)) * 8192, 0) AS sizeBytes
        FROM sys.databases d
        LEFT JOIN sys.master_files mf ON mf.database_id = d.database_id
        WHERE d.state = 0
        GROUP BY d.name, d.collation_name
        ORDER BY CASE WHEN d.name IN ('master', 'tempdb', 'model', 'msdb') THEN 1 ELSE 0 END, d.name
      `)
      return (res.recordset || []).map((r) => ({
        name: String(r.name),
        collation: r.collation ? String(r.collation) : undefined,
        sizeBytes: Number(r.sizeBytes || 0)
      }))
    } catch {
      // Azure SQL / restricted login fallback
      const res = await pool.request().query('SELECT DB_NAME() AS name')
      return (res.recordset || []).map((r) => ({ name: String(r.name) }))
    }
  }

  async listTables(database: string): Promise<DbTableInfo[]> {
    const pool = await this.getPoolForDatabase(database)
    const res = await pool.request().query(`
      SELECT
        s.name AS schemaName,
        o.name AS tableName,
        o.type AS objType,
        SUM(CASE WHEN p.index_id IN (0, 1) THEN p.rows ELSE 0 END) AS rowCount,
        CAST(ep.value AS NVARCHAR(400)) AS comment
      FROM sys.objects o
      JOIN sys.schemas s ON s.schema_id = o.schema_id
      LEFT JOIN sys.partitions p ON p.object_id = o.object_id
      LEFT JOIN sys.extended_properties ep
        ON ep.major_id = o.object_id AND ep.minor_id = 0 AND ep.name = 'MS_Description'
      WHERE o.type IN ('U', 'V') AND o.is_ms_shipped = 0
      GROUP BY s.name, o.name, o.type, CAST(ep.value AS NVARCHAR(400))
      ORDER BY o.type, s.name, o.name
    `)

    return (res.recordset || []).map((r) => {
      const schema = String(r.schemaName)
      const name = String(r.tableName)
      const isView = String(r.objType).trim() === 'V'
      return {
        name: schema.toLowerCase() === 'dbo' ? name : `${schema}.${name}`,
        schema,
        type: isView ? 'view' : 'table',
        rowCount: isView ? undefined : Number(r.rowCount || 0),
        comment: r.comment ? String(r.comment) : undefined
      }
    })
  }

  private qualify(tableRef: string): string {
    const { schema, table } = splitSchemaTable(tableRef, 'dbo')
    return `${quoteMssqlId(schema)}.${quoteMssqlId(table)}`
  }

  async getTableStructure(database: string, tableRef: string): Promise<DbTableStructure> {
    const pool = await this.getPoolForDatabase(database)
    const { schema, table } = splitSchemaTable(tableRef, 'dbo')

    const colRes = await pool
      .request()
      .input('schema', sql.NVarChar, schema)
      .input('table', sql.NVarChar, table)
      .query(`
        SELECT
          c.name AS name,
          t.name AS dataType,
          c.max_length AS maxLength,
          c.precision AS numPrec,
          c.scale AS numScale,
          c.is_nullable AS isNullable,
          c.is_identity AS isIdentity,
          dc.definition AS defaultValue,
          CAST(ep.value AS NVARCHAR(400)) AS comment
        FROM sys.columns c
        JOIN sys.types t ON t.user_type_id = c.user_type_id
        JOIN sys.objects o ON o.object_id = c.object_id
        JOIN sys.schemas s ON s.schema_id = o.schema_id
        LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id
        LEFT JOIN sys.extended_properties ep
          ON ep.major_id = c.object_id AND ep.minor_id = c.column_id AND ep.name = 'MS_Description'
        WHERE s.name = @schema AND o.name = @table
        ORDER BY c.column_id
      `)

    const idxRes = await pool
      .request()
      .input('schema', sql.NVarChar, schema)
      .input('table', sql.NVarChar, table)
      .query(`
        SELECT
          i.name AS indexName,
          i.is_unique AS isUnique,
          i.is_primary_key AS isPrimary,
          i.type_desc AS indexType,
          c.name AS colName
        FROM sys.indexes i
        JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
        JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
        JOIN sys.objects o ON o.object_id = i.object_id
        JOIN sys.schemas s ON s.schema_id = o.schema_id
        WHERE s.name = @schema AND o.name = @table AND i.name IS NOT NULL AND ic.is_included_column = 0
        ORDER BY i.name, ic.key_ordinal
      `)

    const pkSet = new Set<string>()
    const idxMap = new Map<string, DbIndexInfo>()
    for (const r of idxRes.recordset || []) {
      const idxName = String(r.indexName)
      const colName = String(r.colName)
      if (r.isPrimary) pkSet.add(colName)
      const existing = idxMap.get(idxName)
      if (existing) {
        existing.columns.push(colName)
      } else {
        idxMap.set(idxName, {
          name: idxName,
          columns: [colName],
          unique: Boolean(r.isUnique),
          primary: Boolean(r.isPrimary),
          type: r.indexType ? String(r.indexType) : undefined
        })
      }
    }

    const columns: DbColumnInfo[] = (colRes.recordset || []).map((c) => {
      const dt = String(c.dataType)
      let fullType = dt
      if (dt === 'nvarchar' || dt === 'nchar') {
        const len = Number(c.maxLength)
        fullType = len < 0 ? `${dt}(MAX)` : `${dt}(${len / 2})`
      } else if (dt === 'varchar' || dt === 'char' || dt === 'varbinary' || dt === 'binary') {
        const len = Number(c.maxLength)
        fullType = len < 0 ? `${dt}(MAX)` : `${dt}(${len})`
      } else if (dt === 'decimal' || dt === 'numeric') {
        fullType = `${dt}(${c.numPrec},${c.numScale})`
      }
      return {
        name: String(c.name),
        dataType: dt,
        fullType,
        nullable: Boolean(c.isNullable),
        isPrimaryKey: pkSet.has(String(c.name)),
        isAutoIncrement: Boolean(c.isIdentity),
        defaultValue: c.defaultValue != null ? String(c.defaultValue) : null,
        comment: c.comment ? String(c.comment) : undefined
      }
    })

    const colLines = columns.map((c) => {
      const parts = [
        `  ${quoteMssqlId(c.name)} ${c.fullType}`,
        c.isAutoIncrement ? 'IDENTITY(1,1)' : '',
        c.nullable ? 'NULL' : 'NOT NULL',
        c.defaultValue !== null ? `DEFAULT ${c.defaultValue}` : ''
      ].filter(Boolean)
      return parts.join(' ')
    })
    if (pkSet.size > 0) {
      colLines.push(`  PRIMARY KEY (${Array.from(pkSet).map(quoteMssqlId).join(', ')})`)
    }
    const ddl = `CREATE TABLE ${quoteMssqlId(schema)}.${quoteMssqlId(table)} (\n${colLines.join(',\n')}\n);`

    return {
      database,
      table: tableRef,
      columns,
      indexes: Array.from(idxMap.values()),
      ddl
    }
  }

  async getTableData(req: DbTableDataRequest): Promise<DbTableDataResult> {
    const start = Date.now()
    const pool = await this.getPoolForDatabase(req.database)
    const structure = await this.getTableStructure(req.database, req.table)
    const qualified = this.qualify(req.table)
    const whereSql = req.whereClause?.trim() ? ` WHERE ${req.whereClause.trim()}` : ''
    const orderSql = req.orderBy
      ? ` ORDER BY ${quoteMssqlId(req.orderBy)} ${req.orderDir === 'DESC' ? 'DESC' : 'ASC'}`
      : ' ORDER BY (SELECT NULL)'

    const limit = Math.max(1, Math.min(1000, req.pageSize || 100))
    const offset = Math.max(0, ((req.page || 1) - 1) * limit)

    const cntRes = await pool
      .request()
      .query(`SELECT COUNT(*) AS cnt FROM ${qualified}${whereSql}`)
    const total = Number(cntRes.recordset?.[0]?.cnt || 0)

    const querySql = `SELECT * FROM ${qualified}${whereSql}${orderSql} OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`
    const dataRes = await pool.request().query(querySql)

    return {
      columns: structure.columns,
      rows: (dataRes.recordset || []).map((r) => serializeRow(r)),
      total,
      page: req.page || 1,
      pageSize: limit,
      executionMs: Date.now() - start,
      sql: querySql
    }
  }

  async insertRow(req: DbRowInsertRequest): Promise<{ affectedRows: number; sql: string }> {
    const pool = await this.getPoolForDatabase(req.database)
    const qualified = this.qualify(req.table)
    const entries = Object.entries(req.values).filter(([, v]) => v !== undefined)
    if (entries.length === 0) {
      const querySql = `INSERT INTO ${qualified} DEFAULT VALUES`
      const res = await pool.request().query(querySql)
      return { affectedRows: res.rowsAffected?.[0] || 0, sql: querySql }
    }
    const request = pool.request()
    const cols = entries.map(([k]) => quoteMssqlId(k)).join(', ')
    const placeholders = entries
      .map(([, v], i) => {
        request.input(`p${i}`, v)
        return `@p${i}`
      })
      .join(', ')
    const querySql = `INSERT INTO ${qualified} (${cols}) VALUES (${placeholders})`
    const res = await request.query(querySql)
    return { affectedRows: res.rowsAffected?.[0] || 0, sql: querySql }
  }

  async updateRow(req: DbRowUpdateRequest): Promise<{ affectedRows: number; sql: string }> {
    const pool = await this.getPoolForDatabase(req.database)
    const qualified = this.qualify(req.table)
    const changes = Object.entries(req.changes)
    const pks = Object.entries(req.primaryKeys)
    if (changes.length === 0) return { affectedRows: 0, sql: '' }
    if (pks.length === 0) throw new Error('缺少主键或定位条件，无法安全更新')

    const request = pool.request()
    let idx = 0
    const setSql = changes
      .map(([k, v]) => {
        const p = `p${idx++}`
        request.input(p, v)
        return `${quoteMssqlId(k)} = @${p}`
      })
      .join(', ')

    const whereParts: string[] = []
    for (const [k, v] of pks) {
      if (v === null || v === undefined) {
        whereParts.push(`${quoteMssqlId(k)} IS NULL`)
      } else {
        const p = `p${idx++}`
        request.input(p, v)
        whereParts.push(`${quoteMssqlId(k)} = @${p}`)
      }
    }

    const querySql = `UPDATE TOP (1) ${qualified} SET ${setSql} WHERE ${whereParts.join(' AND ')}`
    const res = await request.query(querySql)
    return { affectedRows: res.rowsAffected?.[0] || 0, sql: querySql }
  }

  async deleteRows(req: DbRowDeleteRequest): Promise<{ affectedRows: number; sql: string }> {
    const pool = await this.getPoolForDatabase(req.database)
    const qualified = this.qualify(req.table)
    let total = 0
    let lastSql = ''

    for (const pkObj of req.primaryKeysList) {
      const entries = Object.entries(pkObj)
      if (entries.length === 0) continue
      const request = pool.request()
      const whereParts: string[] = []
      entries.forEach(([k, v], i) => {
        if (v === null || v === undefined) {
          whereParts.push(`${quoteMssqlId(k)} IS NULL`)
        } else {
          request.input(`p${i}`, v)
          whereParts.push(`${quoteMssqlId(k)} = @p${i}`)
        }
      })
      lastSql = `DELETE TOP (1) FROM ${qualified} WHERE ${whereParts.join(' AND ')}`
      const res = await request.query(lastSql)
      total += res.rowsAffected?.[0] || 0
    }

    return { affectedRows: total, sql: lastSql }
  }

  async createDatabase(name: string): Promise<void> {
    const pool = await this.getPoolForDatabase('master')
    await pool.request().query(`CREATE DATABASE ${quoteMssqlId(name)}`)
  }

  async dropTable(database: string, table: string): Promise<void> {
    const pool = await this.getPoolForDatabase(database)
    await pool.request().query(`DROP TABLE ${this.qualify(table)}`)
  }

  async truncateTable(database: string, table: string): Promise<void> {
    const pool = await this.getPoolForDatabase(database)
    await pool.request().query(`TRUNCATE TABLE ${this.qualify(table)}`)
  }

  async executeQuery(database: string | undefined, queryText: string): Promise<DbQueryResult> {
    const start = Date.now()
    const pool = await this.getPoolForDatabase(database)
    const res = await pool.request().query(queryText)
    const executionMs = Date.now() - start

    const lastSet =
      Array.isArray(res.recordsets) && res.recordsets.length > 0
        ? res.recordsets[res.recordsets.length - 1]
        : res.recordset

    if (lastSet && lastSet.columns) {
      const cols = Object.keys(lastSet.columns)
      const rows = lastSet.map((r) => serializeRow(r))
      return {
        columns: cols,
        rows,
        executionMs,
        sql: queryText,
        message: `查询成功，返回 ${rows.length} 行`
      }
    }

    const affected = (res.rowsAffected || []).reduce((sum, n) => sum + (n || 0), 0)
    return {
      columns: [],
      rows: [],
      affectedRows: affected,
      executionMs,
      sql: queryText,
      message: `执行成功，影响 ${affected} 行`
    }
  }
}
