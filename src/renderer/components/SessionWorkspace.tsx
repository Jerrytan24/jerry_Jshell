import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  Columns2,
  Eraser,
  RefreshCw,
  Search,
  SplitSquareVertical,
  Terminal as TerminalIcon
} from 'lucide-react'
import type {
  FileEntry,
  OpenTab,
  TerminalSettings,
  ViewMode
} from '@shared/types'
import { TerminalView, type TerminalViewHandle } from './TerminalView'
import { FilePane } from './FilePane'
import {
  joinLocalPath,
  joinPosixPath,
  parentLocalPath,
  parentPosixPath
} from '../utils/format'

interface SessionWorkspaceProps {
  tab: OpenTab
  active: boolean
  settings: TerminalSettings
  activeTransfersCount: number
  transferDrawerOpen: boolean
  onToggleTransferDrawer: () => void
  onChangeViewMode: (tabId: string, mode: ViewMode) => void
  onUpdatePaths: (tabId: string, patch: { remotePath?: string; localPath?: string }) => void
  onReconnect: (tab: OpenTab, dims: { cols: number; rows: number }) => void
  onOpenEditor: (tabId: string, remotePath: string) => void
  onOpenChmod: (tabId: string, entry: FileEntry) => void
  onNotify: (kind: 'success' | 'error' | 'info', message: string) => void
  refreshSignal: number
}

