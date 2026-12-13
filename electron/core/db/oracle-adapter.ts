/**
 * Oracle Database Adapter using node-oracledb Pure JS Thin Mode (no Instant Client required).
 */
import oracledb from 'oracledb'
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
import { quoteOracleId, serializeRow } from './sql-helpers'

oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT
oracledb.autoCommit = true
oracledb.fetchAsString = [oracledb.CLOB]

export class OracleAdapter implements DbAdapter {
  private config: DbConnectionConfig
  private endpoint: DbResolvedEndpoint
  private conn: oracledb.Connection | null = null
  private currentSchema = ''

  constructor(config: DbConnectionConfig, endpoint: DbResolvedEndpoint) {
    this.config = config
    this.endpoint = endpoint
  }

  private getConn(): oracledb.Connection {
    if (!this.conn) throw new Error('Oracle 数据库尚未连接')
    return this.conn
  }

  async connect(): Promise<{ serverVersion: string; defaultDatabase?: string }> {
    const serviceName = this.config.database?.trim() || 'ORCL'
    const connectString = `${this.endpoint.host}:${this.endpoint.port}/${serviceName}`

    this.conn = await oracledb.getConnection({
      user: this.config.username || '',
      password: this.config.password || '',
      connectString,
      connectTimeout: 15
    })

    const res = await this.conn.execute<Record<string, unknown>>(
      'SELECT USER AS CURRENT_SCHEMA FROM DUAL'
    )
    this.currentSchema = String(res.rows?.[0]?.CURRENT_SCHEMA || this.config.username || '').toUpperCase()
    const version = this.conn.oracleServerVersionString || 'Oracle'
    return {
      serverVersion: `Oracle ${version}`,
      defaultDatabase: this.currentSchema
    }
  }

  async disconnect(): Promise<void> {
    if (this.conn) {
      await this.conn.close().catch(() => {})
      this.conn = null
    }
  }

  async listDatabases(): Promise<DbDatabaseInfo[]> {
    const conn = this.getConn()
    const res = await conn.execute<Record<string, unknown>>(`
      SELECT
        u.USERNAME AS NAME,
        COUNT(t.TABLE_NAME) AS TABLE_COUNT
      FROM ALL_USERS u
      LEFT JOIN ALL_TABLES t ON t.OWNER = u.USERNAME
      GROUP BY u.USERNAME
      HAVING COUNT(t.TABLE_NAME) > 0 OR u.USERNAME = USER
      ORDER BY CASE WHEN u.USERNAME = USER THEN 0 ELSE 1 END, u.USERNAME
    `)

    return (res.rows || []).map((r) => ({
      name: String(r.NAME),
      tableCount: Number(r.TABLE_COUNT || 0)
    }))
  }

  async listTables(schema: string): Promise<DbTableInfo[]> {
    const conn = this.getConn()
    const owner = (schema || this.currentSchema).toUpperCase()

    const [tblRes, viewRes] = await Promise.all([
      conn.execute<Record<string, unknown>>(
        `
        SELECT
          t.TABLE_NAME AS NAME,
          t.NUM_ROWS AS ROW_COUNT,
          c.COMMENTS AS COMMENTS
        FROM ALL_TABLES t
        LEFT JOIN ALL_TAB_COMMENTS c ON c.OWNER = t.OWNER AND c.TABLE_NAME = t.TABLE_NAME
        WHERE t.OWNER = :owner
        ORDER BY t.TABLE_NAME
        `,
        { owner }
      ),
      conn.execute<Record<string, unknown>>(
        `
        SELECT VIEW_NAME AS NAME
        FROM ALL_VIEWS
        WHERE OWNER = :owner
        ORDER BY VIEW_NAME
        `,
        { owner }
      )
    ])

    const tables: DbTableInfo[] = (tblRes.rows || []).map((r) => ({
      name: String(r.NAME),
      schema: owner,
      type: 'table',
      rowCount: r.ROW_COUNT != null ? Number(r.ROW_COUNT) : undefined,
      comment: r.COMMENTS ? String(r.COMMENTS) : undefined
    }))

    const views: DbTableInfo[] = (viewRes.rows || []).map((r) => ({
      name: String(r.NAME),
      schema: owner,
      type: 'view'
    }))

    return [...tables, ...views]
  }

