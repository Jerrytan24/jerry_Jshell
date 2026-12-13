/**
 * KingbaseES (人大金仓 V8 / V9) Database Adapter.
 * Uses PostgreSQL wire protocol (`pg`) with full compatibility for both KingbaseES
 * PG-compatibility mode and Oracle-compatibility mode (`pg_catalog` & `sys_catalog`).
 */
import { Pool } from 'pg'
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
import { quotePgId, serializeRow, splitSchemaTable } from './sql-helpers'

const KINGBASE_SYSTEM_SCHEMAS = [
  'pg_catalog',
  'information_schema',
  'sys_catalog',
  'sys',
  'sysaudit',
  'sysmac',
  'anon',
  'xlog_record_read',
  'dbms_sql',
  'perf',
  'src_restrict'
]

export class KingbaseAdapter implements DbAdapter {
  private config: DbConnectionConfig
  private endpoint: DbResolvedEndpoint
  private pools = new Map<string, Pool>()
  private defaultDb: string

  constructor(config: DbConnectionConfig, endpoint: DbResolvedEndpoint) {
    this.config = config
    this.endpoint = endpoint
    this.defaultDb = config.database?.trim() || 'TEST'
  }

  private getPoolForDatabase(database?: string): Pool {
    const dbName = database?.trim() || this.defaultDb
    const existing = this.pools.get(dbName)
    if (existing) return existing

    const pool = new Pool({
      host: this.endpoint.host,
      port: this.endpoint.port,
      user: this.config.username || 'SYSTEM',
      password: this.config.password || '',
      database: dbName,
      ssl: this.config.ssl ? { rejectUnauthorized: false } : undefined,
      connectionTimeoutMillis: 15000,
      max: 5
    })
    this.pools.set(dbName, pool)
    return pool
  }

  async connect(): Promise<{ serverVersion: string; defaultDatabase?: string }> {
    const pool = this.getPoolForDatabase(this.defaultDb)
    const res = await pool.query('SELECT version() AS ver, current_database() AS db')
    const rawVer = String(res.rows[0]?.ver || 'KingbaseES')
    const shortVer = rawVer.split(' on ')[0]?.trim() || rawVer.slice(0, 48)
    const db = String(res.rows[0]?.db || this.defaultDb)
    this.defaultDb = db
    return { serverVersion: shortVer, defaultDatabase: db }
  }

  async disconnect(): Promise<void> {
    const list = Array.from(this.pools.values())
    this.pools.clear()
    await Promise.all(list.map((p) => p.end().catch(() => {})))
  }

  async listDatabases(): Promise<DbDatabaseInfo[]> {
    const pool = this.getPoolForDatabase(this.defaultDb)
    try {
      const res = await pool.query(`
        SELECT
          d.datname AS name,
          pg_encoding_to_char(d.encoding) AS charset,
          d.datcollate AS collation,
          pg_database_size(d.datname) AS size_bytes
        FROM pg_database d
        WHERE d.datistemplate = false
        ORDER BY d.datname
      `)
      return res.rows.map((r) => ({
        name: String(r.name),
        charset: r.charset ? String(r.charset) : undefined,
        collation: r.collation ? String(r.collation) : undefined,
        sizeBytes: Number(r.size_bytes || 0)
      }))
    } catch {
      // Fallback to KingbaseES sys_catalog
      const res = await pool.query(`
        SELECT
          d.datname AS name,
          sys_encoding_to_char(d.encoding) AS charset,
          d.datcollate AS collation,
          sys_database_size(d.datname) AS size_bytes
        FROM sys_database d
        WHERE d.datistemplate = false
        ORDER BY d.datname
      `)
      return res.rows.map((r) => ({
        name: String(r.name),
        charset: r.charset ? String(r.charset) : undefined,
        collation: r.collation ? String(r.collation) : undefined,
        sizeBytes: Number(r.size_bytes || 0)
      }))
    }
  }

