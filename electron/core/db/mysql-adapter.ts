import mysql from 'mysql2/promise'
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
import { quoteMysqlId, serializeRow } from './sql-helpers'

export class MysqlAdapter implements DbAdapter {
  private config: DbConnectionConfig
  private endpoint: DbResolvedEndpoint
  private pool: mysql.Pool | null = null

  constructor(config: DbConnectionConfig, endpoint: DbResolvedEndpoint) {
    this.config = config
    this.endpoint = endpoint
  }

  private getPool(): mysql.Pool {
    if (!this.pool) throw new Error('数据库尚未连接')
    return this.pool
  }

  async connect(): Promise<{ serverVersion: string; defaultDatabase?: string }> {
    this.pool = mysql.createPool({
      host: this.endpoint.host,
      port: this.endpoint.port,
      user: this.config.username || 'root',
      password: this.config.password || '',
      database: this.config.database?.trim() || undefined,
      ssl: this.config.ssl ? { rejectUnauthorized: false } : undefined,
      connectTimeout: 15000,
      waitForConnections: true,
      connectionLimit: 5,
      multipleStatements: true,
      dateStrings: true
    })

    const [rows] = await this.pool.query<mysql.RowDataPacket[]>(
      'SELECT VERSION() AS ver, DATABASE() AS db'
    )
    const ver = String(rows[0]?.ver || 'MySQL')
    const defaultDatabase = rows[0]?.db ? String(rows[0].db) : this.config.database?.trim() || undefined
    return { serverVersion: ver, defaultDatabase }
  }

  async disconnect(): Promise<void> {
    if (this.pool) {
      await this.pool.end().catch(() => {})
      this.pool = null
    }
  }

  async listDatabases(): Promise<DbDatabaseInfo[]> {
    const [rows] = await this.getPool().query<mysql.RowDataPacket[]>(`
      SELECT
        s.SCHEMA_NAME AS name,
        s.DEFAULT_CHARACTER_SET_NAME AS charset,
        s.DEFAULT_COLLATION_NAME AS collation,
        COUNT(t.TABLE_NAME) AS tableCount,
        COALESCE(SUM(t.DATA_LENGTH + t.INDEX_LENGTH), 0) AS sizeBytes
      FROM information_schema.SCHEMATA s
      LEFT JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = s.SCHEMA_NAME
      GROUP BY s.SCHEMA_NAME, s.DEFAULT_CHARACTER_SET_NAME, s.DEFAULT_COLLATION_NAME
      ORDER BY s.SCHEMA_NAME
    `)

    return rows.map((r) => ({
      name: String(r.name),
      charset: r.charset ? String(r.charset) : undefined,
      collation: r.collation ? String(r.collation) : undefined,
      tableCount: Number(r.tableCount || 0),
      sizeBytes: Number(r.sizeBytes || 0)
    }))
  }

  async listTables(database: string): Promise<DbTableInfo[]> {
    const [rows] = await this.getPool().query<mysql.RowDataPacket[]>(
      `
      SELECT
        TABLE_NAME AS name,
        TABLE_TYPE AS tableType,
        ENGINE AS engine,
        TABLE_ROWS AS rowCount,
        DATA_LENGTH AS dataLength,
        TABLE_COMMENT AS comment
      FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = ?
      ORDER BY TABLE_TYPE, TABLE_NAME
      `,
      [database]
    )

    return rows.map((r) => ({
      name: String(r.name),
      type: String(r.tableType || '').toUpperCase().includes('VIEW') ? 'view' : 'table',
      engine: r.engine ? String(r.engine) : undefined,
      rowCount: r.rowCount != null ? Number(r.rowCount) : undefined,
      dataLength: r.dataLength != null ? Number(r.dataLength) : undefined,
      comment: r.comment ? String(r.comment) : undefined
    }))
  }

