import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Activity,
  ArrowLeftRight,
  Columns2,
  Eraser,
  FileText,
  Network,
  Radio,
  RefreshCw,
  Search,
  SplitSquareVertical,
  Terminal as TerminalIcon,
  X
} from 'lucide-react'
import type {
  FileEntry,
  ModemTransferProgress,
  OpenTab,
  ProtocolTraceEntry,
  SshTunnelRuntimeStatus,
  TerminalSettings,
  ViewMode
} from '@shared/types'
import { getProtocolMeta } from '../utils/device-profiles'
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

  // Advanced Xshell session controls: Logging, Tracing, Tunnels, X/Y/ZMODEM
  const [loggingActive, setLoggingActive] = useState(Boolean(tab.loggingActive))
  const [traceOpen, setTraceOpen] = useState(false)
  const [traces, setTraces] = useState<ProtocolTraceEntry[]>([])
  const [tunnelsOpen, setTunnelsOpen] = useState(false)
  const [tunnels, setTunnels] = useState<SshTunnelRuntimeStatus[]>([])
  const [modemMenuOpen, setModemMenuOpen] = useState(false)
  const [modemProgress, setModemProgress] = useState<ModemTransferProgress | null>(null)
  const [zmodemPrompt, setZmodemPrompt] = useState<'send' | 'receive' | null>(null)

  const proto = tab.protocol || tab.config.protocol || 'ssh'
  const protoMeta = getProtocolMeta(proto)
  const isSsh = proto === 'ssh'
  const isRdp = proto === 'rdp'
  const connected = tab.status === 'connected'

  useEffect(() => {
    setLoggingActive(Boolean(tab.loggingActive))
  }, [tab.loggingActive])

  useEffect(() => {
    if (!connected) return
    window.jshell.ssh.getTrace(tab.tabId).then(setTraces).catch(() => {})
    if (isSsh) {
      window.jshell.ssh.getTunnels(tab.tabId).then(setTunnels).catch(() => {})
    }
  }, [connected, tab.tabId, isSsh])

  useEffect(() => {
    const offTrace = window.jshell.ssh.onTrace(({ tabId, entry }) => {
      if (tabId !== tab.tabId) return
      setTraces((prev) => [...prev.slice(-299), entry])
    })
    const offModem = window.jshell.ssh.onModemProgress((prog) => {
      if (prog.tabId !== tab.tabId) return
      setModemProgress(prog)
      if (prog.status === 'completed') {
        onNotify('success', `${prog.protocol.toUpperCase()} ${prog.direction === 'send' ? '发送' : '接收'}完成: ${prog.fileName}`)
        setTimeout(() => setModemProgress((cur) => (cur?.status === 'completed' ? null : cur)), 2500)
      } else if (prog.status === 'error') {
        onNotify('error', `${prog.protocol.toUpperCase()} 传输失败: ${prog.error || '未知错误'}`)
      }
    })
    const offZmodem = window.jshell.ssh.onZmodemDetect(({ tabId, direction }) => {
      if (tabId !== tab.tabId) return
      setZmodemPrompt(direction)
    })
    return () => {
      offTrace()
      offModem()
      offZmodem()
    }
  }, [tab.tabId, onNotify])

  const handleToggleLog = async () => {
    const res = await window.jshell.ssh.toggleLogging(tab.tabId)
    setLoggingActive(res.active)
    if (res.error) {
      onNotify('error', res.error)
    } else if (res.active) {
      onNotify('success', `已开启会话日志记录: ${res.filePath || ''}`)
    } else {
      onNotify('info', '已停止会话日志记录')
    }
  }

  const handleModemSend = async (protocol: 'xmodem' | 'ymodem' | 'zmodem') => {
    setModemMenuOpen(false)
    setZmodemPrompt(null)
    const files = await window.jshell.store.pickLocalFiles(false)
    if (!files.length) return
    await window.jshell.ssh.sendModem(
      tab.tabId,
      protocol,
      files[0],
      tab.config.modem?.xmodemBlockSize || 1024
    )
  }

  const handleModemReceive = async (protocol: 'xmodem' | 'ymodem' | 'zmodem') => {
    setModemMenuOpen(false)
    setZmodemPrompt(null)
    const dir =
      tab.config.modem?.defaultDownloadDir?.trim() || (await window.jshell.store.pickLocalFolder())
    if (!dir) return
    const target = protocol === 'xmodem' ? `${dir}\\xmodem_${Date.now()}.bin` : dir
    await window.jshell.ssh.receiveModem(tab.tabId, protocol, target)
  }

  // Remote SFTP state
  const [remoteEntries, setRemoteEntries] = useState<FileEntry[]>([])
  const [remoteLoading, setRemoteLoading] = useState(false)
  const [remoteError, setRemoteError] = useState<string | null>(null)

  // Local FS state
  const [localRoots, setLocalRoots] = useState<string[]>([])
  const [localEntries, setLocalEntries] = useState<FileEntry[]>([])
  const [localLoading, setLocalLoading] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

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
          <span
            className="proto-badge"
            style={{ color: protoMeta.color, background: protoMeta.bg }}
          >
            {protoMeta.short}
          </span>
          <span className="toolbar-host">
            {proto === 'serial'
              ? `${tab.config.serial?.portPath || tab.host} (${tab.config.serial?.baudRate || 9600})`
              : `${tab.username ? `${tab.username}@` : ''}${tab.host}:${tab.port}`}
          </span>
          {tab.config.jumpHosts && tab.config.jumpHosts.length > 0 && (
            <span className="toolbar-badge">跳板机 ×{tab.config.jumpHosts.length}</span>
          )}
          {tab.config.proxy && tab.config.proxy.type !== 'none' && (
            <span className="toolbar-badge">{tab.config.proxy.type.toUpperCase()}</span>
          )}
          {connected && tab.connectLatencyMs !== undefined && (
            <span
              className="toolbar-badge file-mono"
              style={{
                color: tab.connectLatencyMs <= 100 ? 'var(--success)' : 'var(--warning)',
                borderColor:
                  tab.connectLatencyMs <= 100
                    ? 'rgba(34, 197, 94, 0.3)'
                    : 'rgba(245, 158, 11, 0.3)'
              }}
              title="建立连接总耗时"
            >
              建连 {Math.round(tab.connectLatencyMs)}ms
            </span>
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
              RTT {rttMs}ms
            </span>
          )}
        </div>

        {isSsh && (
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
        )}

        <div className="toolbar-right" style={{ position: 'relative' }}>
          {!isRdp && connected && (
            <>
              <button
                className={`icon-btn ${loggingActive ? 'recording' : ''}`}
                tabIndex={-1}
                onClick={() => void handleToggleLog()}
                title={loggingActive ? '正在录制会话日志（点击停止）' : '开始记录会话日志'}
              >
                <FileText size={14} />
              </button>

              {isSsh && tunnels.length > 0 && (
                <button
                  className={`icon-btn ${tunnelsOpen ? 'active' : ''}`}
                  tabIndex={-1}
                  onClick={async () => {
                    const latest = await window.jshell.ssh.getTunnels(tab.tabId)
                    setTunnels(latest)
                    setTunnelsOpen((v) => !v)
                  }}
                  title={`SSH 端口转发隧道 (${tunnels.filter((t) => t.active).length}/${tunnels.length} 活跃)`}
                >
                  <Network size={14} />
                </button>
              )}

              <button
                className={`icon-btn ${modemMenuOpen ? 'active' : ''}`}
                tabIndex={-1}
                onClick={() => setModemMenuOpen((v) => !v)}
                title="XMODEM / YMODEM / ZMODEM 文件传输"
              >
                <Radio size={14} />
              </button>
            </>
          )}

          <button
            className={`icon-btn ${traceOpen ? 'active' : ''}`}
            tabIndex={-1}
            onClick={() => setTraceOpen((v) => !v)}
            title="协议诊断跟踪日志"
          >
            <Activity size={14} />
          </button>

          {!isRdp && tab.viewMode !== 'sftp' && (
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
          {isSsh && (
            <button
              className={`transfer-badge-btn ${transferDrawerOpen ? 'active' : ''}`}
              tabIndex={-1}
              onClick={onToggleTransferDrawer}
              title="打开/收起 SFTP 传输队列"
            >
              <ArrowLeftRight size={13} />
              <span>传输</span>
              {activeTransfersCount > 0 && (
                <span className="badge-count">{activeTransfersCount}</span>
              )}
            </button>
          )}

          {modemMenuOpen && (
            <div className="floating-menu" onMouseLeave={() => setModemMenuOpen(false)}>
              <div className="floating-menu-title">X / Y / ZMODEM 传输</div>
              <button type="button" onClick={() => void handleModemSend('zmodem')}>ZMODEM 发送文件 (rz)</button>
              <button type="button" onClick={() => void handleModemReceive('zmodem')}>ZMODEM 接收文件 (sz)</button>
              <button type="button" onClick={() => void handleModemSend('ymodem')}>YMODEM 发送固件/文件</button>
              <button type="button" onClick={() => void handleModemReceive('ymodem')}>YMODEM 接收文件</button>
              <button type="button" onClick={() => void handleModemSend('xmodem')}>XMODEM 发送文件</button>
              <button type="button" onClick={() => void handleModemReceive('xmodem')}>XMODEM 接收文件</button>
            </div>
          )}

          {tunnelsOpen && (
            <div className="floating-menu wide" onMouseLeave={() => setTunnelsOpen(false)}>
              <div className="floating-menu-title">SSH 活跃端口隧道</div>
              {tunnels.map((t) => (
                <div key={t.ruleId} className="tunnel-status-row">
                  <span className={`status-dot ${t.active ? 'connected' : 'error'}`} />
                  <span className="file-mono" style={{ fontSize: 11.5 }}>
                    {t.type === 'local'
                      ? `-L ${t.bindHost}:${t.bindPort} → ${t.destHost}:${t.destPort}`
                      : t.type === 'remote'
                        ? `-R ${t.bindHost}:${t.bindPort} → ${t.destHost}:${t.destPort}`
                        : `-D socks5://${t.bindHost}:${t.bindPort}`}
                  </span>
                  <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text-muted)' }}>
                    {t.error ? t.error : `${t.connections} 连接`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {zmodemPrompt && (
        <div className="modem-banner">
          <span>
            检测到远端 <strong>ZMODEM ({zmodemPrompt === 'send' ? 'rz 等待上传' : 'sz 发送文件'})</strong> 请求
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="btn btn-primary"
              style={{ height: 24, fontSize: 12 }}
              onClick={() =>
                zmodemPrompt === 'send' ? void handleModemSend('zmodem') : void handleModemReceive('zmodem')
              }
            >
              {zmodemPrompt === 'send' ? '选择文件发送' : '选择目录接收'}
            </button>
            <button className="btn" style={{ height: 24, fontSize: 12 }} onClick={() => setZmodemPrompt(null)}>
              忽略
            </button>
          </div>
        </div>
      )}

      {modemProgress && (
        <div className="modem-banner">
          <span>
            <strong>{modemProgress.protocol.toUpperCase()}</strong>{' '}
            {modemProgress.direction === 'send' ? '发送' : '接收'}: {modemProgress.fileName} (
            {modemProgress.transferred}
            {modemProgress.total > 0 ? ` / ${modemProgress.total} B` : ' B'})
          </span>
          {modemProgress.status === 'running' && (
            <button
              className="btn"
              style={{ height: 24, fontSize: 12 }}
              onClick={() => void window.jshell.ssh.cancelModem(tab.tabId)}
            >
              取消
            </button>
          )}
        </div>
      )}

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
            sessionConfig={tab.config}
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

      {traceOpen && (
        <div className="trace-drawer">
          <div className="trace-drawer-header">
            <span>协议诊断跟踪 ({traces.length} 条)</span>
            <button className="icon-btn" style={{ width: 22, height: 22 }} onClick={() => setTraceOpen(false)}>
              <X size={13} />
            </button>
          </div>
          <div className="trace-drawer-body file-mono">
            {traces.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', padding: 10 }}>暂无跟踪记录</div>
            ) : (
              traces.map((tr, i) => (
                <div key={`${tr.ts}-${i}`} className="trace-line">
                  <span className="trace-time">+{tr.elapsedMs.toFixed(1)}ms</span>
                  <span className={`trace-cat cat-${tr.category}`}>{tr.category.toUpperCase()}</span>
                  <span className="trace-msg">{tr.message}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
