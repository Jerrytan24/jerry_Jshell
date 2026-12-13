import type {
  DbConnectResult,
  DbConnectionConfig,
  DbDatabaseInfo,
  DbQueryResult,
  DbRowDeleteRequest,
  DbRowInsertRequest,
  DbRowUpdateRequest,
  DbTableDataRequest,
  DbTableDataResult,
  DbTableInfo,
  DbTableStructure,
  RedisKeyDetail,
  RedisKeyItem,
  SessionConfig,
  TestConnectionResult
} from '../../../src/shared/types'
import { MysqlAdapter } from './mysql-adapter'
import { PostgresAdapter } from './postgres-adapter'
import { OracleAdapter } from './oracle-adapter'
import { RedisAdapter } from './redis-adapter'
import { DamengAdapter } from './dameng-adapter'
import { KingbaseAdapter } from './kingbase-adapter'
import { MssqlAdapter } from './mssql-adapter'
import { Db2Adapter } from './db2-adapter'
import { openDbSshTunnel, type ActiveSshTunnel } from './ssh-tunnel'
import type { DbAdapter, DbResolvedEndpoint } from './types'

interface ActiveDbEntry {
  config: DbConnectionConfig
  adapter: DbAdapter
  tunnel: ActiveSshTunnel | null
}

function createAdapter(config: DbConnectionConfig, endpoint: DbResolvedEndpoint): DbAdapter {
  switch (config.engine) {
    case 'mysql':
    case 'mariadb':
      return new MysqlAdapter(config, endpoint)
    case 'postgresql':
      return new PostgresAdapter(config, endpoint)
    case 'oracle':
      return new OracleAdapter(config, endpoint)
    case 'mssql':
      return new MssqlAdapter(config, endpoint)
    case 'db2':
      return new Db2Adapter(config, endpoint)
    case 'aurora':
      return config.compatMode === 'postgresql'
        ? new PostgresAdapter(config, endpoint)
        : new MysqlAdapter(config, endpoint)
    case 'oceanbase':
      return config.compatMode === 'oracle'
        ? new OracleAdapter(config, endpoint)
        : new MysqlAdapter(config, endpoint)
    case 'tdsql':
      return config.compatMode === 'postgresql'
        ? new PostgresAdapter(config, endpoint)
        : new MysqlAdapter(config, endpoint)
    case 'redis':
      return new RedisAdapter(config, endpoint)
    case 'dameng':
      return new DamengAdapter(config, endpoint)
    case 'kingbase':
      return new KingbaseAdapter(config, endpoint)
    default:
      throw new Error(`不支持的数据库引擎: ${String(config.engine)}`)
  }
}

export class DbManager {
  private entries = new Map<string, ActiveDbEntry>()

  private getEntry(tabId: string): ActiveDbEntry {
    const entry = this.entries.get(tabId)
    if (!entry) throw new Error('数据库会话未连接，请先建立连接')
    return entry
  }

  private async openAdapter(
    config: DbConnectionConfig,
    savedSessions: SessionConfig[]
  ): Promise<{
    adapter: DbAdapter
    tunnel: ActiveSshTunnel | null
    serverVersion: string
    defaultDatabase?: string
  }> {
    let tunnel: ActiveSshTunnel | null = null
    let endpoint: DbResolvedEndpoint = {
      host: config.host.trim(),
      port: config.port
    }

    if (config.sshTunnel?.enabled) {
      tunnel = await openDbSshTunnel(
        endpoint.host,
        endpoint.port,
        config.sshTunnel,
        savedSessions
      )
      endpoint = { host: tunnel.localHost, port: tunnel.localPort }
    }

    const adapter = createAdapter(config, endpoint)
    try {
      const info = await adapter.connect()
      return {
        adapter,
        tunnel,
        serverVersion: info.serverVersion,
        defaultDatabase: info.defaultDatabase
      }
    } catch (err) {
      await adapter.disconnect().catch(() => {})
      if (tunnel) await tunnel.close().catch(() => {})
      throw err
    }
  }

