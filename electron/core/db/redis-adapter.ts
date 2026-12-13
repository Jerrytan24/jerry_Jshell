import Redis from 'ioredis'
import type {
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
  RedisKeyItem
} from '../../../src/shared/types'
import type { DbAdapter, DbResolvedEndpoint } from './types'
import { tokenizeCommandLine } from './sql-helpers'

export class RedisAdapter implements DbAdapter {
  private config: DbConnectionConfig
  private endpoint: DbResolvedEndpoint
  private client: Redis | null = null
  private currentDb = 0

  constructor(config: DbConnectionConfig, endpoint: DbResolvedEndpoint) {
    this.config = config
    this.endpoint = endpoint
    const parsedDb = Number(config.database)
    this.currentDb = Number.isInteger(parsedDb) && parsedDb >= 0 ? parsedDb : 0
  }

  private getClient(): Redis {
    if (!this.client) throw new Error('Redis 尚未连接')
    return this.client
  }

  private async ensureDb(dbIndex: number): Promise<Redis> {
    const client = this.getClient()
    if (this.currentDb !== dbIndex) {
      await client.select(dbIndex)
      this.currentDb = dbIndex
    }
    return client
  }

  async connect(): Promise<{ serverVersion: string; defaultDatabase?: string }> {
    const client = new Redis({
      host: this.endpoint.host,
      port: this.endpoint.port,
      username: this.config.username?.trim() || undefined,
      password: this.config.password || undefined,
      db: this.currentDb,
      tls: this.config.ssl ? { rejectUnauthorized: false } : undefined,
      connectTimeout: 15000,
      lazyConnect: true,
      maxRetriesPerRequest: 1
    })

    await client.connect()
    this.client = client

    let serverVersion = 'Redis'
    try {
      const info = await client.info('server')
      const match = info.match(/redis_version:([^\r\n]+)/)
      if (match) serverVersion = `Redis ${match[1].trim()}`
    } catch {
      // ignore if INFO is disabled by ACL
    }

    return {
      serverVersion,
      defaultDatabase: `db${this.currentDb}`
    }
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      try {
        await this.client.quit()
      } catch {
        this.client.disconnect()
      }
      this.client = null
    }
  }

  async listDatabases(): Promise<DbDatabaseInfo[]> {
    const client = this.getClient()
    let dbCount = 16
    try {
      const cfg = (await client.config('GET', 'databases')) as string[]
      if (Array.isArray(cfg) && cfg[1]) {
        const parsed = Number(cfg[1])
        if (parsed > 0 && parsed <= 64) dbCount = parsed
      }
    } catch {
      // CONFIG may be disabled in cloud Redis
    }

    const counts = new Map<number, number>()
    try {
      const ks = await client.info('keyspace')
      for (const line of ks.split(/\r?\n/)) {
        const m = line.match(/^db(\d+):keys=(\d+)/)
        if (m) counts.set(Number(m[1]), Number(m[2]))
      }
    } catch {
      // ignore
    }

    const list: DbDatabaseInfo[] = []
    for (let i = 0; i < dbCount; i++) {
      list.push({
        name: `db${i}`,
        keyCount: counts.get(i) ?? 0
      })
    }
    return list
  }

  async redisScanKeys(dbIndex: number, pattern = '*', count = 300): Promise<RedisKeyItem[]> {
    const client = await this.ensureDb(dbIndex)
    const keys: string[] = []
    let cursor = '0'
    const match = pattern.trim() || '*'
    const limit = Math.max(20, Math.min(2000, count))

    do {
      const [nextCursor, batch] = await client.scan(cursor, 'MATCH', match, 'COUNT', 200)
      cursor = nextCursor
      for (const k of batch) {
        keys.push(k)
        if (keys.length >= limit) break
      }
    } while (cursor !== '0' && keys.length < limit)

    if (keys.length === 0) return []

    const pipe = client.pipeline()
    for (const k of keys) {
      pipe.type(k)
      pipe.ttl(k)
    }
    const results = await pipe.exec()

    return keys
      .map((key, idx) => {
        const typeRes = results?.[idx * 2]?.[1]
        const ttlRes = results?.[idx * 2 + 1]?.[1]
        return {
          key,
          type: typeof typeRes === 'string' ? typeRes : 'unknown',
          ttl: typeof ttlRes === 'number' ? ttlRes : -1
        }
      })
      .sort((a, b) => a.key.localeCompare(b.key))
  }

  async redisGetKey(dbIndex: number, key: string): Promise<RedisKeyDetail> {
    const client = await this.ensureDb(dbIndex)
    const [type, ttl] = await Promise.all([client.type(key), client.ttl(key)])
    let value: unknown = null

    switch (type) {
      case 'string':
        value = await client.get(key)
        break
      case 'hash': {
        const obj = await client.hgetall(key)
        value = Object.entries(obj).map(([field, val]) => ({ field, value: val }))
        break
      }
      case 'list':
        value = await client.lrange(key, 0, 500)
        break
      case 'set':
        value = await client.smembers(key)
        break
      case 'zset': {
        const raw = await client.zrange(key, 0, 500, 'WITHSCORES')
        const pairs: Array<{ member: string; score: number }> = []
        for (let i = 0; i < raw.length; i += 2) {
          pairs.push({ member: raw[i], score: Number(raw[i + 1]) })
        }
        value = pairs
        break
      }
      default:
        value = null
    }

    return { key, type, ttl, value }
  }

  async redisSetKey(
    dbIndex: number,
    payload: { key: string; type: string; value: unknown; ttl?: number }
  ): Promise<void> {
    const client = await this.ensureDb(dbIndex)
    const { key, type, value, ttl } = payload

    if (type === 'string') {
      await client.set(key, String(value ?? ''))
    } else if (type === 'hash') {
      await client.del(key)
      const pairs = Array.isArray(value)
        ? (value as Array<{ field: string; value: string }>)
        : []
      if (pairs.length > 0) {
        const flat: string[] = []
        for (const p of pairs) {
          if (p.field !== '') flat.push(String(p.field), String(p.value ?? ''))
        }
        if (flat.length > 0) await client.hset(key, ...flat)
      }
    } else if (type === 'list') {
      await client.del(key)
      const items = Array.isArray(value) ? value.map(String) : []
      if (items.length > 0) await client.rpush(key, ...items)
    } else if (type === 'set') {
      await client.del(key)
      const items = Array.isArray(value) ? value.map(String) : []
      if (items.length > 0) await client.sadd(key, ...items)
    } else if (type === 'zset') {
      await client.del(key)
      const items = Array.isArray(value)
        ? (value as Array<{ member: string; score: number }>)
        : []
      if (items.length > 0) {
        const args: (string | number)[] = []
        for (const item of items) {
          args.push(Number(item.score) || 0, String(item.member))
        }
        await client.zadd(key, ...args)
      }
    } else {
      throw new Error(`暂不支持写入 Redis 类型: ${type}`)
    }

    if (typeof ttl === 'number') {
      if (ttl > 0) await client.expire(key, Math.floor(ttl))
      else if (ttl === -1) await client.persist(key)
    }
  }

  async redisDeleteKey(dbIndex: number, key: string): Promise<void> {
    const client = await this.ensureDb(dbIndex)
    await client.del(key)
  }

  async redisRenameKey(dbIndex: number, oldKey: string, newKey: string): Promise<void> {
    const client = await this.ensureDb(dbIndex)
    await client.rename(oldKey, newKey)
  }

  async redisSetTtl(dbIndex: number, key: string, ttl: number): Promise<void> {
    const client = await this.ensureDb(dbIndex)
    if (ttl < 0) await client.persist(key)
    else await client.expire(key, Math.floor(ttl))
  }

  async executeQuery(database: string | undefined, commandText: string): Promise<DbQueryResult> {
    const start = Date.now()
    const dbNum = database?.startsWith('db') ? Number(database.slice(2)) : this.currentDb
    const client = await this.ensureDb(Number.isInteger(dbNum) && dbNum >= 0 ? dbNum : 0)

    const lines = commandText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && !l.startsWith('--'))

    if (lines.length === 0) {
      return {
        columns: [],
        rows: [],
        executionMs: 0,
        sql: commandText,
        message: '请输入 Redis 命令（如 PING / GET key / KEYS * / INFO）'
      }
    }

    const outputs: string[] = []
    let lastRows: Record<string, unknown>[] = []
    let lastCols: string[] = []

    for (const line of lines) {
      const tokens = tokenizeCommandLine(line)
      if (tokens.length === 0) continue
      const [cmd, ...args] = tokens
      const upper = cmd.toUpperCase()
      const res = await client.call(upper, ...args)

      if (upper === 'SELECT' && args[0] != null) {
        const idx = Number(args[0])
        if (Number.isInteger(idx) && idx >= 0) this.currentDb = idx
      }

      if (Array.isArray(res)) {
        outputs.push(`> ${line}\n${res.map((v, i) => `${i + 1}) ${String(v)}`).join('\n')}`)
        lastCols = ['#', 'Value']
        lastRows = res.map((v, i) => ({ '#': i + 1, Value: v == null ? null : String(v) }))
      } else {
        const text = res == null ? '(nil)' : String(res)
        outputs.push(`> ${line}\n${text}`)
        lastCols = ['Result']
        lastRows = [{ Result: text }]
      }
    }

    return {
      columns: lastCols,
      rows: lastRows,
      executionMs: Date.now() - start,
      sql: commandText,
      rawText: outputs.join('\n\n'),
      message: `已执行 ${lines.length} 条 Redis 命令`
    }
  }

  // Relational methods unused for Redis
  async listTables(): Promise<DbTableInfo[]> {
    return []
  }
  async getTableStructure(): Promise<DbTableStructure> {
    throw new Error('Redis 不支持关系型表结构')
  }
  async getTableData(): Promise<DbTableDataResult> {
    throw new Error('Redis 请使用键值浏览器')
  }
  async insertRow(_req: DbRowInsertRequest): Promise<{ affectedRows: number; sql: string }> {
    throw new Error('Redis 请使用键值编辑器')
  }
  async updateRow(_req: DbRowUpdateRequest): Promise<{ affectedRows: number; sql: string }> {
    throw new Error('Redis 请使用键值编辑器')
  }
  async deleteRows(_req: DbRowDeleteRequest): Promise<{ affectedRows: number; sql: string }> {
    throw new Error('Redis 请使用键值编辑器')
  }
  async createDatabase(): Promise<void> {
    throw new Error('Redis 数据库数量由服务端 databases 参数决定')
  }
  async dropTable(): Promise<void> {
    throw new Error('Redis 无数据表概念')
  }
  async truncateTable(): Promise<void> {
    throw new Error('Redis 请使用 FLUSHDB 命令')
  }
}