  async listTables(database: string): Promise<DbTableInfo[]> {
    const pool = this.getPoolForDatabase(database)
    const excluded = KINGBASE_SYSTEM_SCHEMAS.map((s) => `'${s}'`).join(', ')
    const res = await pool.query(`
      SELECT
        t.table_schema AS schema_name,
        t.table_name AS table_name,
        t.table_type AS table_type,
        COALESCE(c.reltuples::bigint, 0) AS row_estimate,
        pg_relation_size(c.oid) AS data_length,
        obj_description(c.oid) AS comment
      FROM information_schema.tables t
      LEFT JOIN pg_namespace n ON n.nspname = t.table_schema
      LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = t.table_name
      WHERE lower(t.table_schema) NOT IN (${excluded})
        AND lower(t.table_schema) NOT LIKE 'pg_%'
        AND lower(t.table_schema) NOT LIKE 'sys_%'
      ORDER BY t.table_schema, t.table_type, t.table_name
    `)

    return res.rows.map((r) => {
      const schema = String(r.schema_name)
      const tableName = String(r.table_name)
      return {
        name: schema.toLowerCase() === 'public' ? tableName : `${schema}.${tableName}`,
        schema,
        type: String(r.table_type || '').toUpperCase().includes('VIEW') ? 'view' : 'table',
        rowCount:
          r.row_estimate != null && Number(r.row_estimate) >= 0
            ? Number(r.row_estimate)
            : undefined,
        dataLength: r.data_length != null ? Number(r.data_length) : undefined,
        comment: r.comment ? String(r.comment) : undefined
      }
    })
  }

  async getTableStructure(database: string, tableRef: string): Promise<DbTableStructure> {
    const pool = this.getPoolForDatabase(database)
    const { schema, table } = splitSchemaTable(tableRef, 'public')

    const colRes = await pool.query(
      `
      SELECT
        c.column_name AS name,
        c.data_type AS data_type,
        c.udt_name AS udt_name,
        c.character_maximum_length AS char_len,
        c.numeric_precision AS num_prec,
        c.numeric_scale AS num_scale,
        c.is_nullable AS is_nullable,
        c.column_default AS default_value,
        col_description((quote_ident(c.table_schema) || '.' || quote_ident(c.table_name))::regclass, c.ordinal_position) AS comment
      FROM information_schema.columns c
      WHERE c.table_schema = $1 AND c.table_name = $2
      ORDER BY c.ordinal_position
      `,
      [schema, table]
    )

    const pkRes = await pool
      .query(
        `
        SELECT a.attname AS column_name
        FROM pg_index i
        JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
        WHERE i.indrelid = (quote_ident($1) || '.' || quote_ident($2))::regclass
          AND i.indisprimary
        `,
        [schema, table]
      )
      .catch(() => ({ rows: [] as Array<{ column_name: string }> }))

    const pkSet = new Set(pkRes.rows.map((r) => String(r.column_name)))

    const columns: DbColumnInfo[] = colRes.rows.map((c) => {
      const baseType = String(c.udt_name || c.data_type)
      let fullType = baseType
      if (c.char_len) fullType = `${baseType}(${c.char_len})`
      else if (c.num_prec && c.num_scale != null && baseType === 'numeric') {
        fullType = `numeric(${c.num_prec},${c.num_scale})`
      }
      const def =
        c.default_value !== null && c.default_value !== undefined
          ? String(c.default_value)
          : null
      return {
        name: String(c.name),
        dataType: String(c.data_type),
        fullType,
        nullable: String(c.is_nullable) === 'YES',
        isPrimaryKey: pkSet.has(String(c.name)),
        isAutoIncrement: Boolean(def && def.includes('nextval(')),
        defaultValue: def,
        comment: c.comment ? String(c.comment) : undefined
      }
    })

    const idxRes = await pool
      .query(
        `
        SELECT
          i.relname AS name,
          ix.indisunique AS is_unique,
          ix.indisprimary AS is_primary,
          am.amname AS index_type,
          array_agg(a.attname ORDER BY array_position(ix.indkey, a.attnum)) AS cols
        FROM pg_class t
        JOIN pg_namespace n ON n.oid = t.relnamespace
        JOIN pg_index ix ON t.oid = ix.indrelid
        JOIN pg_class i ON i.oid = ix.indexrelid
        JOIN pg_am am ON am.oid = i.relam
        JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(ix.indkey)
        WHERE n.nspname = $1 AND t.relname = $2
        GROUP BY i.relname, ix.indisunique, ix.indisprimary, am.amname
        ORDER BY i.relname
        `,
        [schema, table]
      )
      .catch(() => ({ rows: [] as any[] }))

    const indexes: DbIndexInfo[] = idxRes.rows.map((r) => ({
      name: String(r.name),
      columns: Array.isArray(r.cols) ? r.cols.map(String) : [],
      unique: Boolean(r.is_unique),
      primary: Boolean(r.is_primary),
      type: r.index_type ? String(r.index_type) : undefined
    }))

    const colLines = columns.map((c) => {
      const parts = [
        `  ${quotePgId(c.name)} ${c.fullType}`,
        c.nullable ? '' : 'NOT NULL',
        c.defaultValue !== null ? `DEFAULT ${c.defaultValue}` : ''
      ].filter(Boolean)
      return parts.join(' ')
    })
    if (pkSet.size > 0) {
      colLines.push(`  PRIMARY KEY (${Array.from(pkSet).map(quotePgId).join(', ')})`)
    }
    const ddl = `CREATE TABLE ${quotePgId(schema)}.${quotePgId(table)} (\n${colLines.join(',\n')}\n);`

    return { database, table: tableRef, columns, indexes, ddl }
  }

