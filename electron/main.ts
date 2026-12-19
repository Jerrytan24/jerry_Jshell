import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import { SshSession } from './core/ssh-session'
import { createRemoteSession, testRemoteConnection } from './core/session-factory'
import { listSerialPorts } from './core/serial-session'
import { ModemTransferManager } from './core/modem-transfer'
import type { RemoteSession } from './core/session-base'
import { SftpService } from './core/sftp-service'
import { TransferManager } from './core/transfer-manager'
import {
  getLocalHomeDir,
  listLocalDir,
  listLocalRoots,
  mkdirLocal,
  removeLocal,
  renameLocal
} from './core/local-fs'
import { WorkspaceStore } from './core/workspace-store'
import { DbManager } from './core/db/db-manager'
import { GitHubReleaseUpdater } from './core/updater'
import type {
  DbConnectionConfig,
  DbRowDeleteRequest,
  DbRowInsertRequest,
  DbRowUpdateRequest,
  DbTableDataRequest,
  SessionConfig,
  TransferDirection,
  WorkspaceData
} from '../src/shared/types'

let mainWindow: BrowserWindow | null = null

const sessions = new Map<string, RemoteSession>()
const sftpService = new SftpService()
const dbManager = new DbManager()
const transferManager = new TransferManager((item) => {
  sendToRenderer('transfer:update', item)
})
const modemManager = new ModemTransferManager((progress) => {
  sendToRenderer('modem:progress', progress)
})

let workspaceStore: WorkspaceStore
let releaseUpdater: GitHubReleaseUpdater

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload)
  }
}

function getActiveSshSession(tabId: string): SshSession {
  const session = sessions.get(tabId)
  if (!session || !(session instanceof SshSession) || !session.isConnected()) {
    throw new Error('当前会话未建立 SSH 连接，SFTP 仅支持 SSH 协议')
  }
  return session
}

function getActiveSession(tabId: string): SshSession {
  return getActiveSshSession(tabId)
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 960,
    minHeight: 620,
    frame: false,
    backgroundColor: '#0d1117',
    title: 'JShell',
    icon: path.join(__dirname, '../build/icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false
    }
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.on('maximize', () => sendToRenderer('window:maximized', true))
  mainWindow.on('unmaximize', () => sendToRenderer('window:maximized', false))

  mainWindow.on('closed', () => {
    for (const tabId of Array.from(sessions.keys())) {
      cleanupTab(tabId)
    }
    void dbManager.disconnectAll()
    mainWindow = null
  })

  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
  }
}

function cleanupTab(tabId: string): void {
  transferManager.cancelForTab(tabId)
  sftpService.close(tabId)
  const existing = sessions.get(tabId)
  modemManager.cancel(tabId, existing)
  if (existing) {
    existing.disconnect()
    sessions.delete(tabId)
  }
}

