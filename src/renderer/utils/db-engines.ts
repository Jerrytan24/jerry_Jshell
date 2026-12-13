import type { DbCompatMode, DbEngine } from '@shared/types'

export interface DbEngineMeta {
  id: DbEngine
  short: string
  label: string
  defaultPort: number
  defaultUser: string
  defaultDb: string
  dbLabel: string
  dbPlaceholder: string
  defaultSsl?: boolean
  compatModes?: Array<{
    mode: DbCompatMode
    label: string
    port: number
    user: string
    db: string
  }>
  hint?: string
  defaultSql: string
}

export const DB_ENGINES: DbEngineMeta[] = [
  {
    id: 'mysql',
    short: 'MYSQL',
    label: 'MySQL',
    defaultPort: 3306,
    defaultUser: 'root',
    defaultDb: '',
    dbLabel: '默认数据库（可选）',
    dbPlaceholder: '留空显示全部库',
    defaultSql: 'SELECT VERSION() AS version, NOW() AS server_time;'
  },
  {
    id: 'mariadb',
    short: 'MARIA',
    label: 'MariaDB',
    defaultPort: 3306,
    defaultUser: 'root',
    defaultDb: '',
    dbLabel: '默认数据库（可选）',
    dbPlaceholder: '留空显示全部库',
    defaultSql: 'SELECT VERSION() AS version, NOW() AS server_time;'
  },
  {
    id: 'postgresql',
    short: 'PG',
    label: 'PostgreSQL',
    defaultPort: 5432,
    defaultUser: 'postgres',
    defaultDb: 'postgres',
    dbLabel: '初始数据库',
    dbPlaceholder: 'postgres',
    defaultSql: 'SELECT version(), now();'
  },
  {
    id: 'oracle',
    short: 'ORACLE',
    label: 'Oracle',
    defaultPort: 1521,
    defaultUser: 'system',
    defaultDb: 'ORCL',
    dbLabel: '服务名 / SID *',
    dbPlaceholder: 'ORCL 或 XEPDB1',
    hint: '使用纯 JS Thin 模式，免装 Oracle Instant Client',
    defaultSql: 'SELECT SYSDATE, USER FROM DUAL'
  },
  {
    id: 'mssql',
    short: 'MSSQL',
    label: 'SQL Server',
    defaultPort: 1433,
    defaultUser: 'sa',
    defaultDb: 'master',
    dbLabel: '初始数据库',
    dbPlaceholder: 'master 或业务库名',
    hint: '使用纯 JS TDS 协议驱动，支持 SQL Server 2012~2022 及 Azure SQL',
    defaultSql: 'SELECT @@VERSION AS version, DB_NAME() AS current_db;'
  },
  {
    id: 'db2',
    short: 'DB2',
    label: 'IBM DB2',
    defaultPort: 50000,
    defaultUser: 'db2inst1',
    defaultDb: 'SAMPLE',
    dbLabel: '数据库名称 *',
    dbPlaceholder: '如 SAMPLE 或业务库名',
    hint: '采用纯 JS DRDA 协议直连 DB2 LUW，免装本地 IBM clidriver',
    defaultSql: 'SELECT CURRENT SCHEMA, CURRENT TIMESTAMP FROM SYSIBM.SYSDUMMY1'
  },
  {
    id: 'aurora',
    short: 'AURORA',
    label: 'Aurora',
    defaultPort: 3306,
    defaultUser: 'admin',
    defaultDb: '',
    dbLabel: '默认数据库',
    dbPlaceholder: '留空或填写数据库名',
    defaultSsl: true,
    compatModes: [
      { mode: 'mysql', label: 'MySQL 兼容版', port: 3306, user: 'admin', db: '' },
      { mode: 'postgresql', label: 'PostgreSQL 兼容版', port: 5432, user: 'postgres', db: 'postgres' }
    ],
    hint: 'Amazon Aurora 云数据库，默认启用 TLS 加密连接',
    defaultSql: 'SELECT VERSION() AS version;'
  },
  {
    id: 'oceanbase',
    short: 'OB',
    label: 'OceanBase',
    defaultPort: 2881,
    defaultUser: 'root@sys',
    defaultDb: '',
    dbLabel: '默认库 / 服务名',
    dbPlaceholder: '留空或填写库名',
    compatModes: [
      { mode: 'mysql', label: 'MySQL 租户模式', port: 2881, user: 'root@sys', db: '' },
      { mode: 'oracle', label: 'Oracle 租户模式', port: 2881, user: 'SYS@oracle', db: 'ORCL' }
    ],
    hint: '支持直连 (2881) 或 ODP 代理 (2883)，用户名支持「用户@租户#集群」格式',
    defaultSql: 'SELECT VERSION() AS version, OB_VERSION() AS ob_version;'
  },
  {
    id: 'tdsql',
    short: 'TDSQL',
    label: 'TDSQL',
    defaultPort: 3306,
    defaultUser: 'root',
    defaultDb: '',
    dbLabel: '默认数据库',
    dbPlaceholder: '留空或填写数据库名',
    compatModes: [
      { mode: 'mysql', label: 'TDSQL-MySQL (3306/15001)', port: 3306, user: 'root', db: '' },
      { mode: 'postgresql', label: 'TDSQL-PG (5432)', port: 5432, user: 'tdsql', db: 'postgres' }
    ],
    hint: '腾讯云分布式数据库，支持 TDSQL-MySQL 与 TDSQL-PG 双引擎',
    defaultSql: 'SELECT VERSION() AS version, NOW() AS server_time;'
  },
  {
    id: 'dameng',
    short: 'DM8',
    label: '达梦 DM',
    defaultPort: 5236,
    defaultUser: 'SYSDBA',
    defaultDb: '',
    dbLabel: '默认模式 Schema（可选）',
    dbPlaceholder: '留空默认 SYSDBA',
    hint: '使用达梦官方纯 JS 驱动 dmdb，支持 DM8 / DM7',
    defaultSql: 'SELECT BANNER FROM V$VERSION;'
  },
  {
    id: 'kingbase',
    short: 'KES',
    label: '人大金仓',
    defaultPort: 54321,
    defaultUser: 'SYSTEM',
    defaultDb: 'TEST',
    dbLabel: '初始数据库',
    dbPlaceholder: 'TEST 或 KINGBASE',
    hint: '兼容人大金仓 V8 / V9（PG 与 Oracle 兼容模式）',
    defaultSql: 'SELECT version(), current_database();'
  },
  {
    id: 'redis',
    short: 'REDIS',
    label: 'Redis',
    defaultPort: 6379,
    defaultUser: '',
    defaultDb: '0',
    dbLabel: '默认库索引 (0~15)',
    dbPlaceholder: '0',
    defaultSql: 'PING\nINFO server'
  }
]

export function getEngineMeta(engine: DbEngine): DbEngineMeta {
  return DB_ENGINES.find((e) => e.id === engine) || DB_ENGINES[0]
}
