export type AuthType = 'password' | 'privateKey' | 'agent'

export type SessionProtocol = 'ssh' | 'telnet' | 'rlogin' | 'serial' | 'rdp'

export type NetworkDeviceProfile =
  | 'auto'
  | 'linux'
  | 'cisco-ios'
  | 'huawei-vrp'
  | 'h3c-comware'
  | 'ruijie-rgos'
  | 'juniper-junos'
  | 'fortinet'
  | 'sangfor'
  | 'hillstone'
  | 'paloalto'

export type ProxyType = 'none' | 'http' | 'https' | 'socks4' | 'socks5'

export type ViewMode = 'terminal' | 'split' | 'sftp'

export type SessionStatus = 'connecting' | 'connected' | 'disconnected' | 'error'

export interface LoginPromptConfig {
  enabled?: boolean
  usernamePrompt?: string
  passwordPrompt?: string
  enablePrompt?: string
  enableCommand?: string
  enablePassword?: string
}

export interface LoginScriptRule {
  id: string
  expect: string
  send: string
  isRegex?: boolean
  hideInput?: boolean
  delayMs?: number
  enabled?: boolean
}

export interface SshSecurityConfig {
  mode: 'modern' | 'network-legacy' | 'custom'
  kex?: string[]
  cipher?: string[]
  hmac?: string[]
  serverHostKey?: string[]
  compression?: boolean
}

export type SshTunnelType = 'local' | 'remote' | 'dynamic'

export interface SshTunnelRule {
  id: string
  name?: string
  type: SshTunnelType
  bindHost: string
  bindPort: number
  destHost?: string
  destPort?: number
  enabled?: boolean
}

export interface SshTunnelRuntimeStatus {
  ruleId: string
  type: SshTunnelType
  bindHost: string
  bindPort: number
  destHost?: string
  destPort?: number
  active: boolean
  connections: number
  error?: string
}

export interface SerialConfig {
  portPath: string
  baudRate: number
  dataBits: 5 | 6 | 7 | 8
  stopBits: 1 | 1.5 | 2
  parity: 'none' | 'even' | 'odd' | 'mark' | 'space'
  flowControl: 'none' | 'rtscts' | 'xonxoff'
}

export interface SerialPortInfo {
  path: string
  manufacturer?: string
  friendlyName?: string
  serialNumber?: string
  vendorId?: string
  productId?: string
}

export interface RdpConfig {
  domain?: string
  width?: number
  height?: number
  fullScreen?: boolean
  multiMonitor?: boolean
  redirectDrives?: boolean
  redirectClipboard?: boolean
  audioMode?: 'local' | 'remote' | 'none'
  gatewayHost?: string
  colorDepth?: 16 | 24 | 32
  disableWallpaper?: boolean
}

export interface KeepaliveConfig {
  enabled?: boolean
  intervalSec?: number
  sendString?: string
}

export interface TerminalProfileConfig {
  backspaceMode?: 'ascii-127' | 'ctrl-h'
  deleteMode?: 'vt-tilde' | 'ascii-127' | 'ctrl-h'
  functionKeyMode?: 'xterm' | 'vt100' | 'linux'
  altAsMeta?: boolean
  termType?: 'xterm-256color' | 'vt100' | 'vt220' | 'ansi'
  localEcho?: 'auto' | 'on' | 'off'
  newlineMode?: 'cr' | 'lf' | 'crlf'
  autoWrap?: boolean
}

export interface HighlightRule {
  id: string
  pattern: string
  isRegex?: boolean
  color: string
  bgColor?: string
  bold?: boolean
  enabled?: boolean
}

export interface AppearanceProfileConfig {
  colorScheme?: 'jshell-dark' | 'cisco-classic' | 'solarized-dark' | 'dracula' | 'high-contrast'
  highlightPreset?: 'none' | 'network-security' | 'linux-ops' | 'custom'
  customHighlights?: HighlightRule[]
}

