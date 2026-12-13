/**
 * Dameng Database (DM8 / 达梦数据库) Adapter using official pure-JS `dmdb` driver.
 * Supports Schema/Table/View hierarchy, paginated CRUD, DDL inspection, and SQL console.
 */
import dmdb from 'dmdb'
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

dmdb.outFormat = dmdb.OUT_FORMAT_OBJECT
dmdb.fetchAsString = [dmdb.CLOB]

const EXEC_OPTS: dmdb.ExecuteOptions = {
  outFormat: dmdb.OUT_FORMAT_OBJECT,
  autoCommit: true
}

function pickField(row: Record<string, unknown>, ...keys: string[]): unknown {
  for (const k of keys) {
    if (k in row && row[k] !== undefined) return row[k]
    const upper = k.toUpperCase()
    if (upper in row && row[upper] !== undefined) return row[upper]
    const lower = k.toLowerCase()
    if (lower in row && row[lower] !== undefined) return row[lower]
  }
  return undefined
}

export class DamengAdapter implements DbAdapter {
  private config: DbConnectionConfig
  private endpoint: DbResolvedEndpoint
  private conn: dmdb.Connection | null = null
  private currentSchema = ''

  constructor(config: DbConnectionConfig, endpoint: DbResolvedEndpoint) {
    this.config = config
    this.endpoint = endpoint
  }

  private getConn(): dmdb.Connection {
    if (!this.conn) throw new Error('达梦数据库尚未连接')
    return this.conn
  }

