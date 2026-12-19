import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  AnyOpenTab,
  DbConnectionConfig,
  FileEntry,
  OpenDbTab,
  OpenTab,
  SessionConfig,
  SessionGroup,
  TerminalSettings,
  TransferItem,
  UpdateCheckResult,
  ViewMode,
  WorkspaceData
} from '@shared/types'
import { TitleBar } from './components/TitleBar'
import { Sidebar } from './components/Sidebar'
import { WelcomeView } from './components/WelcomeView'
import { SessionWorkspace } from './components/SessionWorkspace'
import { DbWorkspace } from './components/DbWorkspace'
import { TransferDrawer } from './components/TransferDrawer'
import { SessionModal } from './components/SessionModal'
import { DbConnectionModal } from './components/DbConnectionModal'
import { RemoteEditorModal } from './components/RemoteEditorModal'
import { ChmodModal } from './components/ChmodModal'
import { SettingsModal } from './components/SettingsModal'
import { UpdateModal } from './components/UpdateModal'
import { uid } from './utils/format'

const FALLBACK_SETTINGS: TerminalSettings = {
  fontSize: 13.5,
  fontFamily: "'Cascadia Code', 'JetBrains Mono', 'Fira Code', Consolas, monospace",
  lineHeight: 1.32,
  cursorStyle: 'bar',
  scrollback: 10000,
  copyOnSelect: false,
  rightClickPaste: true,
  showHiddenFiles: true
}

interface ToastItem {
  id: string
  kind: 'success' | 'error' | 'info'
  message: string
}