export interface SessionLoggingConfig {
  enabled?: boolean
  autoStart?: boolean
  directory?: string
  fileTemplate?: string
  timestamp?: boolean
  stripAnsi?: boolean
}

export interface ModemTransferConfig {
  zmodemAutoDetect?: boolean
  defaultDownloadDir?: string
  xmodemBlockSize?: 128 | 1024
}

export interface ProtocolTraceEntry {
  ts: number
  elapsedMs: number
  category: 'connect' | 'ssh' | 'telnet' | 'rlogin' | 'serial' | 'rdp' | 'tunnel' | 'script' | 'modem' | 'log'
  message: string
}

export interface ModemTransferProgress {
  tabId: string
  protocol: 'xmodem' | 'ymodem' | 'zmodem'
  direction: 'send' | 'receive'
  fileName: string
  transferred: number
  total: number
  status: 'running' | 'completed' | 'error' | 'cancelled'
  error?: string
}

export type DbEngine =
  | 'mysql'
  | 'mariadb'
  | 'postgresql'
  | 'oracle'
  | 'mssql'
  | 'db2'
  | 'aurora'
  | 'oceanbase'
  | 'tdsql'
  | 'dameng'
  | 'kingbase'
  | 'redis'

export type DbCompatMode = 'mysql' | 'postgresql' | 'oracle'

export interface ProxyConfig {
  type: ProxyType
  host?: string
  port?: number
  username?: string
  password?: string
}

export interface JumpHostConfig {
  id: string
  host: string
  port: number
  username: string
  authType: AuthType
  password?: string
  privateKeyPath?: string
  privateKey?: string
  passphrase?: string
}

export interface SessionGroup {
  id: string
  name: string
  parentId: string | null
  order: number
}

export interface SessionConfig {
  id: string
  name: string
  groupId: string | null
  protocol?: SessionProtocol
  deviceProfile?: NetworkDeviceProfile
  host: string
  port: number
  username: string
  authType: AuthType
  password?: string
  privateKeyPath?: string
  privateKey?: string
  passphrase?: string
  jumpHosts?: JumpHostConfig[]
  proxy?: ProxyConfig
  loginPrompts?: LoginPromptConfig
  loginScripts?: LoginScriptRule[]
  sshSecurity?: SshSecurityConfig
  sshTunnels?: SshTunnelRule[]
  serial?: SerialConfig
  rdp?: RdpConfig
  keepalive?: KeepaliveConfig
  terminal?: TerminalProfileConfig
  appearance?: AppearanceProfileConfig
  logging?: SessionLoggingConfig
  tracingEnabled?: boolean
  bellMode?: 'none' | 'visual' | 'audio'
  modem?: ModemTransferConfig
  encode?: string
  keepaliveInterval?: number
  readyTimeout?: number
  startupPath?: string
  colorTag?: string
  notes?: string
  createdAt: number
  updatedAt: number
  lastConnectedAt?: number
}

export interface DbSshTunnelConfig {
  enabled: boolean
  sshSessionId?: string
  host?: string
  port?: number
  username?: string
  authType?: AuthType
  password?: string
  privateKeyPath?: string
  passphrase?: string
}

export interface DbConnectionConfig {
  id: string
  name: string
  groupId: string | null
  engine: DbEngine
  compatMode?: DbCompatMode
  host: string
  port: number
  username?: string
  password?: string
  database?: string
  ssl?: boolean
  sshTunnel?: DbSshTunnelConfig
  colorTag?: string
  notes?: string
  createdAt: number
  updatedAt: number
  lastConnectedAt?: number
}

export interface TerminalSettings {
  fontSize: number
  fontFamily: string
  lineHeight: number
  cursorStyle: 'block' | 'underline' | 'bar'
  scrollback: number
  copyOnSelect: boolean
  rightClickPaste: boolean
  showHiddenFiles: boolean
  renderer?: 'webgl' | 'dom'
}