  async connect(): Promise<{ serverVersion: string; defaultDatabase?: string }> {
    const attrs: dmdb.ConnectionAttributes = {
      connectString: `dm://${this.endpoint.host}:${this.endpoint.port}`,
      user: this.config.username || 'SYSDBA',
      password: this.config.password || '',
      loginTimeout: 15,
      autoCommit: true
    }
    if (this.config.database?.trim()) {
      attrs.schema = this.config.database.trim()
    }

    this.conn = await dmdb.getConnection(attrs)

    let serverVersion = 'DM8'
    try {
      const verRes = await this.conn.execute<Record<string, unknown>>(
        'SELECT BANNER FROM V$VERSION WHERE ROWNUM = 1',
        [],
        EXEC_OPTS
      )
      const banner = pickField(verRes.rows?.[0] || {}, 'BANNER')
      if (banner) serverVersion = String(banner).trim().slice(0, 48)
    } catch {
      try {
        const idRes = await this.conn.execute<Record<string, unknown>>(
          'SELECT ID_CODE FROM V$VERSION WHERE ROWNUM = 1',
          [],
          EXEC_OPTS
        )
        const idCode = pickField(idRes.rows?.[0] || {}, 'ID_CODE')
        if (idCode) serverVersion = `DM ${String(idCode).trim()}`
      } catch {
        // keep DM8
      }
    }

    try {
      const schRes = await this.conn.execute<Record<string, unknown>>(
        'SELECT SYS_CONTEXT(\'USERENV\', \'CURRENT_SCHEMA\') AS SCH FROM DUAL',
        [],
        EXEC_OPTS
      )
      this.currentSchema = String(
        pickField(schRes.rows?.[0] || {}, 'SCH') ||
          this.config.database?.trim() ||
          this.config.username ||
          'SYSDBA'
      )
    } catch {
      this.currentSchema = this.config.database?.trim() || this.config.username || 'SYSDBA'
    }

    return {
      serverVersion,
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
    try {
      const res = await conn.execute<Record<string, unknown>>(
        `
        SELECT
          s.NAME AS NAME,
          COUNT(t.TABLE_NAME) AS TABLE_COUNT
        FROM SYSOBJECTS s
        LEFT JOIN ALL_TABLES t ON t.OWNER = s.NAME
        WHERE s.TYPE$ = 'SCH'
          AND s.NAME NOT IN ('SYS', 'SYSAUDITOR', 'SYSSSO', 'CTISYS', 'SYSGEO', 'SYSGEO2')
        GROUP BY s.NAME
        ORDER BY CASE WHEN s.NAME = SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') THEN 0 ELSE 1 END, s.NAME
        `,
        [],
        EXEC_OPTS
      )
      return (res.rows || []).map((r) => ({
        name: String(pickField(r, 'NAME') || ''),
        tableCount: Number(pickField(r, 'TABLE_COUNT') || 0)
      }))
    } catch {
      // Fallback for restricted user permissions
      const res = await conn.execute<Record<string, unknown>>(
        `
        SELECT OWNER AS NAME, COUNT(*) AS TABLE_COUNT
        FROM ALL_TABLES
        GROUP BY OWNER
        ORDER BY OWNER
        `,
        [],
        EXEC_OPTS
      )
      const list = (res.rows || []).map((r) => ({
        name: String(pickField(r, 'NAME') || ''),
        tableCount: Number(pickField(r, 'TABLE_COUNT') || 0)
      }))
      if (this.currentSchema && !list.some((d) => d.name === this.currentSchema)) {
        list.unshift({ name: this.currentSchema, tableCount: 0 })
      }
      return list
    }
  }

  async listTables(schema: string): Promise<DbTableInfo[]> {
    const conn = this.getConn()
    const owner = schema || this.currentSchema

    const [tblRes, viewRes] = await Promise.all([
      conn.execute<Record<string, unknown>>(
        `
        SELECT
          t.TABLE_NAME AS NAME,
          t.NUM_ROWS AS ROW_COUNT,
          c.COMMENTS AS COMMENTS
        FROM ALL_TABLES t
        LEFT JOIN ALL_TAB_COMMENTS c
          ON c.OWNER = t.OWNER AND c.TABLE_NAME = t.TABLE_NAME
        WHERE t.OWNER = ?
        ORDER BY t.TABLE_NAME
        `,
        [owner],
        EXEC_OPTS
      ),
      conn
        .execute<Record<string, unknown>>(
          `
          SELECT VIEW_NAME AS NAME
          FROM ALL_VIEWS
          WHERE OWNER = ?
          ORDER BY VIEW_NAME
          `,
          [owner],
          EXEC_OPTS
        )
        .catch(() => ({ rows: [] as Record<string, unknown>[] }))
    ])

    const tables: DbTableInfo[] = (tblRes.rows || []).map((r) => ({
      name: String(pickField(r, 'NAME') || ''),
      schema: owner,
      type: 'table',
      rowCount:
        pickField(r, 'ROW_COUNT') != null ? Number(pickField(r, 'ROW_COUNT')) : undefined,
      comment: pickField(r, 'COMMENTS') ? String(pickField(r, 'COMMENTS')) : undefined
    }))

    const views: DbTableInfo[] = (viewRes.rows || []).map((r) => ({
      name: String(pickField(r, 'NAME') || ''),
      schema: owner,
      type: 'view'
    }))

    return [...tables, ...views]
  }

  async getTableStructure(schema: string, table: string): Promise<DbTableStructure> {
    const conn = this.getConn()
    const owner = schema || this.currentSchema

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
        WHERE c.OWNER = ? AND c.TABLE_NAME = ?
        ORDER BY c.COLUMN_ID
        `,
        [owner, table],
        EXEC_OPTS
      ),
      conn
        .execute<Record<string, unknown>>(
          `
          SELECT cols.COLUMN_NAME AS NAME
          FROM ALL_CONSTRAINTS cons
          JOIN ALL_CONS_COLUMNS cols
            ON cons.OWNER = cols.OWNER AND cons.CONSTRAINT_NAME = cols.CONSTRAINT_NAME
          WHERE cons.OWNER = ? AND cons.TABLE_NAME = ? AND cons.CONSTRAINT_TYPE = 'P'
          `,
          [owner, table],
          EXEC_OPTS
        )
        .catch(() => ({ rows: [] as Record<string, unknown>[] })),
      conn
        .execute<Record<string, unknown>>(
          `
          SELECT
            i.INDEX_NAME AS NAME,
            i.UNIQUENESS AS UNIQUENESS,
            i.INDEX_TYPE AS INDEX_TYPE,
            ic.COLUMN_NAME AS COLUMN_NAME
          FROM ALL_INDEXES i
          JOIN ALL_IND_COLUMNS ic
            ON i.OWNER = ic.INDEX_OWNER AND i.INDEX_NAME = ic.INDEX_NAME
          WHERE i.TABLE_OWNER = ? AND i.TABLE_NAME = ?
          ORDER BY i.INDEX_NAME, ic.COLUMN_POSITION
          `,
          [owner, table],
          EXEC_OPTS
        )
        .catch(() => ({ rows: [] as Record<string, unknown>[] }))
    ])

    const pkSet = new Set((pkRes.rows || []).map((r) => String(pickField(r, 'NAME') || '')))

    const columns: DbColumnInfo[] = (colRes.rows || []).map((c) => {
      const name = String(pickField(c, 'NAME') || '')
      const dt = String(pickField(c, 'DATA_TYPE') || '')
      const len = pickField(c, 'DATA_LENGTH')
      const prec = pickField(c, 'DATA_PRECISION')
      const scale = pickField(c, 'DATA_SCALE')
      let fullType = dt
      if ((dt === 'NUMBER' || dt === 'DECIMAL' || dt === 'NUMERIC') && prec != null) {
        fullType = scale != null ? `${dt}(${prec},${scale})` : `${dt}(${prec})`
      } else if (dt.includes('CHAR') && len != null) {
        fullType = `${dt}(${len})`
      }
      const defVal = pickField(c, 'DEFAULT_VAL')
      return {
        name,
        dataType: dt,
        fullType,
        nullable: String(pickField(c, 'NULLABLE')) === 'Y',
        isPrimaryKey: pkSet.has(name),
        defaultValue: defVal != null ? String(defVal).trim() : null,
        comment: pickField(c, 'COMMENTS') ? String(pickField(c, 'COMMENTS')) : undefined
      }
    })

    const idxMap = new Map<string, DbIndexInfo>()
    for (const r of idxRes.rows || []) {
      const name = String(pickField(r, 'NAME') || '')
      const colName = String(pickField(r, 'COLUMN_NAME') || '')
      const existing = idxMap.get(name)
      if (existing) {
        existing.columns.push(colName)
      } else {
        idxMap.set(name, {
          name,
          columns: [colName],
          unique: String(pickField(r, 'UNIQUENESS')) === 'UNIQUE',
          primary: false,
          type: pickField(r, 'INDEX_TYPE') ? String(pickField(r, 'INDEX_TYPE')) : undefined
        })
      }
    }

    let ddl = ''
    try {
      const ddlRes = await conn.execute<Record<string, unknown>>(
        `SELECT DBMS_METADATA.GET_DDL('TABLE', ?, ?) AS DDL FROM DUAL`,
        [table, owner],
        EXEC_OPTS
      )
      ddl = String(pickField(ddlRes.rows?.[0] || {}, 'DDL') || '').trim()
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
    const owner = req.database || this.currentSchema
    const structure = await this.getTableStructure(owner, req.table)
    const qualified = `${quoteOracleId(owner)}.${quoteOracleId(req.table)}`
    const whereSql = req.whereClause?.trim() ? ` WHERE ${req.whereClause.trim()}` : ''
    const orderSql = req.orderBy
      ? ` ORDER BY ${quoteOracleId(req.orderBy)} ${req.orderDir === 'DESC' ? 'DESC' : 'ASC'}`
      : ''

    const limit = Math.max(1, Math.min(1000, req.pageSize || 100))
    const offset = Math.max(0, ((req.page || 1) - 1) * limit)

    const cntRes = await conn.execute<Record<string, unknown>>(
      `SELECT COUNT(*) AS CNT FROM ${qualified}${whereSql}`,
      [],
      EXEC_OPTS
    )
    const total = Number(pickField(cntRes.rows?.[0] || {}, 'CNT') || 0)

    const sql = `SELECT * FROM ${qualified}${whereSql}${orderSql} LIMIT ${offset}, ${limit}`
    const dataRes = await conn.execute<Record<string, unknown>>(sql, [], EXEC_OPTS)

    return {
      columns: structure.columns,
      rows: (dataRes.rows || []).map((r) => serializeRow(r)),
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
    const placeholders = entries.map(() => '?').join(', ')
    const params = entries.map(([, v]) => v)
    const sql = `INSERT INTO ${qualified} (${cols}) VALUES (${placeholders})`
    const res = await conn.execute(sql, params, EXEC_OPTS)
    return { affectedRows: res.rowsAffected || 0, sql }
  }

  async updateRow(req: DbRowUpdateRequest): Promise<{ affectedRows: number; sql: string }> {
    const conn = this.getConn()
    const qualified = `${quoteOracleId(req.database)}.${quoteOracleId(req.table)}`
    const changes = Object.entries(req.changes)
    const pks = Object.entries(req.primaryKeys)
    if (changes.length === 0) return { affectedRows: 0, sql: '' }
    if (pks.length === 0) throw new Error('缺少主键或定位条件，无法安全更新')

    const params: unknown[] = []
    const setSql = changes
      .map(([k, v]) => {
        params.push(v)
        return `${quoteOracleId(k)} = ?`
      })
      .join(', ')

    const whereParts: string[] = []
    for (const [k, v] of pks) {
      if (v === null || v === undefined) {
        whereParts.push(`${quoteOracleId(k)} IS NULL`)
      } else {
        params.push(v)
        whereParts.push(`${quoteOracleId(k)} = ?`)
      }
    }

    const sql = `UPDATE ${qualified} SET ${setSql} WHERE ${whereParts.join(' AND ')}`
    const res = await conn.execute(sql, params, EXEC_OPTS)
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
      const params: unknown[] = []
      const whereParts: string[] = []
      for (const [k, v] of entries) {
        if (v === null || v === undefined) {
          whereParts.push(`${quoteOracleId(k)} IS NULL`)
        } else {
          params.push(v)
          whereParts.push(`${quoteOracleId(k)} = ?`)
        }
      }
      lastSql = `DELETE FROM ${qualified} WHERE ${whereParts.join(' AND ')}`
      const res = await conn.execute(lastSql, params, EXEC_OPTS)
      total += res.rowsAffected || 0
    }

    return { affectedRows: total, sql: lastSql }
  }

  async createDatabase(name: string): Promise<void> {
    await this.getConn().execute(`CREATE SCHEMA ${quoteOracleId(name)}`, [], EXEC_OPTS)
  }

  async dropTable(schema: string, table: string): Promise<void> {
    await this.getConn().execute(
      `DROP TABLE ${quoteOracleId(schema)}.${quoteOracleId(table)}`,
      [],
      EXEC_OPTS
    )
  }

  async truncateTable(schema: string, table: string): Promise<void> {
    await this.getConn().execute(
      `TRUNCATE TABLE ${quoteOracleId(schema)}.${quoteOracleId(table)}`,
      [],
      EXEC_OPTS
    )
  }

  async executeQuery(schema: string | undefined, sql: string): Promise<DbQueryResult> {
    const start = Date.now()
    const conn = this.getConn()
    if (schema) {
      try {
        await conn.execute(`SET SCHEMA ${quoteOracleId(schema)}`, [], EXEC_OPTS)
      } catch {
        // ignore if schema switch fails
      }
    }
    const cleanSql = sql.trim().replace(/;+\s*$/, '')
    const res = await conn.execute<Record<string, unknown>>(cleanSql, [], EXEC_OPTS)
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