  async getTableStructure(schema: string, table: string): Promise<DbTableStructure> {
    const conn = this.getConn()
    const owner = (schema || this.currentSchema).toUpperCase()

    const [colRes, pkRes, idxRes] = await Promise.all([
      conn.execute<Record<string, unknown>>(
        `
        SELECT
          c.COLUMN_NAME AS NAME,
          c.DATA_TYPE AS DATA_TYPE,
          c.DATA_LENGTH AS DATA_LENGTH,
          c.DATA_PRECISION AS DATA_PRECISION,
          c.DATA_SCALE AS DATA_SCALE,
          c.NULLABLE AS NULLABLE,
          c.DATA_DEFAULT AS DEFAULT_VAL,
          cc.COMMENTS AS COMMENTS
        FROM ALL_TAB_COLUMNS c
        LEFT JOIN ALL_COL_COMMENTS cc
          ON cc.OWNER = c.OWNER AND cc.TABLE_NAME = c.TABLE_NAME AND cc.COLUMN_NAME = c.COLUMN_NAME
        WHERE c.OWNER = :owner AND c.TABLE_NAME = :tbl
        ORDER BY c.COLUMN_ID
        `,
        { owner, tbl: table }
      ),
      conn.execute<Record<string, unknown>>(
        `
        SELECT cols.COLUMN_NAME AS NAME
        FROM ALL_CONSTRAINTS cons
        JOIN ALL_CONS_COLUMNS cols
          ON cons.OWNER = cols.OWNER AND cons.CONSTRAINT_NAME = cols.CONSTRAINT_NAME
        WHERE cons.OWNER = :owner AND cons.TABLE_NAME = :tbl AND cons.CONSTRAINT_TYPE = 'P'
        `,
        { owner, tbl: table }
      ),
      conn.execute<Record<string, unknown>>(
        `
        SELECT
          i.INDEX_NAME AS NAME,
          i.UNIQUENESS AS UNIQUENESS,
          i.INDEX_TYPE AS INDEX_TYPE,
          ic.COLUMN_NAME AS COLUMN_NAME
        FROM ALL_INDEXES i
        JOIN ALL_IND_COLUMNS ic
          ON i.OWNER = ic.INDEX_OWNER AND i.INDEX_NAME = ic.INDEX_NAME
        WHERE i.TABLE_OWNER = :owner AND i.TABLE_NAME = :tbl
        ORDER BY i.INDEX_NAME, ic.COLUMN_POSITION
        `,
        { owner, tbl: table }
      )
    ])

    const pkSet = new Set((pkRes.rows || []).map((r) => String(r.NAME)))

    const columns: DbColumnInfo[] = (colRes.rows || []).map((c) => {
      const dt = String(c.DATA_TYPE || '')
      let fullType = dt
      if (dt === 'NUMBER' && c.DATA_PRECISION != null) {
        fullType = c.DATA_SCALE != null ? `NUMBER(${c.DATA_PRECISION},${c.DATA_SCALE})` : `NUMBER(${c.DATA_PRECISION})`
      } else if (dt.includes('CHAR') && c.DATA_LENGTH != null) {
        fullType = `${dt}(${c.DATA_LENGTH})`
      }
      return {
        name: String(c.NAME),
        dataType: dt,
        fullType,
        nullable: String(c.NULLABLE) === 'Y',
        isPrimaryKey: pkSet.has(String(c.NAME)),
        defaultValue: c.DEFAULT_VAL != null ? String(c.DEFAULT_VAL).trim() : null,
        comment: c.COMMENTS ? String(c.COMMENTS) : undefined
      }
    })

    const idxMap = new Map<string, DbIndexInfo>()
    for (const r of idxRes.rows || []) {
      const name = String(r.NAME)
      const existing = idxMap.get(name)
      if (existing) {
        existing.columns.push(String(r.COLUMN_NAME))
      } else {
        idxMap.set(name, {
          name,
          columns: [String(r.COLUMN_NAME)],
          unique: String(r.UNIQUENESS) === 'UNIQUE',
          primary: false,
          type: r.INDEX_TYPE ? String(r.INDEX_TYPE) : undefined
        })
      }
    }

    let ddl = ''
    try {
      const ddlRes = await conn.execute<Record<string, unknown>>(
        `SELECT DBMS_METADATA.GET_DDL('TABLE', :tbl, :owner) AS DDL FROM DUAL`,
        { tbl: table, owner }
      )
      ddl = String(ddlRes.rows?.[0]?.DDL || '').trim()
    } catch {
      const lines = columns.map(
        (c) => `  ${quoteOracleId(c.name)} ${c.fullType}${c.nullable ? '' : ' NOT NULL'}`
      )
      ddl = `CREATE TABLE ${quoteOracleId(owner)}.${quoteOracleId(table)} (\n${lines.join(',\n')}\n);`
    }

    return {
      database: owner,
      table,
      columns,
      indexes: Array.from(idxMap.values()),
      ddl
    }
  }