export interface WorkspaceData {
  groups: SessionGroup[]
  sessions: SessionConfig[]
  dbConnections: DbConnectionConfig[]
  settings: TerminalSettings
}

export interface FileEntry {
  name: string
  path: string
  type: 'd' | '-' | 'l'
  size: number
  modifyTime?: number
  mode?: number
  permissions: string
  owner?: number | string
  group?: number | string
  isHidden: boolean
}

export type TransferDirection = 'upload' | 'download'

export type TransferStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'error'
  | 'cancelled'

export interface TransferItem {
  id: string
  tabId: string
  direction: TransferDirection
  localPath: string
  remotePath: string
  fileName: string
  isDirectory: boolean
  status: TransferStatus
  transferred: number
  total: number
  speed: number
  error?: string
  startedAt: number
  finishedAt?: number
}

export interface OpenTab {
  kind: 'ssh'
  tabId: string
  sessionId?: string
  protocol: SessionProtocol
  title: string
  host: string
  port: number
  username: string
  status: SessionStatus
  error?: string
  connectLatencyMs?: number
  loggingActive?: boolean
  logFilePath?: string
  viewMode: ViewMode
  remotePath: string
  localPath: string
  config: SessionConfig
}

export interface OpenDbTab {
  kind: 'db'
  tabId: string
  connectionId: string
  title: string
  engine: DbEngine
  host: string
  port: number
  status: SessionStatus
  error?: string
  serverVersion?: string
  config: DbConnectionConfig
}

export type AnyOpenTab = OpenTab | OpenDbTab

export interface SshConnectResult {
  ok: boolean
  tabId: string
  protocol?: SessionProtocol
  homeDir?: string
  latencyMs?: number
  tcpLatencyMs?: number
  usedLegacyAlgorithms?: boolean
  logFilePath?: string
  tunnels?: SshTunnelRuntimeStatus[]
  error?: string
}

export interface TestConnectionResult {
  ok: boolean
  latencyMs?: number
  usedLegacyAlgorithms?: boolean
  serverVersion?: string
  error?: string
}

// Database Metadata & CRUD Types
export interface DbDatabaseInfo {
  name: string
  charset?: string
  collation?: string
  sizeBytes?: number
  tableCount?: number
  keyCount?: number
}

export interface DbTableInfo {
  name: string
  schema?: string
  type: 'table' | 'view'
  engine?: string
  rowCount?: number
  dataLength?: number
  comment?: string
}

export interface DbColumnInfo {
  name: string
  dataType: string
  fullType: string
  nullable: boolean
  isPrimaryKey: boolean
  isAutoIncrement?: boolean
  defaultValue: string | null
  comment?: string
}

export interface DbIndexInfo {
  name: string
  columns: string[]
  unique: boolean
  primary: boolean
  type?: string
}

export interface DbTableStructure {
  database: string
  table: string
  columns: DbColumnInfo[]
  indexes: DbIndexInfo[]
  ddl: string
}

export interface DbTableDataRequest {
  tabId: string
  database: string
  table: string
  page: number
  pageSize: number
  orderBy?: string
  orderDir?: 'ASC' | 'DESC'
  whereClause?: string
}

export interface DbTableDataResult {
  columns: DbColumnInfo[]
  rows: Record<string, unknown>[]
  total: number
  page: number
  pageSize: number
  executionMs: number
  sql: string
}

export interface DbRowUpdateRequest {
  tabId: string
  database: string
  table: string
  primaryKeys: Record<string, unknown>
  changes: Record<string, unknown>
}

export interface DbRowInsertRequest {
  tabId: string
  database: string
  table: string
  values: Record<string, unknown>
}

export interface DbRowDeleteRequest {
  tabId: string
  database: string
  table: string
  primaryKeysList: Record<string, unknown>[]
}