  async getTableStructure(database: string, table: string): Promise<DbTableStructure> {
    const pool = this.getPool()
    const [colRows] = await pool.query<mysql.RowDataPacket[]>(
      `
      SELECT
        COLUMN_NAME AS name,
        DATA_TYPE AS dataType,
        COLUMN_TYPE AS fullType,
        IS_NULLABLE AS isNullable,
        COLUMN_KEY AS columnKey,
        EXTRA AS extra,
        COLUMN_DEFAULT AS defaultValue,
        COLUMN_COMMENT AS comment
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
      ORDER BY ORDINAL_POSITION
      `,
      [database, table]
    )

    const columns: DbColumnInfo[] = colRows.map((c) => ({
      name: String(c.name),
      dataType: String(c.dataType || ''),
      fullType: String(c.fullType || c.dataType || ''),
      nullable: String(c.isNullable) === 'YES',
      isPrimaryKey: String(c.columnKey) === 'PRI',
      isAutoIncrement: String(c.extra || '').toLowerCase().includes('auto_increment'),
      defaultValue: c.defaultValue !== null && c.defaultValue !== undefined ? String(c.defaultValue) : null,
      comment: c.comment ? String(c.comment) : undefined
    }))

    const [idxRows] = await pool.query<mysql.RowDataPacket[]>(
      `
      SELECT
        INDEX_NAME AS name,
        COLUMN_NAME AS columnName,
        NON_UNIQUE AS nonUnique,
        INDEX_TYPE AS type
      FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
      ORDER BY INDEX_NAME, SEQ_IN_INDEX
      `,
      [database, table]
    )

    const idxMap = new Map<string, DbIndexInfo>()
    for (const r of idxRows) {
      const name = String(r.name)
      const existing = idxMap.get(name)
      if (existing) {
        existing.columns.push(String(r.columnName))
      } else {
        idxMap.set(name, {
          name,
          columns: [String(r.columnName)],
          unique: Number(r.nonUnique) === 0,
          primary: name === 'PRIMARY',
          type: r.type ? String(r.type) : undefined
        })
      }
    }

    let ddl = ''
    try {
      const [ddlRows] = await pool.query<mysql.RowDataPacket[]>(
        `SHOW CREATE TABLE ${quoteMysqlId(database)}.${quoteMysqlId(table)}`
      )
      const first = ddlRows[0] || {}
      ddl = String(first['Create Table'] || first['Create View'] || '')
    } catch {
      ddl = ''
    }

    return {
      database,
      table,
      columns,
      indexes: Array.from(idxMap.values()),
      ddl
    }
  }