function registerIpcHandlers(): void {
  // Window controls
  ipcMain.handle('window:minimize', () => mainWindow?.minimize())
  ipcMain.handle('window:maximize', () => {
    if (!mainWindow) return
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
  })
  ipcMain.handle('window:close', () => mainWindow?.close())
  ipcMain.handle('window:isMaximized', () => mainWindow?.isMaximized() ?? false)

  // Workspace store & dialogs
  ipcMain.handle('store:load', () => workspaceStore.load())
  ipcMain.handle('store:save', (_e, data: WorkspaceData) => workspaceStore.save(data))

  ipcMain.handle('store:exportJson', async () => {
    const data = await workspaceStore.load()
    const res = await dialog.showSaveDialog({
      title: '导出 JShell 会话配置（不含明文密码）',
      defaultPath: 'jshell-sessions.json',
      filters: [{ name: 'JSON 文件', extensions: ['json'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await fs.writeFile(res.filePath, workspaceStore.serializeForExport(data), 'utf8')
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('store:importJson', async () => {
    const res = await dialog.showOpenDialog({
      title: '导入 JShell 会话配置',
      properties: ['openFile'],
      filters: [{ name: 'JSON 文件', extensions: ['json'] }]
    })
    if (res.canceled || !res.filePaths[0]) return { canceled: true }
    try {
      const raw = await fs.readFile(res.filePaths[0], 'utf8')
      const parsed = JSON.parse(raw) as Partial<WorkspaceData>
      if (!Array.isArray(parsed.sessions)) {
        return { canceled: false, error: '无效的 JShell 配置文件格式' }
      }
      const current = await workspaceStore.load()
      const existingGroupIds = new Set(current.groups.map((g) => g.id))
      const existingSessionIds = new Set(current.sessions.map((s) => s.id))
      const existingDbIds = new Set((current.dbConnections || []).map((d) => d.id))
      const merged: WorkspaceData = {
        groups: [
          ...current.groups,
          ...(parsed.groups || []).filter((g) => g && g.id && !existingGroupIds.has(g.id))
        ],
        sessions: [
          ...current.sessions,
          ...(parsed.sessions || []).filter((s) => s && s.id && !existingSessionIds.has(s.id))
        ],
        dbConnections: [
          ...(current.dbConnections || []),
          ...(parsed.dbConnections || []).filter((d) => d && d.id && !existingDbIds.has(d.id))
        ],
        settings: current.settings
      }
      await workspaceStore.save(merged)
      return { canceled: false, data: merged }
    } catch (err) {
      return {
        canceled: false,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  })

  ipcMain.handle('store:pickKeyFile', async () => {
    const res = await dialog.showOpenDialog({
      title: '选择 SSH 私钥文件',
      properties: ['openFile', 'showHiddenFiles']
    })
    return res.canceled ? null : res.filePaths[0] || null
  })

  ipcMain.handle('store:pickLocalFiles', async (_e, multi = true) => {
    const res = await dialog.showOpenDialog({
      title: '选择要上传的文件',
      properties: multi ? ['openFile', 'multiSelections'] : ['openFile']
    })
    return res.canceled ? [] : res.filePaths
  })

  ipcMain.handle('store:pickLocalFolder', async () => {
    const res = await dialog.showOpenDialog({
      title: '选择本地目录',
      properties: ['openDirectory', 'createDirectory']
    })
    return res.canceled ? null : res.filePaths[0] || null
  })

  // Unified multi-protocol sessions: SSH / Telnet / Rlogin / Serial / RDP
  ipcMain.handle(
    'ssh:connect',
    async (_e, tabId: string, config: SessionConfig, cols: number, rows: number) => {
      cleanupTab(tabId)
      const dataChannel = `ssh:d:${tabId}`
      const protocol = config.protocol || 'ssh'
      const session = createRemoteSession(tabId, config, {
        onData: (data) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send(dataChannel, data)
          }
        },
        onStatus: (status, error) => sendToRenderer('ssh:status', { tabId, status, error }),
        onCwd: (cwd) => sendToRenderer('ssh:cwd', { tabId, cwd }),
        onTrace: (entry) => sendToRenderer('session:trace', { tabId, entry }),
        onBell: () => sendToRenderer('session:bell', { tabId }),
        onZmodemDetect: (direction) => sendToRenderer('modem:zmodemDetect', { tabId, direction })
      })
      sessions.set(tabId, session)

      try {
        const summary = await session.connect(cols, rows)
        const homeDir = config.startupPath?.trim() || '/'
        return {
          ok: true,
          tabId,
          protocol,
          homeDir,
          latencyMs: summary.latencyMs,
          tcpLatencyMs: summary.tcpLatencyMs,
          usedLegacyAlgorithms: summary.usedLegacyAlgorithms,
          logFilePath: summary.logFilePath,
          tunnels: summary.tunnels
        }
      } catch (err) {
        cleanupTab(tabId)
        const error = err instanceof Error ? err.message : String(err)
        sendToRenderer('ssh:status', { tabId, status: 'error', error })
        return { ok: false, tabId, protocol, error }
      }
    }
  )

  ipcMain.handle('ssh:test', (_e, config: SessionConfig) => testRemoteConnection(config))

  ipcMain.handle('serial:listPorts', () => listSerialPorts())

  ipcMain.handle('session:getTunnels', (_e, tabId: string) => {
    return sessions.get(tabId)?.getTunnels() || []
  })

  ipcMain.handle('session:getTrace', (_e, tabId: string) => {
    return sessions.get(tabId)?.getTraces() || []
  })

  ipcMain.handle('session:toggleLogging', async (_e, tabId: string, enabled?: boolean) => {
    const session = sessions.get(tabId)
    if (!session) return { active: false, error: '会话未连接' }
    try {
      return await session.toggleLogging(enabled)
    } catch (err) {
      return { active: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle(
    'modem:send',
    async (
      _e,
      tabId: string,
      protocol: 'xmodem' | 'ymodem' | 'zmodem',
      localPath: string,
      blockSize?: 128 | 1024
    ) => {
      const session = sessions.get(tabId)
      if (!session) return { ok: false, error: '会话未连接' }
      return modemManager.sendFile(session, protocol, localPath, blockSize)
    }
  )

  ipcMain.handle(
    'modem:receive',
    async (
      _e,
      tabId: string,
      protocol: 'xmodem' | 'ymodem' | 'zmodem',
      savePathOrDir: string
    ) => {
      const session = sessions.get(tabId)
      if (!session) return { ok: false, error: '会话未连接' }
      return modemManager.receiveFile(session, protocol, savePathOrDir)
    }
  )

  ipcMain.handle('modem:cancel', (_e, tabId: string) => {
    modemManager.cancel(tabId, sessions.get(tabId))
  })

  ipcMain.on('ssh:write', (_e, tabId: string, data: string) => {
    sessions.get(tabId)?.write(data)
  })

  ipcMain.on('ssh:ack', (_e, tabId: string, bytes: number) => {
    sessions.get(tabId)?.ackOutput(bytes)
  })

  ipcMain.on('ssh:resize', (_e, tabId: string, cols: number, rows: number) => {
    sessions.get(tabId)?.resize(cols, rows)
  })

  ipcMain.handle('ssh:disconnect', (_e, tabId: string) => {
    cleanupTab(tabId)
  })

  // SFTP
  ipcMain.handle('sftp:getHomeDir', async (_e, tabId: string) => {
    const s = getActiveSession(tabId)
    return sftpService.getHomeDir(tabId, s.getConnection())
  })

  ipcMain.handle('sftp:list', async (_e, tabId: string, remotePath: string) => {
    const s = getActiveSession(tabId)
    return sftpService.list(tabId, s.getConnection(), remotePath)
  })

  ipcMain.handle('sftp:mkdir', async (_e, tabId: string, remotePath: string) => {
    const s = getActiveSession(tabId)
    return sftpService.mkdir(tabId, s.getConnection(), remotePath)
  })

  ipcMain.handle('sftp:touch', async (_e, tabId: string, remotePath: string) => {
    const s = getActiveSession(tabId)
    return sftpService.touch(tabId, s.getConnection(), remotePath)
  })

  ipcMain.handle('sftp:rename', async (_e, tabId: string, oldPath: string, newPath: string) => {
    const s = getActiveSession(tabId)
    return sftpService.rename(tabId, s.getConnection(), oldPath, newPath)
  })

  ipcMain.handle(
    'sftp:remove',
    async (_e, tabId: string, remotePath: string, isDirectory: boolean) => {
      const s = getActiveSession(tabId)
      return sftpService.remove(tabId, s.getConnection(), remotePath, isDirectory)
    }
  )

  ipcMain.handle('sftp:chmod', async (_e, tabId: string, remotePath: string, mode: number) => {
    const s = getActiveSession(tabId)
    return sftpService.chmod(tabId, s.getConnection(), remotePath, mode)
  })

  ipcMain.handle('sftp:readFile', async (_e, tabId: string, remotePath: string) => {
    const s = getActiveSession(tabId)
    return sftpService.readFile(tabId, s.getConnection(), remotePath)
  })

  ipcMain.handle(
    'sftp:writeFile',
    async (_e, tabId: string, remotePath: string, content: string) => {
      const s = getActiveSession(tabId)
      return sftpService.writeFile(tabId, s.getConnection(), remotePath, content)
    }
  )

  ipcMain.handle('sftp:stat', async (_e, tabId: string, remotePath: string) => {
    const s = getActiveSession(tabId)
    return sftpService.stat(tabId, s.getConnection(), remotePath)
  })

  // Local FS
  ipcMain.handle('localFs:getHomeDir', () => getLocalHomeDir())
  ipcMain.handle('localFs:listRoots', () => listLocalRoots())
  ipcMain.handle('localFs:list', (_e, localPath: string) => listLocalDir(localPath))
  ipcMain.handle('localFs:mkdir', (_e, localPath: string) => mkdirLocal(localPath))
  ipcMain.handle('localFs:rename', (_e, oldPath: string, newPath: string) =>
    renameLocal(oldPath, newPath)
  )
  ipcMain.handle('localFs:remove', (_e, localPath: string) => removeLocal(localPath))
  ipcMain.handle('localFs:openInExplorer', async (_e, localPath: string) => {
    shell.showItemInFolder(localPath)
  })

  // Transfer Queue
  ipcMain.handle(
    'transfer:start',
    async (
      _e,
      req: {
        tabId: string
        direction: TransferDirection
        localPath: string
        remotePath: string
        isDirectory: boolean
      }
    ) => {
      const s = getActiveSession(req.tabId)
      return transferManager.start(s.getConnection(), req)
    }
  )
  ipcMain.handle('transfer:pause', (_e, id: string) => transferManager.pause(id))
  ipcMain.handle('transfer:resume', (_e, id: string) => transferManager.resume(id))
  ipcMain.handle('transfer:cancel', (_e, id: string) => transferManager.cancel(id))
  ipcMain.handle('transfer:list', () => transferManager.list())
  ipcMain.handle('transfer:clearFinished', () => transferManager.clearFinished())

  // Database Engine (MySQL / MariaDB / PostgreSQL / Oracle / Redis + SSH Tunnel)
  ipcMain.handle('db:connect', async (_e, tabId: string, config: DbConnectionConfig) => {
    const ws = await workspaceStore.load()
    return dbManager.connect(tabId, config, ws.sessions)
  })
  ipcMain.handle('db:test', async (_e, config: DbConnectionConfig) => {
    const ws = await workspaceStore.load()
    return dbManager.testConnection(config, ws.sessions)
  })
  ipcMain.handle('db:disconnect', (_e, tabId: string) => dbManager.disconnect(tabId))
  ipcMain.handle('db:listDatabases', (_e, tabId: string) => dbManager.listDatabases(tabId))
  ipcMain.handle('db:listTables', (_e, tabId: string, database: string) =>
    dbManager.listTables(tabId, database)
  )
  ipcMain.handle('db:getTableStructure', (_e, tabId: string, database: string, table: string) =>
    dbManager.getTableStructure(tabId, database, table)
  )
  ipcMain.handle('db:getTableData', (_e, req: DbTableDataRequest) =>
    dbManager.getTableData(req)
  )
  ipcMain.handle('db:insertRow', (_e, req: DbRowInsertRequest) => dbManager.insertRow(req))
  ipcMain.handle('db:updateRow', (_e, req: DbRowUpdateRequest) => dbManager.updateRow(req))
  ipcMain.handle('db:deleteRows', (_e, req: DbRowDeleteRequest) => dbManager.deleteRows(req))
  ipcMain.handle('db:createDatabase', (_e, tabId: string, name: string, charset?: string) =>
    dbManager.createDatabase(tabId, name, charset)
  )
  ipcMain.handle('db:dropTable', (_e, tabId: string, database: string, table: string) =>
    dbManager.dropTable(tabId, database, table)
  )
  ipcMain.handle('db:truncateTable', (_e, tabId: string, database: string, table: string) =>
    dbManager.truncateTable(tabId, database, table)
  )
  ipcMain.handle(
    'db:executeQuery',
    (_e, tabId: string, database: string | undefined, sql: string) =>
      dbManager.executeQuery(tabId, database, sql)
  )
  ipcMain.handle(
    'db:redisScanKeys',
    (_e, tabId: string, dbIndex: number, pattern: string, count?: number) =>
      dbManager.redisScanKeys(tabId, dbIndex, pattern, count)
  )
  ipcMain.handle('db:redisGetKey', (_e, tabId: string, dbIndex: number, key: string) =>
    dbManager.redisGetKey(tabId, dbIndex, key)
  )
  ipcMain.handle(
    'db:redisSetKey',
    (
      _e,
      tabId: string,
      dbIndex: number,
      payload: { key: string; type: string; value: unknown; ttl?: number }
    ) => dbManager.redisSetKey(tabId, dbIndex, payload)
  )
  ipcMain.handle('db:redisDeleteKey', (_e, tabId: string, dbIndex: number, key: string) =>
    dbManager.redisDeleteKey(tabId, dbIndex, key)
  )
  ipcMain.handle(
    'db:redisRenameKey',
    (_e, tabId: string, dbIndex: number, oldKey: string, newKey: string) =>
      dbManager.redisRenameKey(tabId, dbIndex, oldKey, newKey)
  )
  ipcMain.handle(
    'db:redisSetTtl',
    (_e, tabId: string, dbIndex: number, key: string, ttl: number) =>
      dbManager.redisSetTtl(tabId, dbIndex, key, ttl)
  )

  // GitHub Release Auto-Updater
  ipcMain.handle('updater:getVersion', () => app.getVersion())
  ipcMain.handle('updater:check', () => releaseUpdater.check())
  ipcMain.handle('updater:download', async (_e, url: string, fileName: string) => {
    try {
      const targetDir = path.join(app.getPath('temp'), 'jshell-updates')
      const filePath = await releaseUpdater.download(url, fileName, targetDir, (progress) => {
        sendToRenderer('updater:progress', progress)
      })
      return { ok: true, filePath }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('updater:cancelDownload', () => {
    releaseUpdater.cancelDownload()
  })
  ipcMain.handle('updater:install', async (_e, filePath: string) => {
    releaseUpdater.launchInstaller(filePath)
    setTimeout(() => {
      app.quit()
    }, 500)
  })
  ipcMain.handle('updater:openReleasePage', async (_e, url: string) => {
    await shell.openExternal(url)
  })
}

// Prevent Chromium from throttling background timers / GPU frames
app.commandLine.appendSwitch('disable-renderer-backgrounding')

app.whenReady().then(() => {
  workspaceStore = new WorkspaceStore(app.getPath('userData'), {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
    decrypt: (cipher) => safeStorage.decryptString(Buffer.from(cipher, 'base64'))
  })

  releaseUpdater = new GitHubReleaseUpdater(app.getVersion())

  registerIpcHandlers()
  createWindow()

  // Silent background check for new GitHub Release 5s after startup
  setTimeout(() => {
    releaseUpdater
      .check()
      .then((info) => {
        if (info.hasUpdate) {
          sendToRenderer('updater:available', info)
        }
      })
      .catch(() => {
        // Ignore offline / rate-limit errors on background check
      })
  }, 5000)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