export const App: React.FC = () => {
  const [workspace, setWorkspace] = useState<WorkspaceData>({
    groups: [],
    sessions: [],
    dbConnections: [],
    settings: FALLBACK_SETTINGS
  })
  const [localHome, setLocalHome] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [sidebarMode, setSidebarMode] = useState<'ssh' | 'db'>('ssh')

  const [tabs, setTabs] = useState<AnyOpenTab[]>([])
  const [activeTabId, setActiveTabId] = useState<string | null>(null)

  const [transfers, setTransfers] = useState<TransferItem[]>([])
  const [transferDrawerOpen, setTransferDrawerOpen] = useState(false)
  const [refreshSignal, setRefreshSignal] = useState(0)

  // Modals
  const [sessionModal, setSessionModal] = useState<{
    open: boolean
    editing: SessionConfig | null
    defaultGroupId: string | null
  }>({ open: false, editing: null, defaultGroupId: null })

  const [dbModal, setDbModal] = useState<{
    open: boolean
    editing: DbConnectionConfig | null
    defaultGroupId: string | null
  }>({ open: false, editing: null, defaultGroupId: null })

  const [settingsOpen, setSettingsOpen] = useState(false)
  const [updateModalOpen, setUpdateModalOpen] = useState(false)
  const [availableUpdate, setAvailableUpdate] = useState<UpdateCheckResult | null>(null)
  const [appVersion, setAppVersion] = useState('0.1.0')
  const [editorState, setEditorState] = useState<{
    tabId: string
    remotePath: string
  } | null>(null)
  const [chmodState, setChmodState] = useState<{
    tabId: string
    entry: FileEntry
  } | null>(null)

  const [toasts, setToasts] = useState<ToastItem[]>([])

  const notify = useCallback((kind: ToastItem['kind'], message: string) => {
    const id = uid('toast')
    setToasts((prev) => [...prev.slice(-3), { id, kind, message }])
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
    }, 3600)
  }, [])

  const persistWorkspace = useCallback((next: WorkspaceData) => {
    setWorkspace(next)
    window.jshell.store.save(next).catch(() => {})
  }, [])

  useEffect(() => {
    window.jshell.store
      .load()
      .then((loaded) =>
        setWorkspace({
          ...loaded,
          dbConnections: loaded.dbConnections || []
        })
      )
      .catch(() => {})
    window.jshell.localFs
      .getHomeDir()
      .then(setLocalHome)
      .catch(() => {})
    window.jshell.transfer
      .list()
      .then(setTransfers)
      .catch(() => {})
    window.jshell.updater
      .getVersion()
      .then(setAppVersion)
      .catch(() => {})

    const offUpdateAvailable = window.jshell.updater.onAvailable((info) => {
      setAvailableUpdate(info)
      notify('info', `发现 JShell 新版本 v${info.latestVersion}，点击左下角版本号即可同步更新`)
    })

    const offStatus = window.jshell.ssh.onStatus(({ tabId, status, error }) => {
      setTabs((prev) => {
        const target = prev.find((t) => t.tabId === tabId)
        if (!target || (target.status === status && target.error === error)) return prev
        return prev.map((t) => (t.tabId === tabId ? { ...t, status, error } : t))
      })
    })

    const offCwd = window.jshell.ssh.onCwd(({ tabId, cwd }) => {
      setTabs((prev) => {
        const target = prev.find((t) => t.tabId === tabId)
        if (!target || target.kind !== 'ssh' || target.remotePath === cwd) return prev
        return prev.map((t) =>
          t.tabId === tabId && t.kind === 'ssh' ? { ...t, remotePath: cwd } : t
        )
      })
    })

    const offTransfer = window.jshell.transfer.onUpdate((item) => {
      setTransfers((prev) => {
        const idx = prev.findIndex((x) => x.id === item.id)
        if (idx >= 0) {
          const copy = [...prev]
          copy[idx] = item
          return copy
        }
        return [item, ...prev]
      })
      if (item.status === 'completed') {
        setRefreshSignal((n) => n + 1)
      }
    })

    return () => {
      offStatus()
      offCwd()
      offTransfer()
      offUpdateAvailable()
    }
  }, [notify])

  const connectConfigInTab = useCallback(
    async (
      tabId: string,
      config: SessionConfig,
      dims: { cols: number; rows: number } = { cols: 100, rows: 30 }
    ) => {
      setTabs((prev) =>
        prev.map((t) =>
          t.tabId === tabId ? { ...t, status: 'connecting', error: undefined } : t
        )
      )

      const res = await window.jshell.ssh.connect(tabId, config, dims.cols, dims.rows)
      if (res.ok) {
        setTabs((prev) =>
          prev.map((t) =>
            t.tabId === tabId && t.kind === 'ssh'
              ? {
                  ...t,
                  status: 'connected',
                  error: undefined,
                  connectLatencyMs: res.latencyMs,
                  loggingActive: Boolean(res.logFilePath),
                  logFilePath: res.logFilePath,
                  remotePath: res.homeDir || t.remotePath || '/'
                }
              : t
          )
        )
        if (res.usedLegacyAlgorithms) {
          notify('info', `${config.name} 已使用网络/安全设备兼容算法建连 (${res.latencyMs ?? 0}ms)`)
        }
      } else {
        setTabs((prev) =>
          prev.map((t) =>
            t.tabId === tabId
              ? { ...t, status: 'error', error: res.error || '连接失败' }
              : t
          )
        )
      }
    },
    [notify]
  )

  const connectDbInTab = useCallback(async (tabId: string, config: DbConnectionConfig) => {
    setTabs((prev) =>
      prev.map((t) =>
        t.tabId === tabId ? { ...t, status: 'connecting', error: undefined } : t
      )
    )
    const res = await window.jshell.db.connect(tabId, config)
    if (res.ok) {
      setTabs((prev) =>
        prev.map((t) =>
          t.tabId === tabId && t.kind === 'db'
            ? {
                ...t,
                status: 'connected',
                error: undefined,
                serverVersion: res.serverVersion
              }
            : t
        )
      )
    } else {
      setTabs((prev) =>
        prev.map((t) =>
          t.tabId === tabId
            ? { ...t, status: 'error', error: res.error || '数据库连接失败' }
            : t
        )
      )
    }
  }, [])

  const openSession = useCallback(
    (config: SessionConfig) => {
      const tabId = uid('tab')
      const proto = config.protocol || 'ssh'
      const newTab: OpenTab = {
        kind: 'ssh',
        tabId,
        sessionId: config.id,
        protocol: proto,
        title: config.name || config.host,
        host: config.host,
        port: config.port ?? (proto === 'serial' ? 0 : 22),
        username: config.username,
        status: 'connecting',
        viewMode: 'terminal',
        remotePath: config.startupPath || '/',
        localPath: localHome || '',
        config
      }

      setTabs((prev) => [...prev, newTab])
      setActiveTabId(tabId)

      setWorkspace((prev) => {
        const exists = prev.sessions.some((s) => s.id === config.id)
        if (!exists) return prev
        const next: WorkspaceData = {
          ...prev,
          sessions: prev.sessions.map((s) =>
            s.id === config.id ? { ...s, lastConnectedAt: Date.now() } : s
          )
        }
        window.jshell.store.save(next).catch(() => {})
        return next
      })

      // Connect immediately on next micro-frame once xterm attaches its per-tab listener
      requestAnimationFrame(() => {
        void connectConfigInTab(tabId, config)
      })
    },
    [localHome, connectConfigInTab]
  )

  const openDbConnection = useCallback(
    (config: DbConnectionConfig) => {
      const tabId = uid('dbtab')
      const newTab: OpenDbTab = {
        kind: 'db',
        tabId,
        connectionId: config.id,
        title: config.name || `${config.engine} - ${config.host}`,
        engine: config.engine,
        host: config.host,
        port: config.port,
        status: 'connecting',
        config
      }

      setTabs((prev) => [...prev, newTab])
      setActiveTabId(tabId)

      setWorkspace((prev) => {
        const exists = prev.dbConnections.some((d) => d.id === config.id)
        if (!exists) return prev
        const next: WorkspaceData = {
          ...prev,
          dbConnections: prev.dbConnections.map((d) =>
            d.id === config.id ? { ...d, lastConnectedAt: Date.now() } : d
          )
        }
        window.jshell.store.save(next).catch(() => {})
        return next
      })

      void connectDbInTab(tabId, config)
    },
    [connectDbInTab]
  )

  const handleCloseTab = useCallback((tabId: string) => {
    setTabs((prev) => {
      const target = prev.find((t) => t.tabId === tabId)
      if (target?.kind === 'db') {
        void window.jshell.db.disconnect(tabId)
      } else {
        void window.jshell.ssh.disconnect(tabId)
      }
      const idx = prev.findIndex((t) => t.tabId === tabId)
      const next = prev.filter((t) => t.tabId !== tabId)
      setActiveTabId((cur) => {
        if (cur !== tabId) return cur
        if (next.length === 0) return null
        return next[Math.min(idx, next.length - 1)].tabId
      })
      return next
    })
  }, [])

  const handleSaveSession = (config: SessionConfig, connectNow: boolean) => {
    const exists = workspace.sessions.some((s) => s.id === config.id)
    const nextSessions = exists
      ? workspace.sessions.map((s) => (s.id === config.id ? config : s))
      : [...workspace.sessions, config]
    persistWorkspace({ ...workspace, sessions: nextSessions })
    setSessionModal({ open: false, editing: null, defaultGroupId: null })
    notify('success', exists ? `已更新主机「${config.name}」` : `已保存主机「${config.name}」`)
    if (connectNow) openSession(config)
  }

  const handleSaveDb = (config: DbConnectionConfig, connectNow: boolean) => {
    const exists = workspace.dbConnections.some((d) => d.id === config.id)
    const nextDbs = exists
      ? workspace.dbConnections.map((d) => (d.id === config.id ? config : d))
      : [...workspace.dbConnections, config]
    persistWorkspace({ ...workspace, dbConnections: nextDbs })
    setDbModal({ open: false, editing: null, defaultGroupId: null })
    setSidebarMode('db')
    notify('success', exists ? `已更新数据库连接「${config.name}」` : `已保存数据库连接「${config.name}」`)
    if (connectNow) openDbConnection(config)
  }

  const handleQuickConnect = (config: SessionConfig, saveToSidebar: boolean) => {
    if (saveToSidebar) {
      persistWorkspace({
        ...workspace,
        sessions: [...workspace.sessions, config]
      })
    }
    openSession(config)
  }

  const handleDuplicateSession = (session: SessionConfig) => {
    const now = Date.now()
    const copy: SessionConfig = {
      ...session,
      id: uid('sess'),
      name: `${session.name} (副本)`,
      createdAt: now,
      updatedAt: now
    }
    persistWorkspace({ ...workspace, sessions: [...workspace.sessions, copy] })
    notify('info', `已复制主机「${copy.name}」`)
  }

  const handleDeleteSession = (session: SessionConfig) => {
    if (!window.confirm(`确定删除主机「${session.name}」吗？`)) return
    persistWorkspace({
      ...workspace,
      sessions: workspace.sessions.filter((s) => s.id !== session.id)
    })
  }

  const handleDuplicateDb = (db: DbConnectionConfig) => {
    const now = Date.now()
    const copy: DbConnectionConfig = {
      ...db,
      id: uid('db'),
      name: `${db.name} (副本)`,
      createdAt: now,
      updatedAt: now
    }
    persistWorkspace({ ...workspace, dbConnections: [...workspace.dbConnections, copy] })
    notify('info', `已复制数据库连接「${copy.name}」`)
  }

  const handleDeleteDb = (db: DbConnectionConfig) => {
    if (!window.confirm(`确定删除数据库连接「${db.name}」吗？`)) return
    persistWorkspace({
      ...workspace,
      dbConnections: workspace.dbConnections.filter((d) => d.id !== db.id)
    })
  }

  const handleCreateGroup = (name: string) => {
    const nextGroup: SessionGroup = {
      id: uid('grp'),
      name,
      parentId: null,
      order: workspace.groups.length
    }
    persistWorkspace({ ...workspace, groups: [...workspace.groups, nextGroup] })
  }

  const handleRenameGroup = (group: SessionGroup, newName: string) => {
    persistWorkspace({
      ...workspace,
      groups: workspace.groups.map((g) => (g.id === group.id ? { ...g, name: newName } : g))
    })
  }

  const handleDeleteGroup = (group: SessionGroup) => {
    if (!window.confirm(`确定删除分组「${group.name}」吗？组内连接将移至未分组。`)) return
    persistWorkspace({
      ...workspace,
      groups: workspace.groups.filter((g) => g.id !== group.id),
      sessions: workspace.sessions.map((s) =>
        s.groupId === group.id ? { ...s, groupId: null } : s
      ),
      dbConnections: workspace.dbConnections.map((d) =>
        d.groupId === group.id ? { ...d, groupId: null } : d
      )
    })
  }

  const handleChangeViewMode = useCallback((tabId: string, viewMode: ViewMode) => {
    setTabs((prev) =>
      prev.map((t) => (t.tabId === tabId && t.kind === 'ssh' ? { ...t, viewMode } : t))
    )
  }, [])

  const handleUpdatePaths = useCallback(
    (tabId: string, patch: { remotePath?: string; localPath?: string }) => {
      setTabs((prev) => {
        const target = prev.find((t) => t.tabId === tabId)
        if (!target || target.kind !== 'ssh') return prev
        const sameRemote = patch.remotePath === undefined || target.remotePath === patch.remotePath
        const sameLocal = patch.localPath === undefined || target.localPath === patch.localPath
        if (sameRemote && sameLocal) return prev
        return prev.map((t) => (t.tabId === tabId && t.kind === 'ssh' ? { ...t, ...patch } : t))
      })
    },
    []
  )

  const recentSessions = useMemo(() => {
    return [...workspace.sessions].sort(
      (a, b) => (b.lastConnectedAt || b.updatedAt) - (a.lastConnectedAt || a.updatedAt)
    )
  }, [workspace.sessions])

  const recentDbs = useMemo(() => {
    return [...workspace.dbConnections].sort(
      (a, b) => (b.lastConnectedAt || b.updatedAt) - (a.lastConnectedAt || a.updatedAt)
    )
  }, [workspace.dbConnections])

  const activeTab = useMemo(
    () => tabs.find((t) => t.tabId === activeTabId) || null,
    [tabs, activeTabId]
  )

  const activeTransfersCount = useMemo(
    () => transfers.filter((t) => t.status === 'running' || t.status === 'paused').length,
    [transfers]
  )

  return (
    <div className="app-shell">
      <TitleBar
        tabs={tabs}
        activeTabId={activeTabId}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onSelectTab={setActiveTabId}
        onCloseTab={handleCloseTab}
        onNewSession={() =>
          sidebarMode === 'db'
            ? setDbModal({ open: true, editing: null, defaultGroupId: null })
            : setSessionModal({ open: true, editing: null, defaultGroupId: null })
        }
        onGoHome={() => setActiveTabId(null)}
      />

      <div className="app-body">
        {sidebarOpen && (
          <Sidebar
            mode={sidebarMode}
            onChangeMode={setSidebarMode}
            groups={workspace.groups}
            sessions={workspace.sessions}
            dbConnections={workspace.dbConnections}
            activeSessionConfigId={activeTab?.kind === 'ssh' ? activeTab.sessionId : undefined}
            activeDbConnectionId={activeTab?.kind === 'db' ? activeTab.connectionId : undefined}
            onConnect={openSession}
            onCreateSession={(groupId) =>
              setSessionModal({
                open: true,
                editing: null,
                defaultGroupId: groupId ?? null
              })
            }
            onEditSession={(session) =>
              setSessionModal({
                open: true,
                editing: session,
                defaultGroupId: session.groupId
              })
            }
            onDuplicateSession={handleDuplicateSession}
            onDeleteSession={handleDeleteSession}
            onConnectDb={openDbConnection}
            onCreateDb={(groupId) =>
              setDbModal({
                open: true,
                editing: null,
                defaultGroupId: groupId ?? null
              })
            }
            onEditDb={(db) =>
              setDbModal({
                open: true,
                editing: db,
                defaultGroupId: db.groupId
              })
            }
            onDuplicateDb={handleDuplicateDb}
            onDeleteDb={handleDeleteDb}
            onCreateGroup={handleCreateGroup}
            onRenameGroup={handleRenameGroup}
            onDeleteGroup={handleDeleteGroup}
            onExport={async () => {
              const res = await window.jshell.store.exportJson()
              if (!res.canceled) notify('success', '已导出配置（已自动脱敏密码与私钥）')
            }}
            onImport={async () => {
              const res = await window.jshell.store.importJson()
              if (res.canceled) return
              if (res.error) notify('error', `导入失败: ${res.error}`)
              else if (res.data) {
                setWorkspace({ ...res.data, dbConnections: res.data.dbConnections || [] })
                notify('success', '已导入配置')
              }
            }}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenUpdater={() => setUpdateModalOpen(true)}
            hasUpdate={Boolean(availableUpdate?.hasUpdate)}
            appVersion={appVersion}
          />
        )}

        <main className="workspace-main">
          <div className="session-stage">
            {!activeTab && (
              <WelcomeView
                recentSessions={recentSessions}
                recentDbs={recentDbs}
                onQuickConnect={handleQuickConnect}
                onConnectSession={openSession}
                onConnectDb={openDbConnection}
                onNewSessionModal={() =>
                  setSessionModal({ open: true, editing: null, defaultGroupId: null })
                }
                onNewDbModal={() =>
                  setDbModal({ open: true, editing: null, defaultGroupId: null })
                }
              />
            )}

            {tabs.map((tab) =>
              tab.kind === 'ssh' ? (
                <SessionWorkspace
                  key={tab.tabId}
                  tab={tab}
                  active={tab.tabId === activeTabId}
                  settings={workspace.settings}
                  activeTransfersCount={activeTransfersCount}
                  transferDrawerOpen={transferDrawerOpen}
                  onToggleTransferDrawer={() => setTransferDrawerOpen((v) => !v)}
                  onChangeViewMode={handleChangeViewMode}
                  onUpdatePaths={handleUpdatePaths}
                  onReconnect={(t, dims) => void connectConfigInTab(t.tabId, t.config, dims)}
                  onOpenEditor={(tabId, remotePath) => setEditorState({ tabId, remotePath })}
                  onOpenChmod={(tabId, entry) => setChmodState({ tabId, entry })}
                  onNotify={notify}
                  refreshSignal={refreshSignal}
                />
              ) : (
                <DbWorkspace
                  key={tab.tabId}
                  tab={tab}
                  active={tab.tabId === activeTabId}
                  onReconnect={(t) => void connectDbInTab(t.tabId, t.config)}
                  onNotify={notify}
                />
              )
            )}
          </div>

          {transferDrawerOpen && activeTab?.kind === 'ssh' && (
            <TransferDrawer
              items={transfers}
              onPause={(id) => void window.jshell.transfer.pause(id)}
              onResume={(id) => void window.jshell.transfer.resume(id)}
              onCancel={(id) => void window.jshell.transfer.cancel(id)}
              onClearFinished={async () => {
                await window.jshell.transfer.clearFinished()
                const list = await window.jshell.transfer.list()
                setTransfers(list)
              }}
              onClose={() => setTransferDrawerOpen(false)}
            />
          )}
        </main>
      </div>

      {sessionModal.open && (
        <SessionModal
          initial={sessionModal.editing}
          defaultGroupId={sessionModal.defaultGroupId}
          groups={workspace.groups}
          onClose={() =>
            setSessionModal({ open: false, editing: null, defaultGroupId: null })
          }
          onSave={handleSaveSession}
        />
      )}

      {dbModal.open && (
        <DbConnectionModal
          initial={dbModal.editing}
          defaultGroupId={dbModal.defaultGroupId}
          groups={workspace.groups}
          sshSessions={workspace.sessions}
          onClose={() =>
            setDbModal({ open: false, editing: null, defaultGroupId: null })
          }
          onSave={handleSaveDb}
        />
      )}

      {editorState && (
        <RemoteEditorModal
          tabId={editorState.tabId}
          remotePath={editorState.remotePath}
          onClose={() => setEditorState(null)}
          onSaved={() => {
            notify('success', '远程文件已保存')
            setRefreshSignal((n) => n + 1)
          }}
        />
      )}

      {chmodState && (
        <ChmodModal
          entry={chmodState.entry}
          onClose={() => setChmodState(null)}
          onSubmit={async (mode) => {
            try {
              await window.jshell.sftp.chmod(chmodState.tabId, chmodState.entry.path, mode)
              notify('success', `已更新权限为 0${mode.toString(8).padStart(3, '0')}`)
              setRefreshSignal((n) => n + 1)
            } catch (err) {
              notify('error', `修改权限失败: ${err instanceof Error ? err.message : String(err)}`)
            }
          }}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          settings={workspace.settings}
          onClose={() => setSettingsOpen(false)}
          onSave={(nextSettings) => {
            persistWorkspace({ ...workspace, settings: nextSettings })
            notify('success', '设置已保存')
          }}
        />
      )}

      {updateModalOpen && (
        <UpdateModal
          initialInfo={availableUpdate}
          onClose={() => setUpdateModalOpen(false)}
          onNotify={notify}
        />
      )}

      {toasts.length > 0 && (
        <div className="toast-stack">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.kind}`}>
              {t.message}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
