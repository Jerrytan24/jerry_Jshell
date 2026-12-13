/**
 * IBM DB2 LUW Adapter using pure-JS DRDA driver `@justybase/db2` (zero clidriver / native build).
 * Supports SYSCAT schema/table/view browsing, paginated CRUD, index/DDL view, and SQL console.
 */
import { newConfig } from '@justybase/db2'
import { Db2CompatDatabase } from '@justybase/db2/compat'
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

function pick(row: Record<string, unknown>, ...keys: string[]): unknown {
  for (const k of keys) {
    if (k in row && row[k] !== undefined) return row[k]
    const up = k.toUpperCase()
    if (up in row && row[up] !== undefined) return row[up]
    const low = k.toLowerCase()
    if (low in row && row[low] !== undefined) return row[low]
  }
  return undefined
}

export class Db2Adapter implements DbAdapter {
  private config: DbConnectionConfig
  private endpoint: DbResolvedEndpoint
  private db: Db2CompatDatabase | null = null
  private currentSchema = ''

  constructor(config: DbConnectionConfig, endpoint: DbResolvedEndpoint) {
    this.config = config
    this.endpoint = endpoint
  }

  private getDb(): Db2CompatDatabase {
    if (!this.db) throw new Error('IBM DB2 数据库尚未连接')
    return this.db
  }

  async connect(): Promise<{ serverVersion: string; defaultDatabase?: string }> {
    const dbName = this.config.database?.trim()
    if (!dbName) {
      throw new Error('IBM DB2 需要填写目标数据库名称（如 SAMPLE 或 TESTDB）')
    }

    const cfg = newConfig()
    cfg.host = this.endpoint.host
    cfg.port = this.endpoint.port
    cfg.database = dbName
    cfg.user = this.config.username || 'db2inst1'
    cfg.password = this.config.password || ''
    cfg.useSsl = Boolean(this.config.ssl)
    cfg.timeoutMs = 15000

    this.db = await Db2CompatDatabase.open(cfg)

    let serverVersion = 'IBM DB2'
    try {
      const verRows = await this.db.query(
        'SELECT SERVICE_LEVEL FROM SYSIBMADM.ENV_INST_INFO FETCH FIRST 1 ROWS ONLY'
      )
      const level = pick(verRows[0] || {}, 'SERVICE_LEVEL')
      if (level) serverVersion = `DB2 ${String(level).trim()}`
    } catch {
      // ignore if SYSIBMADM privilege restricted
    }

    try {
      const schRows = await this.db.query(
        'SELECT CURRENT SCHEMA AS SCH FROM SYSIBM.SYSDUMMY1'
      )
      this.currentSchema = String(
        pick(schRows[0] || {}, 'SCH') || this.config.username || 'DB2INST1'
      )
        .trim()
        .toUpperCase()
    } catch {
      this.currentSchema = (this.config.username || 'DB2INST1').trim().toUpperCase()
    }

    return {
      serverVersion,
      defaultDatabase: this.currentSchema
    }
  }

  async disconnect(): Promise<void> {
    if (this.db) {
      await this.db.close().catch(() => {})
      this.db = null
    }
  }

  async listDatabases(): Promise<DbDatabaseInfo[]> {
    const db = this.getDb()
    const rows = await db.query(`
      SELECT
        RTRIM(s.SCHEMANAME) AS NAME,
        COUNT(t.TABNAME) AS TABLE_COUNT
      FROM SYSCAT.SCHEMATA s
      LEFT JOIN SYSCAT.TABLES t
        ON t.TABSCHEMA = s.SCHEMANAME AND t.TYPE IN ('T', 'V')
      WHERE s.SCHEMANAME NOT LIKE 'SYS%'
        AND RTRIM(s.SCHEMANAME) NOT IN ('SQLJ', 'NULLID', 'ERRORSCHEMA')
      GROUP BY s.SCHEMANAME
      ORDER BY CASE WHEN RTRIM(s.SCHEMANAME) = RTRIM(CURRENT SCHEMA) THEN 0 ELSE 1 END, s.SCHEMANAME
    `)

    return rows.map((r) => ({
      name: String(pick(r, 'NAME') || '').trim(),
      tableCount: Number(pick(r, 'TABLE_COUNT') || 0)
    }))
  }