  async connect(
    tabId: string,
    config: DbConnectionConfig,
    savedSessions: SessionConfig[]
  ): Promise<DbConnectResult> {
    await this.disconnect(tabId)
    try {
      const opened = await this.openAdapter(config, savedSessions)
      this.entries.set(tabId, {
        config,
        adapter: opened.adapter,
        tunnel: opened.tunnel
      })
      return {
        ok: true,
        tabId,
        serverVersion: opened.serverVersion,
        defaultDatabase: opened.defaultDatabase
      }
    } catch (err) {
      return {
        ok: false,
        tabId,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  async testConnection(
    config: DbConnectionConfig,
    savedSessions: SessionConfig[]
  ): Promise<TestConnectionResult> {
    const start = Date.now()
    try {
      const opened = await this.openAdapter(config, savedSessions)
      const latencyMs = Date.now() - start
      await opened.adapter.disconnect().catch(() => {})
      if (opened.tunnel) await opened.tunnel.close().catch(() => {})
      return {
        ok: true,
        latencyMs,
        serverVersion: opened.serverVersion
      }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  async disconnect(tabId: string): Promise<void> {
    const entry = this.entries.get(tabId)
    if (!entry) return
    this.entries.delete(tabId)
    await entry.adapter.disconnect().catch(() => {})
    if (entry.tunnel) await entry.tunnel.close().catch(() => {})
  }

  async disconnectAll(): Promise<void> {
    const ids = Array.from(this.entries.keys())
    await Promise.all(ids.map((id) => this.disconnect(id)))
  }

  listDatabases(tabId: string): Promise<DbDatabaseInfo[]> {
    return this.getEntry(tabId).adapter.listDatabases()
  }

  listTables(tabId: string, database: string): Promise<DbTableInfo[]> {
    return this.getEntry(tabId).adapter.listTables(database)
  }

  getTableStructure(tabId: string, database: string, table: string): Promise<DbTableStructure> {
    return this.getEntry(tabId).adapter.getTableStructure(database, table)
  }

  getTableData(req: DbTableDataRequest): Promise<DbTableDataResult> {
    return this.getEntry(req.tabId).adapter.getTableData(req)
  }

  insertRow(req: DbRowInsertRequest): Promise<{ affectedRows: number; sql: string }> {
    return this.getEntry(req.tabId).adapter.insertRow(req)
  }

  updateRow(req: DbRowUpdateRequest): Promise<{ affectedRows: number; sql: string }> {
    return this.getEntry(req.tabId).adapter.updateRow(req)
  }

  deleteRows(req: DbRowDeleteRequest): Promise<{ affectedRows: number; sql: string }> {
    return this.getEntry(req.tabId).adapter.deleteRows(req)
  }

  createDatabase(tabId: string, name: string, charset?: string): Promise<void> {
    return this.getEntry(tabId).adapter.createDatabase(name, charset)
  }

  dropTable(tabId: string, database: string, table: string): Promise<void> {
    return this.getEntry(tabId).adapter.dropTable(database, table)
  }

  truncateTable(tabId: string, database: string, table: string): Promise<void> {
    return this.getEntry(tabId).adapter.truncateTable(database, table)
  }

  executeQuery(tabId: string, database: string | undefined, sql: string): Promise<DbQueryResult> {
    return this.getEntry(tabId).adapter.executeQuery(database, sql)
  }

  redisScanKeys(
    tabId: string,
    dbIndex: number,
    pattern: string,
    count?: number
  ): Promise<RedisKeyItem[]> {
    const adapter = this.getEntry(tabId).adapter
    if (!adapter.redisScanKeys) throw new Error('当前连接不是 Redis 实例')
    return adapter.redisScanKeys(dbIndex, pattern, count)
  }

  redisGetKey(tabId: string, dbIndex: number, key: string): Promise<RedisKeyDetail> {
    const adapter = this.getEntry(tabId).adapter
    if (!adapter.redisGetKey) throw new Error('当前连接不是 Redis 实例')
    return adapter.redisGetKey(dbIndex, key)
  }

  redisSetKey(
    tabId: string,
    dbIndex: number,
    payload: { key: string; type: string; value: unknown; ttl?: number }
  ): Promise<void> {
    const adapter = this.getEntry(tabId).adapter
    if (!adapter.redisSetKey) throw new Error('当前连接不是 Redis 实例')
    return adapter.redisSetKey(dbIndex, payload)
  }

  redisDeleteKey(tabId: string, dbIndex: number, key: string): Promise<void> {
    const adapter = this.getEntry(tabId).adapter
    if (!adapter.redisDeleteKey) throw new Error('当前连接不是 Redis 实例')
    return adapter.redisDeleteKey(dbIndex, key)
  }

  redisRenameKey(tabId: string, dbIndex: number, oldKey: string, newKey: string): Promise<void> {
    const adapter = this.getEntry(tabId).adapter
    if (!adapter.redisRenameKey) throw new Error('当前连接不是 Redis 实例')
    return adapter.redisRenameKey(dbIndex, oldKey, newKey)
  }

  redisSetTtl(tabId: string, dbIndex: number, key: string, ttl: number): Promise<void> {
    const adapter = this.getEntry(tabId).adapter
    if (!adapter.redisSetTtl) throw new Error('当前连接不是 Redis 实例')
    return adapter.redisSetTtl(dbIndex, key, ttl)
  }
}