export interface DbQueryResult {
  columns: string[]
  rows: Record<string, unknown>[]
  affectedRows?: number
  message?: string
  executionMs: number
  sql: string
  rawText?: string
}

export interface RedisKeyItem {
  key: string
  type: string
  ttl: number
}

export interface RedisKeyDetail {
  key: string
  type: string
  ttl: number
  value: unknown
}

export interface DbConnectResult {
  ok: boolean
  tabId: string
  serverVersion?: string
  defaultDatabase?: string
  error?: string
}

export interface UpdateCheckResult {
  currentVersion: string
  latestVersion: string
  hasUpdate: boolean
  releaseName: string
  releaseNotes: string
  publishedAt?: string
  htmlUrl: string
  assetName?: string
  assetSize?: number
  downloadUrl?: string
}

export interface UpdateDownloadProgress {
  downloaded: number
  total: number
  percent: number
  speed: number
}

export interface JshellApi {
  window: {
    minimize: () => Promise<void>
    maximize: () => Promise<void>
    close: () => Promise<void>
    isMaximized: () => Promise<boolean>
    onMaximizedChange: (cb: (maximized: boolean) => void) => () => void
  }
  store: {
    load: () => Promise<WorkspaceData>
    save: (data: WorkspaceData) => Promise<void>
    exportJson: () => Promise<{ canceled: boolean; filePath?: string }>
    importJson: () => Promise<{ canceled: boolean; data?: WorkspaceData; error?: string }>
    pickKeyFile: () => Promise<string | null>
    pickLocalFiles: (multi?: boolean) => Promise<string[]>
    pickLocalFolder: () => Promise<string | null>
  }
  ssh: {
    connect: (tabId: string, config: SessionConfig, cols: number, rows: number) => Promise<SshConnectResult>
    test: (config: SessionConfig) => Promise<TestConnectionResult>
    write: (tabId: string, data: string) => void
    ack: (tabId: string, bytes: number) => void
    resize: (tabId: string, cols: number, rows: number) => void
    disconnect: (tabId: string) => Promise<void>
    listSerialPorts: () => Promise<SerialPortInfo[]>
    getTunnels: (tabId: string) => Promise<SshTunnelRuntimeStatus[]>
    getTrace: (tabId: string) => Promise<ProtocolTraceEntry[]>
    toggleLogging: (tabId: string, enabled?: boolean) => Promise<{ active: boolean; filePath?: string; error?: string }>
    sendModem: (
      tabId: string,
      protocol: 'xmodem' | 'ymodem' | 'zmodem',
      localPath: string,
      blockSize?: 128 | 1024
    ) => Promise<{ ok: boolean; error?: string }>
    receiveModem: (
      tabId: string,
      protocol: 'xmodem' | 'ymodem' | 'zmodem',
      savePathOrDir: string
    ) => Promise<{ ok: boolean; savedPath?: string; error?: string }>
    cancelModem: (tabId: string) => Promise<void>
    onTabData: (tabId: string, cb: (data: string) => void) => () => void
    onData: (cb: (payload: { tabId: string; data: string }) => void) => () => void
    onStatus: (cb: (payload: { tabId: string; status: SessionStatus; error?: string }) => void) => () => void
    onCwd: (cb: (payload: { tabId: string; cwd: string }) => void) => () => void
    onTrace: (cb: (payload: { tabId: string; entry: ProtocolTraceEntry }) => void) => () => void
    onBell: (cb: (payload: { tabId: string }) => void) => () => void
    onModemProgress: (cb: (progress: ModemTransferProgress) => void) => () => void
    onZmodemDetect: (cb: (payload: { tabId: string; direction: 'send' | 'receive' }) => void) => () => void
  }
  sftp: {
    getHomeDir: (tabId: string) => Promise<string>
    list: (tabId: string, remotePath: string) => Promise<FileEntry[]>
    mkdir: (tabId: string, remotePath: string) => Promise<void>
    touch: (tabId: string, remotePath: string) => Promise<void>
    rename: (tabId: string, oldPath: string, newPath: string) => Promise<void>
    remove: (tabId: string, remotePath: string, isDirectory: boolean) => Promise<void>
    chmod: (tabId: string, remotePath: string, mode: number) => Promise<void>
    readFile: (tabId: string, remotePath: string) => Promise<{ content: string; size: number }>
    writeFile: (tabId: string, remotePath: string, content: string) => Promise<void>
    stat: (tabId: string, remotePath: string) => Promise<FileEntry>
  }
  localFs: {
    getHomeDir: () => Promise<string>
    listRoots: () => Promise<string[]>
    list: (localPath: string) => Promise<FileEntry[]>
    mkdir: (localPath: string) => Promise<void>
    rename: (oldPath: string, newPath: string) => Promise<void>
    remove: (localPath: string) => Promise<void>
    openInExplorer: (localPath: string) => Promise<void>
  }
  transfer: {
    start: (req: {
      tabId: string
      direction: TransferDirection
      localPath: string
      remotePath: string
      isDirectory: boolean
    }) => Promise<TransferItem>
    pause: (transferId: string) => Promise<void>
    resume: (transferId: string) => Promise<void>
    cancel: (transferId: string) => Promise<void>
    list: () => Promise<TransferItem[]>
    clearFinished: () => Promise<void>
    onUpdate: (cb: (item: TransferItem) => void) => () => void
  }
  db: {
    connect: (tabId: string, config: DbConnectionConfig) => Promise<DbConnectResult>
    test: (config: DbConnectionConfig) => Promise<TestConnectionResult>
    disconnect: (tabId: string) => Promise<void>
    listDatabases: (tabId: string) => Promise<DbDatabaseInfo[]>
    listTables: (tabId: string, database: string) => Promise<DbTableInfo[]>
    getTableStructure: (tabId: string, database: string, table: string) => Promise<DbTableStructure>
    getTableData: (req: DbTableDataRequest) => Promise<DbTableDataResult>
    insertRow: (req: DbRowInsertRequest) => Promise<{ affectedRows: number; sql: string }>
    updateRow: (req: DbRowUpdateRequest) => Promise<{ affectedRows: number; sql: string }>
    deleteRows: (req: DbRowDeleteRequest) => Promise<{ affectedRows: number; sql: string }>
    createDatabase: (tabId: string, name: string, charset?: string) => Promise<void>
    dropTable: (tabId: string, database: string, table: string) => Promise<void>
    truncateTable: (tabId: string, database: string, table: string) => Promise<void>
    executeQuery: (tabId: string, database: string | undefined, sql: string) => Promise<DbQueryResult>
    redisScanKeys: (tabId: string, dbIndex: number, pattern: string, count?: number) => Promise<RedisKeyItem[]>
    redisGetKey: (tabId: string, dbIndex: number, key: string) => Promise<RedisKeyDetail>
    redisSetKey: (
      tabId: string,
      dbIndex: number,
      payload: { key: string; type: string; value: unknown; ttl?: number }
    ) => Promise<void>
    redisDeleteKey: (tabId: string, dbIndex: number, key: string) => Promise<void>
    redisRenameKey: (tabId: string, dbIndex: number, oldKey: string, newKey: string) => Promise<void>
    redisSetTtl: (tabId: string, dbIndex: number, key: string, ttl: number) => Promise<void>
  }
  updater: {
    getVersion: () => Promise<string>
    check: () => Promise<UpdateCheckResult>
    download: (
      url: string,
      fileName: string
    ) => Promise<{ ok: boolean; filePath?: string; error?: string }>
    cancelDownload: () => Promise<void>
    install: (filePath: string) => Promise<void>
    openReleasePage: (url: string) => Promise<void>
    onProgress: (cb: (progress: UpdateDownloadProgress) => void) => () => void
    onAvailable: (cb: (info: UpdateCheckResult) => void) => () => void
  }
}
