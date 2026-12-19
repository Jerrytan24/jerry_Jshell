import { contextBridge, ipcRenderer } from 'electron'
import type {
  DbConnectionConfig,
  DbRowDeleteRequest,
  DbRowInsertRequest,
  DbRowUpdateRequest,
  DbTableDataRequest,
  JshellApi,
  SessionConfig,
  TransferItem,
  UpdateCheckResult,
  UpdateDownloadProgress,
  WorkspaceData
} from '../src/shared/types'

const api: JshellApi = {
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    onMaximizedChange: (cb) => {
      const listener = (_e: unknown, maximized: boolean) => cb(maximized)
      ipcRenderer.on('window:maximized', listener)
      return () => ipcRenderer.removeListener('window:maximized', listener)
    }
  },
  store: {
    load: () => ipcRenderer.invoke('store:load'),
    save: (data: WorkspaceData) => ipcRenderer.invoke('store:save', data),
    exportJson: () => ipcRenderer.invoke('store:exportJson'),
    importJson: () => ipcRenderer.invoke('store:importJson'),
    pickKeyFile: () => ipcRenderer.invoke('store:pickKeyFile'),
    pickLocalFiles: (multi = true) => ipcRenderer.invoke('store:pickLocalFiles', multi),
    pickLocalFolder: () => ipcRenderer.invoke('store:pickLocalFolder')
  },
  ssh: {
    connect: (tabId: string, config: SessionConfig, cols: number, rows: number) =>
      ipcRenderer.invoke('ssh:connect', tabId, config, cols, rows),
    test: (config: SessionConfig) => ipcRenderer.invoke('ssh:test', config),
    write: (tabId: string, data: string) => ipcRenderer.send('ssh:write', tabId, data),
    ack: (tabId: string, bytes: number) => ipcRenderer.send('ssh:ack', tabId, bytes),
    resize: (tabId: string, cols: number, rows: number) =>
      ipcRenderer.send('ssh:resize', tabId, cols, rows),
    disconnect: (tabId: string) => ipcRenderer.invoke('ssh:disconnect', tabId),
    listSerialPorts: () => ipcRenderer.invoke('serial:listPorts'),
    getTunnels: (tabId: string) => ipcRenderer.invoke('session:getTunnels', tabId),
    getTrace: (tabId: string) => ipcRenderer.invoke('session:getTrace', tabId),
    toggleLogging: (tabId: string, enabled?: boolean) =>
      ipcRenderer.invoke('session:toggleLogging', tabId, enabled),
    sendModem: (
      tabId: string,
      protocol: 'xmodem' | 'ymodem' | 'zmodem',
      localPath: string,
      blockSize?: 128 | 1024
    ) => ipcRenderer.invoke('modem:send', tabId, protocol, localPath, blockSize),
    receiveModem: (
      tabId: string,
      protocol: 'xmodem' | 'ymodem' | 'zmodem',
      savePathOrDir: string
    ) => ipcRenderer.invoke('modem:receive', tabId, protocol, savePathOrDir),
    cancelModem: (tabId: string) => ipcRenderer.invoke('modem:cancel', tabId),
    onTabData: (tabId: string, cb: (data: string) => void) => {
      const channel = `ssh:d:${tabId}`
      const listener = (_e: unknown, data: string) => cb(data)
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.removeListener(channel, listener)
    },
    onData: (cb) => {
      const listener = (_e: unknown, payload: { tabId: string; data: string }) => cb(payload)
      ipcRenderer.on('ssh:data', listener)
      return () => ipcRenderer.removeListener('ssh:data', listener)
    },
    onStatus: (cb) => {
      const listener = (_e: unknown, payload: any) => cb(payload)
      ipcRenderer.on('ssh:status', listener)
      return () => ipcRenderer.removeListener('ssh:status', listener)
    },
    onCwd: (cb) => {
      const listener = (_e: unknown, payload: { tabId: string; cwd: string }) => cb(payload)
      ipcRenderer.on('ssh:cwd', listener)
      return () => ipcRenderer.removeListener('ssh:cwd', listener)
    },
    onTrace: (cb) => {
      const listener = (_e: unknown, payload: any) => cb(payload)
      ipcRenderer.on('session:trace', listener)
      return () => ipcRenderer.removeListener('session:trace', listener)
    },
    onBell: (cb) => {
      const listener = (_e: unknown, payload: { tabId: string }) => cb(payload)
      ipcRenderer.on('session:bell', listener)
      return () => ipcRenderer.removeListener('session:bell', listener)
    },
    onModemProgress: (cb) => {
      const listener = (_e: unknown, payload: any) => cb(payload)
      ipcRenderer.on('modem:progress', listener)
      return () => ipcRenderer.removeListener('modem:progress', listener)
    },
    onZmodemDetect: (cb) => {
      const listener = (_e: unknown, payload: { tabId: string; direction: 'send' | 'receive' }) =>
        cb(payload)
      ipcRenderer.on('modem:zmodemDetect', listener)
      return () => ipcRenderer.removeListener('modem:zmodemDetect', listener)
    }
  },
  sftp: {
    getHomeDir: (tabId) => ipcRenderer.invoke('sftp:getHomeDir', tabId),
    list: (tabId, remotePath) => ipcRenderer.invoke('sftp:list', tabId, remotePath),
    mkdir: (tabId, remotePath) => ipcRenderer.invoke('sftp:mkdir', tabId, remotePath),
    touch: (tabId, remotePath) => ipcRenderer.invoke('sftp:touch', tabId, remotePath),
    rename: (tabId, oldPath, newPath) =>
      ipcRenderer.invoke('sftp:rename', tabId, oldPath, newPath),
    remove: (tabId, remotePath, isDirectory) =>
      ipcRenderer.invoke('sftp:remove', tabId, remotePath, isDirectory),
    chmod: (tabId, remotePath, mode) => ipcRenderer.invoke('sftp:chmod', tabId, remotePath, mode),
    readFile: (tabId, remotePath) => ipcRenderer.invoke('sftp:readFile', tabId, remotePath),
    writeFile: (tabId, remotePath, content) =>
      ipcRenderer.invoke('sftp:writeFile', tabId, remotePath, content),
    stat: (tabId, remotePath) => ipcRenderer.invoke('sftp:stat', tabId, remotePath)
  },
  localFs: {
    getHomeDir: () => ipcRenderer.invoke('localFs:getHomeDir'),
    listRoots: () => ipcRenderer.invoke('localFs:listRoots'),
    list: (localPath) => ipcRenderer.invoke('localFs:list', localPath),
    mkdir: (localPath) => ipcRenderer.invoke('localFs:mkdir', localPath),
    rename: (oldPath, newPath) => ipcRenderer.invoke('localFs:rename', oldPath, newPath),
    remove: (localPath) => ipcRenderer.invoke('localFs:remove', localPath),
    openInExplorer: (localPath) => ipcRenderer.invoke('localFs:openInExplorer', localPath)
  },
  transfer: {
    start: (req) => ipcRenderer.invoke('transfer:start', req),
    pause: (transferId) => ipcRenderer.invoke('transfer:pause', transferId),
    resume: (transferId) => ipcRenderer.invoke('transfer:resume', transferId),
    cancel: (transferId) => ipcRenderer.invoke('transfer:cancel', transferId),
    list: () => ipcRenderer.invoke('transfer:list'),
    clearFinished: () => ipcRenderer.invoke('transfer:clearFinished'),
    onUpdate: (cb) => {
      const listener = (_e: unknown, item: TransferItem) => cb(item)
      ipcRenderer.on('transfer:update', listener)
      return () => ipcRenderer.removeListener('transfer:update', listener)
    }
  },
  db: {
    connect: (tabId: string, config: DbConnectionConfig) =>
      ipcRenderer.invoke('db:connect', tabId, config),
    test: (config: DbConnectionConfig) => ipcRenderer.invoke('db:test', config),
    disconnect: (tabId: string) => ipcRenderer.invoke('db:disconnect', tabId),
    listDatabases: (tabId: string) => ipcRenderer.invoke('db:listDatabases', tabId),
    listTables: (tabId: string, database: string) =>
      ipcRenderer.invoke('db:listTables', tabId, database),
    getTableStructure: (tabId: string, database: string, table: string) =>
      ipcRenderer.invoke('db:getTableStructure', tabId, database, table),
    getTableData: (req: DbTableDataRequest) => ipcRenderer.invoke('db:getTableData', req),
    insertRow: (req: DbRowInsertRequest) => ipcRenderer.invoke('db:insertRow', req),
    updateRow: (req: DbRowUpdateRequest) => ipcRenderer.invoke('db:updateRow', req),
    deleteRows: (req: DbRowDeleteRequest) => ipcRenderer.invoke('db:deleteRows', req),
    createDatabase: (tabId: string, name: string, charset?: string) =>
      ipcRenderer.invoke('db:createDatabase', tabId, name, charset),
    dropTable: (tabId: string, database: string, table: string) =>
      ipcRenderer.invoke('db:dropTable', tabId, database, table),
    truncateTable: (tabId: string, database: string, table: string) =>
      ipcRenderer.invoke('db:truncateTable', tabId, database, table),
    executeQuery: (tabId: string, database: string | undefined, sql: string) =>
      ipcRenderer.invoke('db:executeQuery', tabId, database, sql),
    redisScanKeys: (tabId: string, dbIndex: number, pattern: string, count?: number) =>
      ipcRenderer.invoke('db:redisScanKeys', tabId, dbIndex, pattern, count),
    redisGetKey: (tabId: string, dbIndex: number, key: string) =>
      ipcRenderer.invoke('db:redisGetKey', tabId, dbIndex, key),
    redisSetKey: (tabId: string, dbIndex: number, payload) =>
      ipcRenderer.invoke('db:redisSetKey', tabId, dbIndex, payload),
    redisDeleteKey: (tabId: string, dbIndex: number, key: string) =>
      ipcRenderer.invoke('db:redisDeleteKey', tabId, dbIndex, key),
    redisRenameKey: (tabId: string, dbIndex: number, oldKey: string, newKey: string) =>
      ipcRenderer.invoke('db:redisRenameKey', tabId, dbIndex, oldKey, newKey),
    redisSetTtl: (tabId: string, dbIndex: number, key: string, ttl: number) =>
      ipcRenderer.invoke('db:redisSetTtl', tabId, dbIndex, key, ttl)
  },
  updater: {
    getVersion: () => ipcRenderer.invoke('updater:getVersion'),
    check: () => ipcRenderer.invoke('updater:check'),
    download: (url: string, fileName: string) =>
      ipcRenderer.invoke('updater:download', url, fileName),
    cancelDownload: () => ipcRenderer.invoke('updater:cancelDownload'),
    install: (filePath: string) => ipcRenderer.invoke('updater:install', filePath),
    openReleasePage: (url: string) => ipcRenderer.invoke('updater:openReleasePage', url),
    onProgress: (cb: (progress: UpdateDownloadProgress) => void) => {
      const listener = (_e: unknown, progress: UpdateDownloadProgress) => cb(progress)
      ipcRenderer.on('updater:progress', listener)
      return () => ipcRenderer.removeListener('updater:progress', listener)
    },
    onAvailable: (cb: (info: UpdateCheckResult) => void) => {
      const listener = (_e: unknown, info: UpdateCheckResult) => cb(info)
      ipcRenderer.on('updater:available', listener)
      return () => ipcRenderer.removeListener('updater:available', listener)
    }
  }
}

contextBridge.exposeInMainWorld('jshell', api)