export const SessionWorkspace: React.FC<SessionWorkspaceProps> = ({
  tab,
  active,
  settings,
  activeTransfersCount,
  transferDrawerOpen,
  onToggleTransferDrawer,
  onChangeViewMode,
  onUpdatePaths,
  onReconnect,
  onOpenEditor,
  onOpenChmod,
  onNotify,
  refreshSignal
}) => {
  const termRef = useRef<TerminalViewHandle | null>(null)
  const [splitHeight, setSplitHeight] = useState(290)
  const [rttMs, setRttMs] = useState<number | null>(null)
  const draggingRef = useRef(false)

  // Remote SFTP state
  const [remoteEntries, setRemoteEntries] = useState<FileEntry[]>([])
  const [remoteLoading, setRemoteLoading] = useState(false)
  const [remoteError, setRemoteError] = useState<string | null>(null)

  // Local FS state
  const [localRoots, setLocalRoots] = useState<string[]>([])
  const [localEntries, setLocalEntries] = useState<FileEntry[]>([])
  const [localLoading, setLocalLoading] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

  const connected = tab.status === 'connected'
  const lastRemoteLoadedRef = useRef<{ path: string; signal: number } | null>(null)
  const homeResolvedRef = useRef(false)

  const loadRemote = useCallback(
    async (targetPath: string, force = false) => {
      if (!connected) return
      if (
        !force &&
        lastRemoteLoadedRef.current?.path === targetPath &&
        lastRemoteLoadedRef.current?.signal === refreshSignal
      ) {
        return
      }
      lastRemoteLoadedRef.current = { path: targetPath, signal: refreshSignal }
      setRemoteLoading(true)
      setRemoteError(null)
      try {
        const list = await window.jshell.sftp.list(tab.tabId, targetPath)
        setRemoteEntries(list)
        if (targetPath !== tab.remotePath) {
          onUpdatePaths(tab.tabId, { remotePath: targetPath })
        }
      } catch (err) {
        setRemoteError(err instanceof Error ? err.message : String(err))
      } finally {
        setRemoteLoading(false)
      }
    },
    [connected, tab.tabId, tab.remotePath, refreshSignal, onUpdatePaths]
  )

  const loadLocal = useCallback(
    async (targetPath: string) => {
      setLocalLoading(true)
      setLocalError(null)
      try {
        const list = await window.jshell.localFs.list(targetPath)
        setLocalEntries(list)
        if (targetPath !== tab.localPath) {
          onUpdatePaths(tab.tabId, { localPath: targetPath })
        }
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : String(err))
      } finally {
        setLocalLoading(false)
      }
    },
    [tab.tabId, tab.localPath, onUpdatePaths]
  )

  // Load local roots once
  useEffect(() => {
    window.jshell.localFs.listRoots().then(setLocalRoots).catch(() => {})
  }, [])

  // Lazily resolve SFTP homeDir & load remote directory only when SFTP pane is actually open
  useEffect(() => {
    if (!connected || (tab.viewMode !== 'split' && tab.viewMode !== 'sftp')) return
    let cancelled = false
    const run = async () => {
      let target = tab.remotePath || '/'
      if (!homeResolvedRef.current && !tab.config.startupPath?.trim() && target === '/') {
        homeResolvedRef.current = true
        try {
          const home = await window.jshell.sftp.getHomeDir(tab.tabId)
          if (!cancelled && home) {
            target = home
          }
        } catch {
          // fallback to /
        }
      }
      if (!cancelled) {
        void loadRemote(target)
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [connected, tab.viewMode, tab.remotePath, tab.tabId, tab.config.startupPath, refreshSignal, loadRemote])

  // Load local dir in dual SFTP mode
  useEffect(() => {
    if (tab.viewMode === 'sftp' && tab.localPath) {
      void loadLocal(tab.localPath)
    }
  }, [tab.viewMode, tab.localPath, refreshSignal, loadLocal])

  // Fit terminal whenever active tab, mode, or split height changes
  useEffect(() => {
    if (active && tab.viewMode !== 'sftp') {
      const id = requestAnimationFrame(() => termRef.current?.fit())
      return () => cancelAnimationFrame(id)
    }
  }, [active, tab.viewMode, splitHeight])

  // Split divider drag handlers
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current) return
      const next = Math.max(170, Math.min(window.innerHeight - 240, window.innerHeight - e.clientY - (transferDrawerOpen ? 210 : 0)))
      setSplitHeight(next)
    }
    const onUp = () => {
      if (draggingRef.current) {
        draggingRef.current = false
        requestAnimationFrame(() => termRef.current?.fit())
      }
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [transferDrawerOpen])

  const handleUploadFiles = async (localPaths: string[]) => {
    for (const lp of localPaths) {
      const parts = lp.split(/[\\/]/)
      const fileName = parts[parts.length - 1]
      if (!fileName) continue
      const destRemote = joinPosixPath(tab.remotePath || '/', fileName)
      try {
        await window.jshell.transfer.start({
          tabId: tab.tabId,
          direction: 'upload',
          localPath: lp,
          remotePath: destRemote,
          isDirectory: false
        })
      } catch (err) {
        onNotify('error', `上传失败: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    if (!transferDrawerOpen) onToggleTransferDrawer()
  }

  const handleRemoteTransfer = async (entry: FileEntry) => {
    let targetDir = tab.localPath
    if (tab.viewMode !== 'sftp') {
      const picked = await window.jshell.store.pickLocalFolder()
      if (!picked) return
      targetDir = picked
      onUpdatePaths(tab.tabId, { localPath: picked })
    }
    const destLocal = joinLocalPath(targetDir, entry.name)
    try {
      await window.jshell.transfer.start({
        tabId: tab.tabId,
        direction: 'download',
        localPath: destLocal,
        remotePath: entry.path,
        isDirectory: entry.type === 'd'
      })
      if (!transferDrawerOpen) onToggleTransferDrawer()
    } catch (err) {
      onNotify('error', `下载失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleLocalTransfer = async (entry: FileEntry) => {
    if (!connected) {
      onNotify('error', 'SSH 尚未连接，无法上传')
      return
    }
    const destRemote = joinPosixPath(tab.remotePath || '/', entry.name)
    try {
      await window.jshell.transfer.start({
        tabId: tab.tabId,
        direction: 'upload',
        localPath: entry.path,
        remotePath: destRemote,
        isDirectory: entry.type === 'd'
      })
      if (!transferDrawerOpen) onToggleTransferDrawer()
    } catch (err) {
      onNotify('error', `上传失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const remotePane = (
    <FilePane
      mode="remote"
      currentPath={tab.remotePath || '/'}
      entries={remoteEntries}
      loading={remoteLoading}
      error={remoteError}
      showHidden={settings.showHiddenFiles}
      disabled={!connected}
      onNavigate={(p) => void loadRemote(p)}
      onGoUp={() => void loadRemote(parentPosixPath(tab.remotePath || '/'))}
      onGoHome={async () => {
        try {
          const home = await window.jshell.sftp.getHomeDir(tab.tabId)
          void loadRemote(home)
        } catch (err) {
          onNotify('error', err instanceof Error ? err.message : String(err))
        }
      }}
      onRefresh={() => void loadRemote(tab.remotePath || '/', true)}
      onCreateFolder={async (name) => {
        try {
          await window.jshell.sftp.mkdir(tab.tabId, joinPosixPath(tab.remotePath || '/', name))
          void loadRemote(tab.remotePath || '/', true)
        } catch (err) {
          onNotify('error', `创建文件夹失败: ${err instanceof Error ? err.message : String(err)}`)
        }
      }}
      onCreateFile={async (name) => {
        try {
          await window.jshell.sftp.touch(tab.tabId, joinPosixPath(tab.remotePath || '/', name))
          void loadRemote(tab.remotePath || '/', true)
        } catch (err) {
          onNotify('error', `创建文件失败: ${err instanceof Error ? err.message : String(err)}`)
        }
      }}
      onRename={async (entry, newName) => {
        try {
          const nextPath = joinPosixPath(parentPosixPath(entry.path), newName)
          await window.jshell.sftp.rename(tab.tabId, entry.path, nextPath)
          void loadRemote(tab.remotePath || '/', true)
        } catch (err) {
          onNotify('error', `重命名失败: ${err instanceof Error ? err.message : String(err)}`)
        }
      }}
      onDelete={async (entry) => {
        const ok = window.confirm(`确认删除远程${entry.type === 'd' ? '文件夹' : '文件'}「${entry.name}」吗？此操作不可撤销。`)
        if (!ok) return
        try {
          await window.jshell.sftp.remove(tab.tabId, entry.path, entry.type === 'd')
          void loadRemote(tab.remotePath || '/', true)
        } catch (err) {
          onNotify('error', `删除失败: ${err instanceof Error ? err.message : String(err)}`)
        }
      }}
      onTransfer={(entry) => void handleRemoteTransfer(entry)}
      onEditRemote={(entry) => onOpenEditor(tab.tabId, entry.path)}
      onChmodRemote={(entry) => onOpenChmod(tab.tabId, entry)}
      onUploadFromDialog={async () => {
        const files = await window.jshell.store.pickLocalFiles(true)
        if (files.length > 0) void handleUploadFiles(files)
      }}
      onDropLocalFiles={(paths) => void handleUploadFiles(paths)}
    />
  )

  return (
    <div className={`tab-pane ${active ? '' : 'hidden'}`}>
      <div className="session-toolbar">
        <div className="toolbar-left">
          <span className={`status-dot ${tab.status}`} />
          <span className="toolbar-host">
            {tab.username}@{tab.host}:{tab.port}
          </span>
          {tab.config.jumpHosts && tab.config.jumpHosts.length > 0 && (
            <span className="toolbar-badge">跳板机 ×{tab.config.jumpHosts.length}</span>
          )}
          {tab.config.proxy && tab.config.proxy.type !== 'none' && (
            <span className="toolbar-badge">{tab.config.proxy.type.toUpperCase()} 代理</span>
          )}
          {connected && rttMs !== null && (
            <span
              className="toolbar-badge file-mono"
              style={{
                color: rttMs <= 30 ? 'var(--success)' : rttMs <= 80 ? 'var(--warning)' : '#f87171',
                borderColor:
                  rttMs <= 30
                    ? 'rgba(34, 197, 94, 0.3)'
                    : rttMs <= 80
                      ? 'rgba(245, 158, 11, 0.3)'
                      : 'rgba(239, 68, 68, 0.35)'
              }}
              title="实测按键回显往返延迟 (RTT)"
            >
              {rttMs} ms
            </span>
          )}
        </div>

        <div className="mode-switch">
          <button
            className={`mode-btn ${tab.viewMode === 'terminal' ? 'active' : ''}`}
            tabIndex={-1}
            onClick={() => onChangeViewMode(tab.tabId, 'terminal')}
            title="纯 SSH 终端视图 (Xshell)"
          >
            <TerminalIcon size={13} />
            终端
          </button>
          <button
            className={`mode-btn ${tab.viewMode === 'split' ? 'active' : ''}`}
            tabIndex={-1}
            onClick={() => onChangeViewMode(tab.tabId, 'split')}
            title="终端 + SFTP 分屏联动"
          >
            <SplitSquareVertical size={13} />
            分屏联动
          </button>
          <button
            className={`mode-btn ${tab.viewMode === 'sftp' ? 'active' : ''}`}
            tabIndex={-1}
            onClick={() => onChangeViewMode(tab.tabId, 'sftp')}
            title="本地 + 远程双栏文件传输 (Xftp)"
          >
            <Columns2 size={13} />
            双栏 SFTP
          </button>
        </div>

        <div className="toolbar-right">
          {tab.viewMode !== 'sftp' && (
            <>
              <button
                className="icon-btn"
                tabIndex={-1}
                onClick={() => termRef.current?.openSearch()}
                title="终端搜索 (Ctrl+Shift+F)"
              >
                <Search size={14} />
              </button>
              <button
                className="icon-btn"
                tabIndex={-1}
                onClick={() => termRef.current?.clear()}
                title="清屏"
              >
                <Eraser size={14} />
              </button>
            </>
          )}
          <button
            className="icon-btn"
            tabIndex={-1}
            onClick={() => onReconnect(tab, termRef.current?.getDimensions() || { cols: 100, rows: 30 })}
            title="重新连接"
          >
            <RefreshCw size={14} />
          </button>
          <button
            className={`transfer-badge-btn ${transferDrawerOpen ? 'active' : ''}`}
            tabIndex={-1}
            onClick={onToggleTransferDrawer}
            title="打开/收起传输队列"
          >
            <ArrowLeftRight size={13} />
            <span>传输</span>
            {activeTransfersCount > 0 && (
              <span className="badge-count">{activeTransfersCount}</span>
            )}
          </button>
        </div>
      </div>

      <div className="split-container">
        {/* Keep TerminalView mounted across all view modes so xterm history is never lost */}
        <div className={`terminal-slot ${tab.viewMode === 'sftp' ? 'hidden-slot' : ''}`}>
          <TerminalView
            ref={termRef}
            tabId={tab.tabId}
            visible={active && tab.viewMode !== 'sftp'}
            status={tab.status}
            error={tab.error}
            settings={settings}
            onRttSample={setRttMs}
            onReconnect={() =>
              onReconnect(tab, termRef.current?.getDimensions() || { cols: 100, rows: 30 })
            }
          />
        </div>

        {tab.viewMode === 'split' && (
          <>
            <div
              className="split-divider-h"
              onMouseDown={() => {
                draggingRef.current = true
              }}
              title="上下拖动调整 SFTP 面板高度"
            />
            <div className="sftp-drawer-slot" style={{ height: splitHeight }}>
              {remotePane}
            </div>
          </>
        )}

        {tab.viewMode === 'sftp' && (
          <div className="dual-sftp-grid">
            <FilePane
              mode="local"
              currentPath={tab.localPath}
              entries={localEntries}
              loading={localLoading}
              error={localError}
              showHidden={settings.showHiddenFiles}
              roots={localRoots}
              onNavigate={(p) => void loadLocal(p)}
              onGoUp={() => void loadLocal(parentLocalPath(tab.localPath))}
              onGoHome={async () => {
                const home = await window.jshell.localFs.getHomeDir()
                void loadLocal(home)
              }}
              onRefresh={() => void loadLocal(tab.localPath)}
              onCreateFolder={async (name) => {
                try {
                  await window.jshell.localFs.mkdir(joinLocalPath(tab.localPath, name))
                  void loadLocal(tab.localPath)
                } catch (err) {
                  onNotify('error', `创建本地文件夹失败: ${err instanceof Error ? err.message : String(err)}`)
                }
              }}
              onRename={async (entry, newName) => {
                try {
                  const next = joinLocalPath(parentLocalPath(entry.path), newName)
                  await window.jshell.localFs.rename(entry.path, next)
                  void loadLocal(tab.localPath)
                } catch (err) {
                  onNotify('error', `重命名失败: ${err instanceof Error ? err.message : String(err)}`)
                }
              }}
              onDelete={async (entry) => {
                const ok = window.confirm(`确认删除本地「${entry.name}」吗？`)
                if (!ok) return
                try {
                  await window.jshell.localFs.remove(entry.path)
                  void loadLocal(tab.localPath)
                } catch (err) {
                  onNotify('error', `删除失败: ${err instanceof Error ? err.message : String(err)}`)
                }
              }}
              onTransfer={(entry) => void handleLocalTransfer(entry)}
              onOpenExplorer={(p) => void window.jshell.localFs.openInExplorer(p)}
            />
            <div className="dual-divider" />
            {remotePane}
          </div>
        )}
      </div>
    </div>
  )
}