  private qualify(tableRef: string): string {
    const { schema, table } = splitSchemaTable(tableRef, 'public')
    return `${quotePgId(schema)}.${quotePgId(table)}`
  }

  async getTableData(req: DbTableDataRequest): Promise<DbTableDataResult> {
    const start = Date.now()
    const pool = this.getPoolForDatabase(req.database)
    const structure = await this.getTableStructure(req.database, req.table)
    const qualified = this.qualify(req.table)
    const whereSql = req.whereClause?.trim() ? ` WHERE ${req.whereClause.trim()}` : ''
    const orderSql = req.orderBy
      ? ` ORDER BY ${quotePgId(req.orderBy)} ${req.orderDir === 'DESC' ? 'DESC' : 'ASC'}`
      : ''

    const limit = Math.max(1, Math.min(1000, req.pageSize || 100))
    const offset = Math.max(0, ((req.page || 1) - 1) * limit)

    const countRes = await pool.query(`SELECT COUNT(*)::bigint AS cnt FROM ${qualified}${whereSql}`)
    const total = Number(countRes.rows[0]?.cnt || 0)

    const sql = `SELECT * FROM ${qualified}${whereSql}${orderSql} LIMIT ${limit} OFFSET ${offset}`
    const dataRes = await pool.query(sql)

    return {
      columns: structure.columns,
      rows: dataRes.rows.map((r) => serializeRow(r)),
      total,
      page: req.page || 1,
      pageSize: limit,
      executionMs: Date.now() - start,
      sql
    }
  }

  async insertRow(req: DbRowInsertRequest): Promise<{ affectedRows: number; sql: string }> {
    const pool = this.getPoolForDatabase(req.database)
    const qualified = this.qualify(req.table)
    const entries = Object.entries(req.values).filter(([, v]) => v !== undefined)
    if (entries.length === 0) {
      const sql = `INSERT INTO ${qualified} DEFAULT VALUES`
      const res = await pool.query(sql)
      return { affectedRows: res.rowCount || 0, sql }
    }
    const cols = entries.map(([k]) => quotePgId(k)).join(', ')
    const placeholders = entries.map((_, i) => `$${i + 1}`).join(', ')
    const params = entries.map(([, v]) => v)
    const sql = `INSERT INTO ${qualified} (${cols}) VALUES (${placeholders})`
    const res = await pool.query(sql, params)
    return { affectedRows: res.rowCount || 0, sql }
  }