  async getTableData(req: DbTableDataRequest): Promise<DbTableDataResult> {
    const start = Date.now()
    const pool = this.getPool()
    const structure = await this.getTableStructure(req.database, req.table)
    const qualified = `${quoteMysqlId(req.database)}.${quoteMysqlId(req.table)}`
    const whereSql = req.whereClause?.trim() ? ` WHERE ${req.whereClause.trim()}` : ''
    const orderSql = req.orderBy
      ? ` ORDER BY ${quoteMysqlId(req.orderBy)} ${req.orderDir === 'DESC' ? 'DESC' : 'ASC'}`
      : ''

    const limit = Math.max(1, Math.min(1000, req.pageSize || 100))
    const offset = Math.max(0, ((req.page || 1) - 1) * limit)

    const [countRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM ${qualified}${whereSql}`
    )
    const total = Number(countRows[0]?.cnt || 0)

    const sql = `SELECT * FROM ${qualified}${whereSql}${orderSql} LIMIT ${limit} OFFSET ${offset}`
    const [dataRows] = await pool.query<mysql.RowDataPacket[]>(sql)

    return {
      columns: structure.columns,
      rows: dataRows.map((r) => serializeRow(r)),
      total,
      page: req.page || 1,
      pageSize: limit,
      executionMs: Date.now() - start,
      sql
    }
  }

  async insertRow(req: DbRowInsertRequest): Promise<{ affectedRows: number; sql: string }> {
    const entries = Object.entries(req.values).filter(([, v]) => v !== undefined)
    const qualified = `${quoteMysqlId(req.database)}.${quoteMysqlId(req.table)}`
    if (entries.length === 0) {
      const sql = `INSERT INTO ${qualified} () VALUES ()`
      const [res] = await this.getPool().query<mysql.ResultSetHeader>(sql)
      return { affectedRows: res.affectedRows, sql }
    }

    const cols = entries.map(([k]) => quoteMysqlId(k)).join(', ')
    const placeholders = entries.map(() => '?').join(', ')
    const values = entries.map(([, v]) => v)
    const sql = `INSERT INTO ${qualified} (${cols}) VALUES (${placeholders})`
    const [res] = await this.getPool().query<mysql.ResultSetHeader>(sql, values)
    return { affectedRows: res.affectedRows, sql }
  }

  async updateRow(req: DbRowUpdateRequest): Promise<{ affectedRows: number; sql: string }> {
    const changeEntries = Object.entries(req.changes)
    const pkEntries = Object.entries(req.primaryKeys)
    if (changeEntries.length === 0) return { affectedRows: 0, sql: '' }
    if (pkEntries.length === 0) {
      throw new Error('缺少定位条件，无法安全更新该行')
    }

    const qualified = `${quoteMysqlId(req.database)}.${quoteMysqlId(req.table)}`
    const setSql = changeEntries.map(([k]) => `${quoteMysqlId(k)} = ?`).join(', ')
    const params: unknown[] = changeEntries.map(([, v]) => v)
    const whereParts: string[] = []
    for (const [k, v] of pkEntries) {
      if (v === null || v === undefined) {
        whereParts.push(`${quoteMysqlId(k)} IS NULL`)
      } else {
        whereParts.push(`${quoteMysqlId(k)} = ?`)
        params.push(v)
      }
    }

    const sql = `UPDATE ${qualified} SET ${setSql} WHERE ${whereParts.join(' AND ')} LIMIT 1`
    const [res] = await this.getPool().query<mysql.ResultSetHeader>(sql, params)
    return { affectedRows: res.affectedRows, sql }
  }

  async deleteRows(req: DbRowDeleteRequest): Promise<{ affectedRows: number; sql: string }> {
    const qualified = `${quoteMysqlId(req.database)}.${quoteMysqlId(req.table)}`
    let totalAffected = 0
    let lastSql = ''

    for (const pkObj of req.primaryKeysList) {
      const entries = Object.entries(pkObj)
      if (entries.length === 0) continue
      const params: unknown[] = []
      const whereParts: string[] = []
      for (const [k, v] of entries) {
        if (v === null || v === undefined) {
          whereParts.push(`${quoteMysqlId(k)} IS NULL`)
        } else {
          whereParts.push(`${quoteMysqlId(k)} = ?`)
          params.push(v)
        }
      }
      lastSql = `DELETE FROM ${qualified} WHERE ${whereParts.join(' AND ')} LIMIT 1`
      const [res] = await this.getPool().query<mysql.ResultSetHeader>(lastSql, params)
      totalAffected += res.affectedRows
    }

    return { affectedRows: totalAffected, sql: lastSql }
  }

  async createDatabase(name: string, charset = 'utf8mb4'): Promise<void> {
    await this.getPool().query(
      `CREATE DATABASE ${quoteMysqlId(name)} CHARACTER SET ${charset.replace(/[^a-zA-Z0-9_]/g, '')}`
    )
  }

  async dropTable(database: string, table: string): Promise<void> {
    await this.getPool().query(`DROP TABLE ${quoteMysqlId(database)}.${quoteMysqlId(table)}`)
  }

  async truncateTable(database: string, table: string): Promise<void> {
    await this.getPool().query(`TRUNCATE TABLE ${quoteMysqlId(database)}.${quoteMysqlId(table)}`)
  }

  async executeQuery(database: string | undefined, sql: string): Promise<DbQueryResult> {
    const start = Date.now()
    const conn = await this.getPool().getConnection()
    try {
      if (database) {
        await conn.query(`USE ${quoteMysqlId(database)}`)
      }
      const [result, fields] = await conn.query(sql)
      const executionMs = Date.now() - start

      if (Array.isArray(result)) {
        // Handle multipleStatements returning nested arrays: show the last result set
        const last =
          result.length > 0 && Array.isArray(result[result.length - 1])
            ? (result[result.length - 1] as mysql.RowDataPacket[])
            : (result as mysql.RowDataPacket[])

        if (Array.isArray(last) && (last.length === 0 || !('affectedRows' in last))) {
          const rows = last.map((r) => serializeRow(r))
          const cols =
            rows.length > 0
              ? Object.keys(rows[0])
              : Array.isArray(fields)
                ? fields
                    .filter((f): f is mysql.FieldPacket => Boolean(f && 'name' in f))
                    .map((f) => f.name)
                : []
          return {
            columns: cols,
            rows,
            executionMs,
            sql,
            message: `查询成功，返回 ${rows.length} 行`
          }
        }
      }

      const header = (Array.isArray(result) ? result[result.length - 1] : result) as mysql.ResultSetHeader
      const affected = Number(header?.affectedRows || 0)
      return {
        columns: [],
        rows: [],
        affectedRows: affected,
        executionMs,
        sql,
        message: `执行成功，影响 ${affected} 行${header?.insertId ? `（自增 ID: ${header.insertId}）` : ''}`
      }
    } finally {
      conn.release()
    }
  }
}