  async getTableData(req: DbTableDataRequest): Promise<DbTableDataResult> {
    const start = Date.now()
    const conn = this.getConn()
    const owner = (req.database || this.currentSchema).toUpperCase()
    const structure = await this.getTableStructure(owner, req.table)
    const qualified = `${quoteOracleId(owner)}.${quoteOracleId(req.table)}`
    const whereSql = req.whereClause?.trim() ? ` WHERE ${req.whereClause.trim()}` : ''
    const orderSql = req.orderBy
      ? ` ORDER BY ${quoteOracleId(req.orderBy)} ${req.orderDir === 'DESC' ? 'DESC' : 'ASC'}`
      : ''

    const limit = Math.max(1, Math.min(1000, req.pageSize || 100))
    const offset = Math.max(0, ((req.page || 1) - 1) * limit)

    const cntRes = await conn.execute<Record<string, unknown>>(
      `SELECT COUNT(*) AS CNT FROM ${qualified}${whereSql}`
    )
    const total = Number(cntRes.rows?.[0]?.CNT || 0)

    const sql = `SELECT * FROM ${qualified}${whereSql}${orderSql} OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`
    let dataRes: oracledb.Result<Record<string, unknown>>
    try {
      dataRes = await conn.execute<Record<string, unknown>>(sql)
    } catch {
      // Fallback for Oracle 11g which lacks OFFSET/FETCH
      const fallbackSql = `SELECT * FROM (SELECT t__.*, ROWNUM AS r__ FROM (SELECT * FROM ${qualified}${whereSql}${orderSql}) t__ WHERE ROWNUM <= ${offset + limit}) WHERE r__ > ${offset}`
      dataRes = await conn.execute<Record<string, unknown>>(fallbackSql)
    }

    return {
      columns: structure.columns,
      rows: (dataRes.rows || []).map((r) => {
        const clean = { ...r }
        delete clean.R__
        return serializeRow(clean)
      }),
      total,
      page: req.page || 1,
      pageSize: limit,
      executionMs: Date.now() - start,
      sql
    }
  }

  async insertRow(req: DbRowInsertRequest): Promise<{ affectedRows: number; sql: string }> {
    const conn = this.getConn()
    const qualified = `${quoteOracleId(req.database)}.${quoteOracleId(req.table)}`
    const entries = Object.entries(req.values).filter(([, v]) => v !== undefined)
    const cols = entries.map(([k]) => quoteOracleId(k)).join(', ')
    const binds: Record<string, unknown> = {}
    const placeholders = entries
      .map(([, v], i) => {
        binds[`p${i}`] = v
        return `:p${i}`
      })
      .join(', ')
    const sql = `INSERT INTO ${qualified} (${cols}) VALUES (${placeholders})`
    const res = await conn.execute(sql, binds)
    return { affectedRows: res.rowsAffected || 0, sql }
  }