  async updateRow(req: DbRowUpdateRequest): Promise<{ affectedRows: number; sql: string }> {
    const pool = this.getPoolForDatabase(req.database)
    const qualified = this.qualify(req.table)
    const changes = Object.entries(req.changes)
    const pks = Object.entries(req.primaryKeys)
    if (changes.length === 0) return { affectedRows: 0, sql: '' }
    if (pks.length === 0) throw new Error('缺少主键或定位条件，无法安全更新')

    const params: unknown[] = []
    const setSql = changes
      .map(([k, v]) => {
        params.push(v)
        return `${quotePgId(k)} = $${params.length}`
      })
      .join(', ')

    const whereParts: string[] = []
    for (const [k, v] of pks) {
      if (v === null || v === undefined) {
        whereParts.push(`${quotePgId(k)} IS NULL`)
      } else {
        params.push(v)
        whereParts.push(`${quotePgId(k)} = $${params.length}`)
      }
    }

    const sql = `UPDATE ${qualified} SET ${setSql} WHERE ${whereParts.join(' AND ')}`
    const res = await pool.query(sql, params)
    return { affectedRows: res.rowCount || 0, sql }
  }

  async deleteRows(req: DbRowDeleteRequest): Promise<{ affectedRows: number; sql: string }> {
    const pool = this.getPoolForDatabase(req.database)
    const qualified = this.qualify(req.table)
    let total = 0
    let lastSql = ''

    for (const pkObj of req.primaryKeysList) {
      const entries = Object.entries(pkObj)
      if (entries.length === 0) continue
      const params: unknown[] = []
      const whereParts: string[] = []
      for (const [k, v] of entries) {
        if (v === null || v === undefined) {
          whereParts.push(`${quotePgId(k)} IS NULL`)
        } else {
          params.push(v)
          whereParts.push(`${quotePgId(k)} = $${params.length}`)
        }
      }
      lastSql = `DELETE FROM ${qualified} WHERE ${whereParts.join(' AND ')}`
      const res = await pool.query(lastSql, params)
      total += res.rowCount || 0
    }

    return { affectedRows: total, sql: lastSql }
  }

  async createDatabase(name: string): Promise<void> {
    await this.getPoolForDatabase(this.defaultDb).query(`CREATE DATABASE ${quotePgId(name)}`)
  }

  async dropTable(database: string, table: string): Promise<void> {
    await this.getPoolForDatabase(database).query(`DROP TABLE ${this.qualify(table)}`)
  }

  async truncateTable(database: string, table: string): Promise<void> {
    await this.getPoolForDatabase(database).query(`TRUNCATE TABLE ${this.qualify(table)}`)
  }

  async executeQuery(database: string | undefined, sql: string): Promise<DbQueryResult> {
    const start = Date.now()
    const pool = this.getPoolForDatabase(database)
    const raw = await pool.query(sql)
    const res = Array.isArray(raw) ? raw[raw.length - 1] : raw
    const executionMs = Date.now() - start

    if (res.fields && res.fields.length > 0) {
      return {
        columns: res.fields.map((f: { name: string }) => f.name),
        rows: (res.rows || []).map((r: Record<string, unknown>) => serializeRow(r)),
        executionMs,
        sql,
        message: `查询成功，返回 ${res.rows?.length || 0} 行`
      }
    }

    return {
      columns: [],
      rows: [],
      affectedRows: res.rowCount ?? 0,
      executionMs,
      sql,
      message: `执行成功（${res.command || 'SQL'}），影响 ${res.rowCount ?? 0} 行`
    }
  }
}