  async listTables(schema: string): Promise<DbTableInfo[]> {
    const db = this.getDb()
    const owner = (schema || this.currentSchema).trim()
    const rows = await db.query(
      `
      SELECT
        RTRIM(TABNAME) AS NAME,
        TYPE AS OBJ_TYPE,
        CARD AS ROW_COUNT,
        REMARKS AS COMMENTS
      FROM SYSCAT.TABLES
      WHERE RTRIM(TABSCHEMA) = ? AND TYPE IN ('T', 'V')
      ORDER BY TYPE, TABNAME
      `,
      [owner]
    )

    return rows.map((r) => {
      const card = pick(r, 'ROW_COUNT')
      return {
        name: String(pick(r, 'NAME') || '').trim(),
        schema: owner,
        type: String(pick(r, 'OBJ_TYPE') || 'T').trim() === 'V' ? 'view' : 'table',
        rowCount: card != null && Number(card) >= 0 ? Number(card) : undefined,
        comment: pick(r, 'COMMENTS') ? String(pick(r, 'COMMENTS')).trim() : undefined
      }
    })
  }

  async getTableStructure(schema: string, table: string): Promise<DbTableStructure> {
    const db = this.getDb()
    const owner = (schema || this.currentSchema).trim()

    const [colRows, idxRows] = await Promise.all([
      db.query(
        `
        SELECT
          RTRIM(COLNAME) AS NAME,
          RTRIM(TYPENAME) AS DATA_TYPE,
          LENGTH AS DATA_LEN,
          SCALE AS DATA_SCALE,
          NULLS AS NULLABLE,
          KEYSEQ AS KEYSEQ,
          IDENTITY AS IS_IDENTITY,
          DEFAULT AS DEFAULT_VAL,
          REMARKS AS COMMENTS
        FROM SYSCAT.COLUMNS
        WHERE RTRIM(TABSCHEMA) = ? AND RTRIM(TABNAME) = ?
        ORDER BY COLNO
        `,
        [owner, table]
      ),
      db
        .query(
          `
          SELECT
            RTRIM(i.INDNAME) AS NAME,
            i.UNIQUERULE AS UNIQUERULE,
            RTRIM(i.INDEXTYPE) AS INDEX_TYPE,
            RTRIM(ic.COLNAME) AS COLUMN_NAME
          FROM SYSCAT.INDEXES i
          JOIN SYSCAT.INDEXCOLUSE ic
            ON ic.INDSCHEMA = i.INDSCHEMA AND ic.INDNAME = i.INDNAME
          WHERE RTRIM(i.TABSCHEMA) = ? AND RTRIM(i.TABNAME) = ?
          ORDER BY i.INDNAME, ic.COLSEQ
          `,
          [owner, table]
        )
        .catch(() => [] as Record<string, unknown>[])
    ])

    const columns: DbColumnInfo[] = colRows.map((c) => {
      const dt = String(pick(c, 'DATA_TYPE') || '').trim()
      const len = pick(c, 'DATA_LEN')
      const scale = pick(c, 'DATA_SCALE')
      let fullType = dt
      if (dt === 'DECIMAL' || dt === 'NUMERIC') {
        fullType = `${dt}(${len},${scale})`
      } else if (dt.includes('CHAR') || dt === 'GRAPHIC' || dt === 'VARGRAPHIC') {
        fullType = `${dt}(${len})`
      }
      const keySeq = pick(c, 'KEYSEQ')
      const defVal = pick(c, 'DEFAULT_VAL')
      return {
        name: String(pick(c, 'NAME') || '').trim(),
        dataType: dt,
        fullType,
        nullable: String(pick(c, 'NULLABLE') || 'Y').trim() === 'Y',
        isPrimaryKey: keySeq != null && Number(keySeq) > 0,
        isAutoIncrement: String(pick(c, 'IS_IDENTITY') || 'N').trim() === 'Y',
        defaultValue: defVal != null ? String(defVal).trim() : null,
        comment: pick(c, 'COMMENTS') ? String(pick(c, 'COMMENTS')).trim() : undefined
      }
    })

    const idxMap = new Map<string, DbIndexInfo>()
    for (const r of idxRows) {
      const name = String(pick(r, 'NAME') || '').trim()
      const colName = String(pick(r, 'COLUMN_NAME') || '').trim()
      const rule = String(pick(r, 'UNIQUERULE') || 'D').trim()
      const existing = idxMap.get(name)
      if (existing) {
        existing.columns.push(colName)
      } else {
        idxMap.set(name, {
          name,
          columns: [colName],
          unique: rule === 'P' || rule === 'U',
          primary: rule === 'P',
          type: pick(r, 'INDEX_TYPE') ? String(pick(r, 'INDEX_TYPE')).trim() : undefined
        })
      }
    }

    const pks = columns.filter((c) => c.isPrimaryKey).map((c) => quoteOracleId(c.name))
    const colLines = columns.map((c) => {
      const parts = [
        `  ${quoteOracleId(c.name)} ${c.fullType}`,
        c.nullable ? '' : 'NOT NULL',
        c.defaultValue !== null ? `DEFAULT ${c.defaultValue}` : ''
      ].filter(Boolean)
      return parts.join(' ')
    })
    if (pks.length > 0) {
      colLines.push(`  PRIMARY KEY (${pks.join(', ')})`)
    }
    const ddl = `CREATE TABLE ${quoteOracleId(owner)}.${quoteOracleId(table)} (\n${colLines.join(',\n')}\n);`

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
    const db = this.getDb()
    const owner = (req.database || this.currentSchema).trim()
    const structure = await this.getTableStructure(owner, req.table)
    const qualified = `${quoteOracleId(owner)}.${quoteOracleId(req.table)}`
    const whereSql = req.whereClause?.trim() ? ` WHERE ${req.whereClause.trim()}` : ''
    const orderSql = req.orderBy
      ? ` ORDER BY ${quoteOracleId(req.orderBy)} ${req.orderDir === 'DESC' ? 'DESC' : 'ASC'}`
      : ''

    const limit = Math.max(1, Math.min(1000, req.pageSize || 100))
    const offset = Math.max(0, ((req.page || 1) - 1) * limit)

    const cntRows = await db.query(`SELECT COUNT(*) AS CNT FROM ${qualified}${whereSql}`)
    const total = Number(pick(cntRows[0] || {}, 'CNT') || 0)

    const sql = `SELECT * FROM ${qualified}${whereSql}${orderSql} LIMIT ${limit} OFFSET ${offset}`
    let rows: Record<string, unknown>[]
    try {
      rows = await db.query(sql)
    } catch {
      const fallback = `SELECT * FROM (SELECT t__.*, ROW_NUMBER() OVER (${orderSql || 'ORDER BY 1'}) AS R__ FROM ${qualified} t__${whereSql}) WHERE R__ > ${offset} AND R__ <= ${offset + limit}`
      rows = await db.query(fallback)
    }

    return {
      columns: structure.columns,
      rows: rows.map((r) => {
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
    const db = this.getDb()
    const qualified = `${quoteOracleId(req.database)}.${quoteOracleId(req.table)}`
    const entries = Object.entries(req.values).filter(([, v]) => v !== undefined)
    const cols = entries.map(([k]) => quoteOracleId(k)).join(', ')
    const placeholders = entries.map(() => '?').join(', ')
    const params = entries.map(([, v]) => v)
    const sql = `INSERT INTO ${qualified} (${cols}) VALUES (${placeholders})`
    const res = await db.executeSql(sql, params)
    return { affectedRows: Math.max(0, res.recordsAffected), sql }
  }

  async updateRow(req: DbRowUpdateRequest): Promise<{ affectedRows: number; sql: string }> {
    const db = this.getDb()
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
    const res = await db.executeSql(sql, params)
    return { affectedRows: Math.max(0, res.recordsAffected), sql }
  }

  async deleteRows(req: DbRowDeleteRequest): Promise<{ affectedRows: number; sql: string }> {
    const db = this.getDb()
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
      const res = await db.executeSql(lastSql, params)
      total += Math.max(0, res.recordsAffected)
    }

    return { affectedRows: total, sql: lastSql }
  }

  async createDatabase(name: string): Promise<void> {
    await this.getDb().executeSql(`CREATE SCHEMA ${quoteOracleId(name)}`)
  }

  async dropTable(schema: string, table: string): Promise<void> {
    await this.getDb().executeSql(
      `DROP TABLE ${quoteOracleId(schema)}.${quoteOracleId(table)}`
    )
  }

  async truncateTable(schema: string, table: string): Promise<void> {
    await this.getDb().executeSql(
      `TRUNCATE TABLE ${quoteOracleId(schema)}.${quoteOracleId(table)} IMMEDIATE`
    )
  }

  async executeQuery(schema: string | undefined, sqlText: string): Promise<DbQueryResult> {
    const start = Date.now()
    const db = this.getDb()
    if (schema) {
      try {
        await db.executeSql(`SET CURRENT SCHEMA = ${quoteOracleId(schema)}`)
      } catch {
        // ignore
      }
    }
    const cleanSql = sqlText.trim().replace(/;+\s*$/, '')
    const res = await db.executeSql(cleanSql)
    const executionMs = Date.now() - start

    if (res.columns && res.columns.length > 0) {
      return {
        columns: res.columns.map((c) => c.name),
        rows: (res.rows || []).map((r) => serializeRow(r)),
        executionMs,
        sql: cleanSql,
        message: `查询成功，返回 ${res.rows?.length || 0} 行`
      }
    }

    const affected = Math.max(0, res.recordsAffected)
    return {
      columns: [],
      rows: [],
      affectedRows: affected,
      executionMs,
      sql: cleanSql,
      message: `执行成功，影响 ${affected} 行`
    }
  }
}