  async updateRow(req: DbRowUpdateRequest): Promise<{ affectedRows: number; sql: string }> {
    const conn = this.getConn()
    const qualified = `${quoteOracleId(req.database)}.${quoteOracleId(req.table)}`
    const changes = Object.entries(req.changes)
    const pks = Object.entries(req.primaryKeys)
    if (changes.length === 0) return { affectedRows: 0, sql: '' }
    if (pks.length === 0) throw new Error('缺少主键条件，无法安全更新')

    const binds: Record<string, unknown> = {}
    let idx = 0
    const setSql = changes
      .map(([k, v]) => {
        const key = `p${idx++}`
        binds[key] = v
        return `${quoteOracleId(k)} = :${key}`
      })
      .join(', ')

    const whereParts: string[] = []
    for (const [k, v] of pks) {
      if (v === null || v === undefined) {
        whereParts.push(`${quoteOracleId(k)} IS NULL`)
      } else {
        const key = `p${idx++}`
        binds[key] = v
        whereParts.push(`${quoteOracleId(k)} = :${key}`)
      }
    }

    const sql = `UPDATE ${qualified} SET ${setSql} WHERE ${whereParts.join(' AND ')}`
    const res = await conn.execute(sql, binds)
    return { affectedRows: res.rowsAffected || 0, sql }
  }

  async deleteRows(req: DbRowDeleteRequest): Promise<{ affectedRows: number; sql: string }> {
    const conn = this.getConn()
    const qualified = `${quoteOracleId(req.database)}.${quoteOracleId(req.table)}`
    let total = 0
    let lastSql = ''

    for (const pkObj of req.primaryKeysList) {
      const entries = Object.entries(pkObj)
      if (entries.length === 0) continue
      const binds: Record<string, unknown> = {}
      const whereParts: string[] = []
      entries.forEach(([k, v], i) => {
        if (v === null || v === undefined) {
          whereParts.push(`${quoteOracleId(k)} IS NULL`)
        } else {
          binds[`p${i}`] = v
          whereParts.push(`${quoteOracleId(k)} = :p${i}`)
        }
      })
      lastSql = `DELETE FROM ${qualified} WHERE ${whereParts.join(' AND ')}`
      const res = await conn.execute(lastSql, binds)
      total += res.rowsAffected || 0
    }

    return { affectedRows: total, sql: lastSql }
  }

  async createDatabase(_name: string): Promise<void> {
    throw new Error('Oracle 请在 SQL 控制台中通过 CREATE USER / TABLESPACE 创建 Schema')
  }

  async dropTable(schema: string, table: string): Promise<void> {
    await this.getConn().execute(`DROP TABLE ${quoteOracleId(schema)}.${quoteOracleId(table)}`)
  }

  async truncateTable(schema: string, table: string): Promise<void> {
    await this.getConn().execute(`TRUNCATE TABLE ${quoteOracleId(schema)}.${quoteOracleId(table)}`)
  }

  async executeQuery(schema: string | undefined, sql: string): Promise<DbQueryResult> {
    const start = Date.now()
    const conn = this.getConn()
    if (schema) {
      try {
        await conn.execute(`ALTER SESSION SET CURRENT_SCHEMA = ${quoteOracleId(schema)}`)
      } catch {
        // ignore if privilege missing
      }
    }
    const cleanSql = sql.trim().replace(/;+\s*$/, '')
    const res = await conn.execute<Record<string, unknown>>(cleanSql)
    const executionMs = Date.now() - start

    if (res.metaData && res.metaData.length > 0) {
      return {
        columns: res.metaData.map((m) => m.name),
        rows: (res.rows || []).map((r) => serializeRow(r)),
        executionMs,
        sql: cleanSql,
        message: `查询成功，返回 ${res.rows?.length || 0} 行`
      }
    }

    return {
      columns: [],
      rows: [],
      affectedRows: res.rowsAffected ?? 0,
      executionMs,
      sql: cleanSql,
      message: `执行成功，影响 ${res.rowsAffected ?? 0} 行`
    }
  }
}
