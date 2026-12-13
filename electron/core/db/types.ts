import type {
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

export interface DbResolvedEndpoint {
  host: string
  port: number
}

export interface DbAdapter {
  connect(): Promise<{ serverVersion: string; defaultDatabase?: string }>
  disconnect(): Promise<void>
  listDatabases(): Promise<DbDatabaseInfo[]>
  listTables(database: string): Promise<DbTableInfo[]>
  getTableStructure(database: string, table: string): Promise<DbTableStructure>
  getTableData(req: DbTableDataRequest): Promise<DbTableDataResult>
  insertRow(req: DbRowInsertRequest): Promise<{ affectedRows: number; sql: string }>
  updateRow(req: DbRowUpdateRequest): Promise<{ affectedRows: number; sql: string }>
  deleteRows(req: DbRowDeleteRequest): Promise<{ affectedRows: number; sql: string }>
  createDatabase(name: string, charset?: string): Promise<void>
  dropTable(database: string, table: string): Promise<void>
  truncateTable(database: string, table: string): Promise<void>
  executeQuery(database: string | undefined, sql: string): Promise<DbQueryResult>

  // Optional Redis-specific methods
  redisScanKeys?(dbIndex: number, pattern: string, count?: number): Promise<RedisKeyItem[]>
  redisGetKey?(dbIndex: number, key: string): Promise<RedisKeyDetail>
  redisSetKey?(
    dbIndex: number,
    payload: { key: string; type: string; value: unknown; ttl?: number }
  ): Promise<void>
  redisDeleteKey?(dbIndex: number, key: string): Promise<void>
  redisRenameKey?(dbIndex: number, oldKey: string, newKey: string): Promise<void>
  redisSetTtl?(dbIndex: number, key: string, ttl: number): Promise<void>
}
