import React, { useEffect, useState } from 'react'
import {
  CheckCircle2,
  FolderOpen,
  Loader2,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  X,
  XCircle
} from 'lucide-react'
import type {
  AppearanceProfileConfig,
  AuthType,
  HighlightRule,
  JumpHostConfig,
  KeepaliveConfig,
  LoginPromptConfig,
  LoginScriptRule,
  ModemTransferConfig,
  NetworkDeviceProfile,
  ProxyType,
  RdpConfig,
  SerialConfig,
  SerialPortInfo,
  SessionConfig,
  SessionGroup,
  SessionLoggingConfig,
  SessionProtocol,
  SshSecurityConfig,
  SshTunnelRule,
  SshTunnelType,
  TerminalProfileConfig,
  TestConnectionResult
} from '@shared/types'
import { uid } from '../utils/format'
import {
  DEVICE_PROFILE_PRESETS,
  getDeviceProfilePreset,
  getProtocolMeta,
  PROTOCOL_LIST,
  TERMINAL_THEMES
} from '../utils/device-profiles'

interface SessionModalProps {
  initial?: SessionConfig | null
  defaultGroupId?: string | null
  groups: SessionGroup[]
  onClose: () => void
  onSave: (config: SessionConfig, connectImmediately: boolean) => void
}

type TreeNodeId =
  | 'conn-general'
  | 'conn-auth'
  | 'conn-prompts'
  | 'conn-scripts'
  | 'ssh-security'
  | 'ssh-tunnel'
  | 'ssh-sftp'
  | 'proto-telnet'
  | 'proto-rlogin'
  | 'proto-serial'
  | 'proto-rdp'
  | 'conn-proxy'
  | 'conn-keepalive'
  | 'term-keyboard'
  | 'term-vt'
  | 'term-advanced'
  | 'appear-window'
  | 'appear-highlight'
  | 'adv-trace'
  | 'adv-bell'
  | 'adv-logging'
  | 'xfer-xymodem'
  | 'xfer-zmodem'

interface TreeItem {
  id: TreeNodeId
  label: string
  depth: 0 | 1 | 2
}

const TREE_ITEMS: TreeItem[] = [
  { id: 'conn-general', label: '连接', depth: 0 },
  { id: 'conn-auth', label: '用户身份验证', depth: 1 },
  { id: 'conn-prompts', label: '登录提示符', depth: 2 },
  { id: 'conn-scripts', label: '登录脚本', depth: 1 },
  { id: 'ssh-security', label: 'SSH · 安全性', depth: 1 },
  { id: 'ssh-tunnel', label: 'SSH · 隧道', depth: 2 },
  { id: 'ssh-sftp', label: 'SSH · SFTP', depth: 2 },
  { id: 'proto-telnet', label: 'TELNET', depth: 1 },
  { id: 'proto-rlogin', label: 'RLOGIN', depth: 1 },
  { id: 'proto-serial', label: '串口 (Console)', depth: 1 },
  { id: 'proto-rdp', label: 'RDP 远程桌面', depth: 1 },
  { id: 'conn-proxy', label: '代理与跳板机', depth: 1 },
  { id: 'conn-keepalive', label: '保持活动状态', depth: 1 },
  { id: 'term-keyboard', label: '终端 · 键盘', depth: 0 },
  { id: 'term-vt', label: 'VT 模式', depth: 1 },
  { id: 'term-advanced', label: '编码与高级', depth: 1 },
  { id: 'appear-window', label: '外观 · 窗口', depth: 0 },
  { id: 'appear-highlight', label: '突出显示', depth: 1 },
  { id: 'adv-trace', label: '高级 · 跟踪', depth: 0 },
  { id: 'adv-bell', label: '响铃', depth: 1 },
  { id: 'adv-logging', label: '日志记录', depth: 1 },
  { id: 'xfer-xymodem', label: '文件传输 · X/YMODEM', depth: 0 },
  { id: 'xfer-zmodem', label: 'ZMODEM', depth: 1 }
]

const COLOR_TAGS = ['', '#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#a855f7', '#06b6d4']
const BAUD_RATES = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600]

export const SessionModal: React.FC<SessionModalProps> = ({
  initial,
  defaultGroupId,
  groups,
  onClose,
  onSave
}) => {
  const [node, setNode] = useState<TreeNodeId>('conn-general')

  // Basic connection
  const [name, setName] = useState(initial?.name || '')
  const [groupId, setGroupId] = useState<string>(initial?.groupId ?? defaultGroupId ?? '')
  const [protocol, setProtocol] = useState<SessionProtocol>(initial?.protocol || 'ssh')
  const [deviceProfile, setDeviceProfile] = useState<NetworkDeviceProfile>(
    initial?.deviceProfile || 'auto'
  )
  const [host, setHost] = useState(initial?.host || '')
  const [port, setPort] = useState(String(initial?.port ?? getProtocolMeta(initial?.protocol).defaultPort))
  const [username, setUsername] = useState(initial?.username || 'root')

  // Auth & prompts
  const [authType, setAuthType] = useState<AuthType>(initial?.authType || 'password')
  const [password, setPassword] = useState(initial?.password || '')
  const [privateKeyPath, setPrivateKeyPath] = useState(initial?.privateKeyPath || '')
  const [privateKey, setPrivateKey] = useState(initial?.privateKey || '')
  const [passphrase, setPassphrase] = useState(initial?.passphrase || '')
  const [loginPrompts, setLoginPrompts] = useState<LoginPromptConfig>(
    initial?.loginPrompts || {
      enabled: false,
      usernamePrompt: '(?:login|username|user)\\s*:\\s*$',
      passwordPrompt: 'password\\s*:\\s*$',
      enablePrompt: '>\\s*$',
      enableCommand: 'enable',
      enablePassword: ''
    }
  )

  // Login scripts (Expect / Send)
  const [loginScripts, setLoginScripts] = useState<LoginScriptRule[]>(initial?.loginScripts || [])

  // SSH security & tunnels
  const [sshSecurity, setSshSecurity] = useState<SshSecurityConfig>(
    initial?.sshSecurity || { mode: 'modern', compression: false }
  )
  const [customKex, setCustomKex] = useState((initial?.sshSecurity?.kex || []).join(', '))
  const [customCipher, setCustomCipher] = useState((initial?.sshSecurity?.cipher || []).join(', '))
  const [customHmac, setCustomHmac] = useState((initial?.sshSecurity?.hmac || []).join(', '))
  const [customHostKey, setCustomHostKey] = useState(
    (initial?.sshSecurity?.serverHostKey || []).join(', ')
  )
  const [sshTunnels, setSshTunnels] = useState<SshTunnelRule[]>(initial?.sshTunnels || [])
  const [startupPath, setStartupPath] = useState(initial?.startupPath || '')

  // Serial
  const [serialPorts, setSerialPorts] = useState<SerialPortInfo[]>([])
  const [scanningPorts, setScanningPorts] = useState(false)
  const [serial, setSerial] = useState<SerialConfig>(
    initial?.serial || {
      portPath: 'COM1',
      baudRate: 9600,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      flowControl: 'none'
    }
  )

  // RDP
  const [rdp, setRdp] = useState<RdpConfig>(
    initial?.rdp || {
      domain: '',
      width: 1440,
      height: 900,
      fullScreen: false,
      multiMonitor: false,
      redirectDrives: false,
      redirectClipboard: true,
      audioMode: 'local',
      gatewayHost: '',
      colorDepth: 32,
      disableWallpaper: true
    }
  )

  // Proxy & Jump hosts
  const [proxyType, setProxyType] = useState<ProxyType>(initial?.proxy?.type || 'none')
  const [proxyHost, setProxyHost] = useState(initial?.proxy?.host || '')
  const [proxyPort, setProxyPort] = useState(String(initial?.proxy?.port || 1080))
  const [proxyUser, setProxyUser] = useState(initial?.proxy?.username || '')
  const [proxyPass, setProxyPass] = useState(initial?.proxy?.password || '')
  const [jumpHosts, setJumpHosts] = useState<JumpHostConfig[]>(initial?.jumpHosts || [])

  // Keepalive
  const [keepalive, setKeepalive] = useState<KeepaliveConfig>(
    initial?.keepalive || {
      enabled: true,
      intervalSec: Math.round((initial?.keepaliveInterval ?? 15000) / 1000),
      sendString: ''
    }
  )

  // Terminal / Keyboard / VT
  const [terminal, setTerminal] = useState<TerminalProfileConfig>(
    initial?.terminal || {
      backspaceMode: 'ascii-127',
      deleteMode: 'vt-tilde',
      functionKeyMode: 'xterm',
      altAsMeta: true,
      termType: 'xterm-256color',
      localEcho: 'auto',
      newlineMode: 'cr',
      autoWrap: true
    }
  )
  const [encode, setEncode] = useState(initial?.encode || 'utf-8')
  const [readyTimeout, setReadyTimeout] = useState(String((initial?.readyTimeout ?? 15000) / 1000))

  // Appearance & Highlighting
  const [appearance, setAppearance] = useState<AppearanceProfileConfig>(
    initial?.appearance || {
      colorScheme: 'jshell-dark',
      highlightPreset: 'none',
      customHighlights: []
    }
  )
  const [colorTag, setColorTag] = useState(initial?.colorTag || '')
  const [notes, setNotes] = useState(initial?.notes || '')

  // Advanced: Trace / Bell / Logging
  const [tracingEnabled, setTracingEnabled] = useState(initial?.tracingEnabled !== false)
  const [bellMode, setBellMode] = useState<'none' | 'visual' | 'audio'>(initial?.bellMode || 'visual')
  const [logging, setLogging] = useState<SessionLoggingConfig>(
    initial?.logging || {
      enabled: false,
      autoStart: true,
      directory: '',
      fileTemplate: '%Y%m%d_%H%M%S_%n.log',
      timestamp: true,
      stripAnsi: true
    }
  )

  // Modem (X/Y/ZMODEM)
  const [modem, setModem] = useState<ModemTransferConfig>(
    initial?.modem || {
      zmodemAutoDetect: true,
      defaultDownloadDir: '',
      xmodemBlockSize: 1024
    }
  )

  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null)

  const refreshSerialPorts = async () => {
    setScanningPorts(true)
    try {
      const list = await window.jshell.ssh.listSerialPorts()
      setSerialPorts(list)
      if (list.length > 0 && !list.some((p) => p.path === serial.portPath)) {
        setSerial((prev) => ({ ...prev, portPath: list[0].path }))
      }
    } finally {
      setScanningPorts(false)
    }
  }

  useEffect(() => {
    if (protocol === 'serial' || node === 'proto-serial') {
      void refreshSerialPorts()
    }
  }, [protocol, node])

  const handleProtocolChange = (next: SessionProtocol) => {
    const prevDefault = getProtocolMeta(protocol).defaultPort
    const nextMeta = getProtocolMeta(next)
    setProtocol(next)
    if (!port || Number(port) === prevDefault) {
      setPort(String(nextMeta.defaultPort))
    }
    if (next === 'serial') {
      setNode('proto-serial')
    } else if (next === 'rdp' && node === 'proto-serial') {
      setNode('proto-rdp')
    }
  }

  const applyDeviceProfile = (nextProfile: NetworkDeviceProfile) => {
    setDeviceProfile(nextProfile)
    const preset = getDeviceProfilePreset(nextProfile)
    setSshSecurity((prev) => ({
      ...prev,
      mode: preset.legacySsh ? 'network-legacy' : 'modern'
    }))
    setTerminal((prev) => ({
      ...prev,
      backspaceMode: preset.backspace,
      termType: preset.termType
    }))
    setAppearance((prev) => ({
      ...prev,
      highlightPreset: preset.highlightPreset
    }))
    if (preset.sampleScripts.length > 0 && loginScripts.length === 0) {
      setLoginScripts(preset.sampleScripts.map((s) => ({ ...s, id: uid('scr') })))
    }
  }

  const parseCsv = (s: string) =>
    s
      .split(/[\s,]+/)
      .map((x) => x.trim())
      .filter(Boolean)

  const buildConfig = (): SessionConfig => {
    const now = Date.now()
    const cleanHost = protocol === 'serial' ? serial.portPath : host.trim()
    const kaSec = Math.max(5, Number(keepalive.intervalSec) || 15)

    return {
      id: initial?.id || uid('sess'),
      name: name.trim() || (protocol === 'serial' ? `${serial.portPath} (${serial.baudRate})` : cleanHost),
      groupId: groupId || null,
      protocol,
      deviceProfile,
      host: cleanHost,
      port: protocol === 'serial' ? 0 : Number(port) || getProtocolMeta(protocol).defaultPort,
      username: username.trim(),
      authType,
      password: authType === 'password' || protocol !== 'ssh' ? password : '',
      privateKeyPath: authType === 'privateKey' ? privateKeyPath.trim() : '',
      privateKey: authType === 'privateKey' ? privateKey : '',
      passphrase: authType === 'privateKey' ? passphrase : '',
      loginPrompts,
      loginScripts: loginScripts.filter((s) => s.expect.trim()),
      sshSecurity: {
        ...sshSecurity,
        kex: sshSecurity.mode === 'custom' ? parseCsv(customKex) : undefined,
        cipher: sshSecurity.mode === 'custom' ? parseCsv(customCipher) : undefined,
        hmac: sshSecurity.mode === 'custom' ? parseCsv(customHmac) : undefined,
        serverHostKey: sshSecurity.mode === 'custom' ? parseCsv(customHostKey) : undefined
      },
      sshTunnels: sshTunnels.filter((t) => t.bindPort > 0),
      serial: protocol === 'serial' ? serial : initial?.serial,
      rdp: protocol === 'rdp' ? rdp : initial?.rdp,
      proxy:
        proxyType === 'none'
          ? { type: 'none' }
          : {
              type: proxyType,
              host: proxyHost.trim(),
              port: Number(proxyPort) || 1080,
              username: proxyUser.trim() || undefined,
              password: proxyPass || undefined
            },
      jumpHosts: jumpHosts.filter((h) => h.host.trim()),
      keepalive: { ...keepalive, intervalSec: kaSec },
      terminal,
      appearance,
      logging,
      tracingEnabled,
      bellMode,
      modem,
      encode: encode || 'utf-8',
      keepaliveInterval: kaSec * 1000,
      readyTimeout: Math.max(3, Number(readyTimeout) || 15) * 1000,
      startupPath: startupPath.trim() || undefined,
      colorTag: colorTag || undefined,
      notes: notes.trim() || undefined,
      createdAt: initial?.createdAt || now,
      updatedAt: now,
      lastConnectedAt: initial?.lastConnectedAt
    }
  }

  const handleTest = async () => {
    if (protocol !== 'serial' && !host.trim()) return
    setTesting(true)
    setTestResult(null)
    try {
      const res = await window.jshell.ssh.test(buildConfig())
      setTestResult(res)
    } catch (err) {
      setTestResult({ ok: false, error: err instanceof Error ? err.message : String(err) })
    } finally {
      setTesting(false)
    }
  }

  const handleSubmit = (connectImmediately: boolean) => {
    if (protocol !== 'serial' && !host.trim()) {
      setNode('conn-general')
      return
    }
    onSave(buildConfig(), connectImmediately)
  }

  const addScriptRule = () => {
    setLoginScripts((prev) => [
      ...prev,
      { id: uid('scr'), expect: '', send: '', isRegex: false, hideInput: false, delayMs: 50, enabled: true }
    ])
  }

  const addTunnelRule = (type: SshTunnelType) => {
    setSshTunnels((prev) => [
      ...prev,
      {
        id: uid('tun'),
        name: type === 'local' ? '本地转发' : type === 'remote' ? '远程转发' : 'SOCKS5 代理',
        type,
        bindHost: '127.0.0.1',
        bindPort: type === 'dynamic' ? 10808 : 8080,
        destHost: type === 'dynamic' ? undefined : '127.0.0.1',
        destPort: type === 'dynamic' ? undefined : 80,
        enabled: true
      }
    ])
  }

  const addHighlightRule = () => {
    const next: HighlightRule = {
      id: uid('hl'),
      pattern: 'ERROR|FAIL|DOWN',
      isRegex: true,
      color: '#f87171',
      bold: true,
      enabled: true
    }
    setAppearance((prev) => ({
      ...prev,
      highlightPreset: 'custom',
      customHighlights: [...(prev.customHighlights || []), next]
    }))
  }

  const addJumpHost = () => {
    setJumpHosts((prev) => [
      ...prev,
      { id: uid('hop'), host: '', port: 22, username: 'root', authType: 'password', password: '' }
    ])
  }

  const currentPreset = getDeviceProfilePreset(deviceProfile)

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal xshell-modal"
        style={{ width: 860, maxWidth: '94vw' }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span>{initial ? '编辑会话属性' : '新建远程会话'}</span>
            <span
              className="proto-badge"
              style={{
                color: getProtocolMeta(protocol).color,
                background: getProtocolMeta(protocol).bg
              }}
            >
              {getProtocolMeta(protocol).label}
            </span>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        {/* Xshell-style Split Body: Left Category Tree + Right Properties Pane */}
        <div className="xshell-modal-body">
          <aside className="xshell-tree">
            {TREE_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`xshell-tree-item depth-${item.depth} ${node === item.id ? 'active' : ''}`}
                onClick={() => setNode(item.id)}
              >
                <span className="xshell-tree-dot" />
                <span>{item.label}</span>
              </button>
            ))}
          </aside>

          <div className="xshell-panel">
            {/* 1. 连接 - 基础 */}
            {node === 'conn-general' && (
              <>
                <div className="field">
                  <label>连接协议（全协议支持）</label>
                  <div className="proto-grid">
                    {PROTOCOL_LIST.map((p) => (
                      <button
                        key={p.protocol}
                        type="button"
                        className={`proto-card ${protocol === p.protocol ? 'active' : ''}`}
                        onClick={() => handleProtocolChange(p.protocol)}
                      >
                        <span className="proto-badge" style={{ color: p.color, background: p.bg }}>
                          {p.short}
                        </span>
                        <span className="proto-card-title">{p.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="form-grid-2">
                  <div className="field">
                    <label>会话名称</label>
                    <input
                      className="input"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="例如：核心交换机-华为S6730 / 生产防火墙"
                    />
                  </div>
                  <div className="field">
                    <label>所属分组</label>
                    <select className="select" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                      <option value="">未分组</option>
                      {groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {protocol !== 'serial' ? (
                  <div className="form-grid-3">
                    <div className="field" style={{ gridColumn: 'span 2' }}>
                      <label>主机地址 / IP *</label>
                      <input
                        className="input"
                        autoFocus
                        value={host}
                        onChange={(e) => setHost(e.target.value)}
                        placeholder="192.168.1.1 或 switch.corp.local"
                      />
                    </div>
                    <div className="field">
                      <label>端口</label>
                      <input
                        className="input"
                        type="number"
                        value={port}
                        onChange={(e) => setPort(e.target.value)}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="info-banner">
                    当前已选择 <strong>串口 Console</strong> 协议，请在左侧「串口 (Console)」页选择本机 COM 口与波特率（如 9600 / 115200）。
                  </div>
                )}

                {protocol !== 'rdp' && (
                  <div className="field">
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Shield size={13} color="#38bdf8" />
                      网络设备 / 安全设备一键适配模板（一步握手 &lt;100ms 优化）
                    </label>
                    <select
                      className="select"
                      value={deviceProfile}
                      onChange={(e) => applyDeviceProfile(e.target.value as NetworkDeviceProfile)}
                    >
                      {DEVICE_PROFILE_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                    <div className="field-hint">{currentPreset.hint}</div>
                  </div>
                )}

                {protocol !== 'serial' && (
                  <div className="form-grid-2">
                    <div className="field">
                      <label>用户名</label>
                      <input
                        className="input"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder={protocol === 'rdp' ? 'Administrator' : 'admin / root'}
                      />
                    </div>
                    <div className="field">
                      <label>密码（DPAPI 本地加密存储）</label>
                      <input
                        className="input"
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="输入登录密码"
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            {/* 2. 用户身份验证 */}
            {node === 'conn-auth' && (
              <>
                <div className="field">
                  <label>用户名</label>
                  <input
                    className="input"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="root / admin"
                  />
                </div>
                <div className="field">
                  <label>认证方式（SSH）</label>
                  <div className="segmented" style={{ alignSelf: 'flex-start' }}>
                    <button
                      type="button"
                      className={`seg-btn ${authType === 'password' ? 'active' : ''}`}
                      onClick={() => setAuthType('password')}
                    >
                      密码 / 交互认证
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${authType === 'privateKey' ? 'active' : ''}`}
                      onClick={() => setAuthType('privateKey')}
                    >
                      公钥 / 私钥文件
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${authType === 'agent' ? 'active' : ''}`}
                      onClick={() => setAuthType('agent')}
                    >
                      SSH Agent
                    </button>
                  </div>
                </div>
                {authType === 'password' && (
                  <div className="field">
                    <label>登录密码</label>
                    <input
                      className="input"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="支持 Password 及 Keyboard-Interactive（网络设备常用）"
                    />
                  </div>
                )}
                {authType === 'privateKey' && (
                  <>
                    <div className="field">
                      <label>私钥文件路径</label>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <input
                          className="input"
                          style={{ flex: 1 }}
                          value={privateKeyPath}
                          onChange={(e) => setPrivateKeyPath(e.target.value)}
                          placeholder="~/.ssh/id_ed25519 或 id_rsa"
                        />
                        <button
                          type="button"
                          className="btn"
                          onClick={async () => {
                            const picked = await window.jshell.store.pickKeyFile()
                            if (picked) setPrivateKeyPath(picked)
                          }}
                        >
                          <FolderOpen size={13} />
                          选择
                        </button>
                      </div>
                    </div>
                    <div className="field">
                      <label>私钥口令 (Passphrase)</label>
                      <input
                        className="input"
                        type="password"
                        value={passphrase}
                        onChange={(e) => setPassphrase(e.target.value)}
                        placeholder="若私钥无口令可留空"
                      />
                    </div>
                    <div className="field">
                      <label>或直接粘贴私钥内容 (PEM / OpenSSH)</label>
                      <textarea
                        className="textarea"
                        value={privateKey}
                        onChange={(e) => setPrivateKey(e.target.value)}
                        placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                      />
                    </div>
                  </>
                )}
                {authType === 'agent' && (
                  <div className="info-banner">
                    将自动使用系统 SSH Agent（Windows Pageant / OpenSSH Agent 或环境变量 <code>SSH_AUTH_SOCK</code>）。
                  </div>
                )}
              </>
            )}

            {/* 3. 登录提示符 */}
            {node === 'conn-prompts' && (
              <>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={Boolean(loginPrompts.enabled)}
                    onChange={(e) =>
                      setLoginPrompts((p) => ({ ...p, enabled: e.target.checked }))
                    }
                  />
                  启用自动登录提示符匹配（Telnet / 串口 Console / 需二次输入密码的网络设备）
                </label>
                <div className="form-grid-2">
                  <div className="field">
                    <label>用户名提示正则</label>
                    <input
                      className="input"
                      value={loginPrompts.usernamePrompt || ''}
                      onChange={(e) =>
                        setLoginPrompts((p) => ({ ...p, usernamePrompt: e.target.value }))
                      }
                      placeholder="(?:login|username|user)\s*:\s*$"
                    />
                  </div>
                  <div className="field">
                    <label>密码提示正则</label>
                    <input
                      className="input"
                      value={loginPrompts.passwordPrompt || ''}
                      onChange={(e) =>
                        setLoginPrompts((p) => ({ ...p, passwordPrompt: e.target.value }))
                      }
                      placeholder="password\s*:\s*$"
                    />
                  </div>
                </div>
                <div className="form-grid-3">
                  <div className="field">
                    <label>提权前提示符正则</label>
                    <input
                      className="input"
                      value={loginPrompts.enablePrompt || ''}
                      onChange={(e) =>
                        setLoginPrompts((p) => ({ ...p, enablePrompt: e.target.value }))
                      }
                      placeholder=">\s*$"
                    />
                  </div>
                  <div className="field">
                    <label>提权命令</label>
                    <input
                      className="input"
                      value={loginPrompts.enableCommand || ''}
                      onChange={(e) =>
                        setLoginPrompts((p) => ({ ...p, enableCommand: e.target.value }))
                      }
                      placeholder="enable / super"
                    />
                  </div>
                  <div className="field">
                    <label>提权密码</label>
                    <input
                      className="input"
                      type="password"
                      value={loginPrompts.enablePassword || ''}
                      onChange={(e) =>
                        setLoginPrompts((p) => ({ ...p, enablePassword: e.target.value }))
                      }
                      placeholder="可选"
                    />
                  </div>
                </div>
              </>
            )}

            {/* 4. 登录脚本 (Expect / Send) */}
            {node === 'conn-scripts' && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                    连接后按顺序执行 Expect / Send 自动化规则（如关闭交换机分页、进入系统视图）
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="btn" onClick={addScriptRule}>
                      <Plus size={13} />
                      添加规则
                    </button>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                  {[
                    { label: '思科/锐捷免分页', expect: '[>#]\\s*$', send: 'terminal length 0' },
                    { label: '华为 VRP 免分页', expect: '<[^>]+>\\s*$', send: 'screen-length 0 temporary' },
                    { label: 'H3C 免分页', expect: '<[^>]+>\\s*$', send: 'screen-length disable' },
                    { label: 'Juniper 免分页', expect: '[>#]\\s*$', send: 'set cli screen-length 0' }
                  ].map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      className="btn"
                      style={{ height: 24, fontSize: 11.5 }}
                      onClick={() =>
                        setLoginScripts((prev) => [
                          ...prev,
                          { id: uid('scr'), expect: tpl.expect, send: tpl.send, isRegex: true, delayMs: 60, enabled: true }
                        ])
                      }
                    >
                      <Sparkles size={11} />
                      {tpl.label}
                    </button>
                  ))}
                </div>
                {loginScripts.length === 0 ? (
                  <div className="empty-box">暂无登录脚本规则，可点击上方模板一键添加</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {loginScripts.map((r, i) => (
                      <div key={r.id} className="rule-card">
                        <div className="form-grid-2">
                          <input
                            className="input"
                            value={r.expect}
                            onChange={(e) =>
                              setLoginScripts((prev) =>
                                prev.map((x) => (x.id === r.id ? { ...x, expect: e.target.value } : x))
                              )
                            }
                            placeholder={`#${i + 1} 等待字符串或正则 (Expect)`}
                          />
                          <input
                            className="input"
                            type={r.hideInput ? 'password' : 'text'}
                            value={r.send}
                            onChange={(e) =>
                              setLoginScripts((prev) =>
                                prev.map((x) => (x.id === r.id ? { ...x, send: e.target.value } : x))
                              )
                            }
                            placeholder="发送命令 (Send)"
                          />
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 6 }}>
                          <label className="checkbox-inline">
                            <input
                              type="checkbox"
                              checked={Boolean(r.isRegex)}
                              onChange={(e) =>
                                setLoginScripts((prev) =>
                                  prev.map((x) => (x.id === r.id ? { ...x, isRegex: e.target.checked } : x))
                                )
                              }
                            />
                            正则匹配
                          </label>
                          <label className="checkbox-inline">
                            <input
                              type="checkbox"
                              checked={Boolean(r.hideInput)}
                              onChange={(e) =>
                                setLoginScripts((prev) =>
                                  prev.map((x) => (x.id === r.id ? { ...x, hideInput: e.target.checked } : x))
                                )
                              }
                            />
                            密文隐藏
                          </label>
                          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>延时(ms):</span>
                          <input
                            className="input"
                            style={{ width: 68, height: 24, fontSize: 12 }}
                            type="number"
                            value={r.delayMs ?? 50}
                            onChange={(e) =>
                              setLoginScripts((prev) =>
                                prev.map((x) => (x.id === r.id ? { ...x, delayMs: Number(e.target.value) || 0 } : x))
                              )
                            }
                          />
                          <button
                            type="button"
                            className="icon-btn danger"
                            style={{ marginLeft: 'auto' }}
                            onClick={() => setLoginScripts((prev) => prev.filter((x) => x.id !== r.id))}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {/* 5. SSH 安全性 */}
            {node === 'ssh-security' && (
              <>
                <div className="field">
                  <label>SSH 加密算法协商策略</label>
                  <div className="segmented" style={{ alignSelf: 'flex-start' }}>
                    <button
                      type="button"
                      className={`seg-btn ${sshSecurity.mode === 'modern' ? 'active' : ''}`}
                      onClick={() => setSshSecurity((p) => ({ ...p, mode: 'modern' }))}
                    >
                      现代安全优先
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${sshSecurity.mode === 'network-legacy' ? 'active' : ''}`}
                      onClick={() => setSshSecurity((p) => ({ ...p, mode: 'network-legacy' }))}
                    >
                      网络/安全设备一步兼容
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${sshSecurity.mode === 'custom' ? 'active' : ''}`}
                      onClick={() => setSshSecurity((p) => ({ ...p, mode: 'custom' }))}
                    >
                      自定义算法列表
                    </button>
                  </div>
                  <div className="field-hint">
                    「网络/安全设备一步兼容」会在首个 SSH_MSG_KEXINIT 中同时包含现代与老旧算法（diffie-hellman-group1/14-sha1、aes-cbc、3des-cbc、ssh-rsa/dss），避免握手失败重试，将思科/华为/H3C/山石/深信服连接耗时压低至 100ms 以内。
                  </div>
                </div>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={Boolean(sshSecurity.compression)}
                    onChange={(e) => setSshSecurity((p) => ({ ...p, compression: e.target.checked }))}
                  />
                  启用 zlib 压缩（低带宽广域网建议开启，局域网建议关闭以降低延迟）
                </label>
                {sshSecurity.mode === 'custom' && (
                  <>
                    <div className="field">
                      <label>KEX 密钥交换算法（逗号分隔，留空使用默认）</label>
                      <input
                        className="input"
                        value={customKex}
                        onChange={(e) => setCustomKex(e.target.value)}
                        placeholder="curve25519-sha256, diffie-hellman-group14-sha1, diffie-hellman-group1-sha1"
                      />
                    </div>
                    <div className="field">
                      <label>Cipher 加密算法</label>
                      <input
                        className="input"
                        value={customCipher}
                        onChange={(e) => setCustomCipher(e.target.value)}
                        placeholder="aes128-ctr, aes256-ctr, aes128-cbc, 3des-cbc"
                      />
                    </div>
                    <div className="field">
                      <label>HMAC 完整性校验算法</label>
                      <input
                        className="input"
                        value={customHmac}
                        onChange={(e) => setCustomHmac(e.target.value)}
                        placeholder="hmac-sha2-256, hmac-sha1"
                      />
                    </div>
                    <div className="field">
                      <label>Host Key 主机密钥算法</label>
                      <input
                        className="input"
                        value={customHostKey}
                        onChange={(e) => setCustomHostKey(e.target.value)}
                        placeholder="ssh-ed25519, rsa-sha2-256, ssh-rsa, ssh-dss"
                      />
                    </div>
                  </>
                )}
              </>
            )}

            {/* 6. SSH 隧道 (-L / -R / -D) */}
            {node === 'ssh-tunnel' && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                    SSH 端口转发规则（连接建立时自动启动，全链路 TCP_NODELAY 加速）
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="btn" onClick={() => addTunnelRule('local')}>
                      <Plus size={12} /> 本地 (-L)
                    </button>
                    <button type="button" className="btn" onClick={() => addTunnelRule('remote')}>
                      <Plus size={12} /> 远程 (-R)
                    </button>
                    <button type="button" className="btn" onClick={() => addTunnelRule('dynamic')}>
                      <Plus size={12} /> 动态 SOCKS5 (-D)
                    </button>
                  </div>
                </div>
                {sshTunnels.length === 0 ? (
                  <div className="empty-box">暂无 SSH 隧道转发规则</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {sshTunnels.map((t) => (
                      <div key={t.id} className="rule-card">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                          <span className="proto-badge" style={{ color: '#60a5fa', background: 'rgba(59,130,246,0.16)' }}>
                            {t.type === 'local' ? 'Local -L' : t.type === 'remote' ? 'Remote -R' : 'SOCKS5 -D'}
                          </span>
                          <input
                            className="input"
                            style={{ flex: 1, height: 26 }}
                            value={t.name || ''}
                            onChange={(e) =>
                              setSshTunnels((prev) =>
                                prev.map((x) => (x.id === t.id ? { ...x, name: e.target.value } : x))
                              )
                            }
                            placeholder="规则备注"
                          />
                          <button
                            type="button"
                            className="icon-btn danger"
                            onClick={() => setSshTunnels((prev) => prev.filter((x) => x.id !== t.id))}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                        <div className="form-grid-4">
                          <div className="field">
                            <label>监听地址</label>
                            <input
                              className="input"
                              value={t.bindHost}
                              onChange={(e) =>
                                setSshTunnels((prev) =>
                                  prev.map((x) => (x.id === t.id ? { ...x, bindHost: e.target.value } : x))
                                )
                              }
                            />
                          </div>
                          <div className="field">
                            <label>监听端口</label>
                            <input
                              className="input"
                              type="number"
                              value={t.bindPort}
                              onChange={(e) =>
                                setSshTunnels((prev) =>
                                  prev.map((x) => (x.id === t.id ? { ...x, bindPort: Number(e.target.value) || 0 } : x))
                                )
                              }
                            />
                          </div>
                          {t.type !== 'dynamic' && (
                            <>
                              <div className="field">
                                <label>目标主机</label>
                                <input
                                  className="input"
                                  value={t.destHost || ''}
                                  onChange={(e) =>
                                    setSshTunnels((prev) =>
                                      prev.map((x) => (x.id === t.id ? { ...x, destHost: e.target.value } : x))
                                    )
                                  }
                                />
                              </div>
                              <div className="field">
                                <label>目标端口</label>
                                <input
                                  className="input"
                                  type="number"
                                  value={t.destPort || 80}
                                  onChange={(e) =>
                                    setSshTunnels((prev) =>
                                      prev.map((x) => (x.id === t.id ? { ...x, destPort: Number(e.target.value) || 80 } : x))
                                    )
                                  }
                                />
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {/* 7. SSH SFTP */}
            {node === 'ssh-sftp' && (
              <>
                <div className="field">
                  <label>SFTP 初始远程目录（可选）</label>
                  <input
                    className="input"
                    value={startupPath}
                    onChange={(e) => setStartupPath(e.target.value)}
                    placeholder="留空自动按需解析用户主目录（不拖慢 SSH 建连速度）"
                  />
                </div>
                <div className="info-banner">
                  JShell 采用懒加载独立 SFTP 通道 + 2 MiB 并发分块滑动窗口：连接交换机/防火墙等无 SFTP 子系统的设备时不会报错或阻塞终端。
                </div>
              </>
            )}

            {/* 8. TELNET */}
            {node === 'proto-telnet' && (
              <>
                <div className="info-banner">
                  已内置纯 Node.js 高性能 <strong>RFC 854 / 1073 / 1091 Telnet</strong> 引擎：强制内核 <code>TCP_NODELAY</code>，自动协商 <code>SGA / ECHO / NAWS / TTYPE</code>，配合「登录提示符」与「登录脚本」可全自动登录老旧交换机/路由器。
                </div>
                <div className="form-grid-2">
                  <div className="field">
                    <label>Telnet 目标主机</label>
                    <input
                      className="input"
                      value={host}
                      onChange={(e) => {
                        setProtocol('telnet')
                        setHost(e.target.value)
                      }}
                      placeholder="192.168.1.1"
                    />
                  </div>
                  <div className="field">
                    <label>Telnet 端口（默认 23）</label>
                    <input
                      className="input"
                      type="number"
                      value={port}
                      onChange={(e) => {
                        setProtocol('telnet')
                        setPort(e.target.value)
                      }}
                    />
                  </div>
                </div>
              </>
            )}

            {/* 9. RLOGIN */}
            {node === 'proto-rlogin' && (
              <>
                <div className="info-banner">
                  已内置 <strong>RFC 1282 Rlogin</strong> 协议引擎（默认端口 513）：自动完成 <code>\0localUser\0remoteUser\0term/speed\0</code> 握手与窗口尺寸同步，适用于传统 Unix / 专用网络设备。
                </div>
                <div className="form-grid-2">
                  <div className="field">
                    <label>Rlogin 目标主机</label>
                    <input
                      className="input"
                      value={host}
                      onChange={(e) => {
                        setProtocol('rlogin')
                        setHost(e.target.value)
                      }}
                      placeholder="192.168.1.20"
                    />
                  </div>
                  <div className="field">
                    <label>Rlogin 端口（默认 513）</label>
                    <input
                      className="input"
                      type="number"
                      value={port}
                      onChange={(e) => {
                        setProtocol('rlogin')
                        setPort(e.target.value)
                      }}
                    />
                  </div>
                </div>
              </>
            )}

            {/* 10. 串口 Serial */}
            {node === 'proto-serial' && (
              <>
                <div className="field">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label>串口设备 (COM 端口)</label>
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 24, fontSize: 11.5 }}
                      onClick={() => void refreshSerialPorts()}
                      disabled={scanningPorts}
                    >
                      <RefreshCw size={12} className={scanningPorts ? 'spin' : ''} />
                      扫描本机 COM 口
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="input"
                      style={{ flex: 1 }}
                      value={serial.portPath}
                      onChange={(e) => {
                        setProtocol('serial')
                        setSerial((s) => ({ ...s, portPath: e.target.value }))
                      }}
                      placeholder="COM1 / COM3"
                    />
                    {serialPorts.length > 0 && (
                      <select
                        className="select"
                        style={{ flex: 1 }}
                        value={serial.portPath}
                        onChange={(e) => {
                          setProtocol('serial')
                          setSerial((s) => ({ ...s, portPath: e.target.value }))
                        }}
                      >
                        {serialPorts.map((p) => (
                          <option key={p.path} value={p.path}>
                            {p.path} {p.friendlyName ? `- ${p.friendlyName}` : ''}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                <div className="form-grid-3">
                  <div className="field">
                    <label>波特率 (Baud Rate)</label>
                    <select
                      className="select"
                      value={serial.baudRate}
                      onChange={(e) => setSerial((s) => ({ ...s, baudRate: Number(e.target.value) }))}
                    >
                      {BAUD_RATES.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>数据位 (Data Bits)</label>
                    <select
                      className="select"
                      value={serial.dataBits}
                      onChange={(e) =>
                        setSerial((s) => ({ ...s, dataBits: Number(e.target.value) as 5 | 6 | 7 | 8 }))
                      }
                    >
                      <option value={8}>8</option>
                      <option value={7}>7</option>
                      <option value={6}>6</option>
                      <option value={5}>5</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>停止位 (Stop Bits)</label>
                    <select
                      className="select"
                      value={serial.stopBits}
                      onChange={(e) =>
                        setSerial((s) => ({ ...s, stopBits: Number(e.target.value) as 1 | 1.5 | 2 }))
                      }
                    >
                      <option value={1}>1</option>
                      <option value={1.5}>1.5</option>
                      <option value={2}>2</option>
                    </select>
                  </div>
                </div>

                <div className="form-grid-2">
                  <div className="field">
                    <label>校验位 (Parity)</label>
                    <select
                      className="select"
                      value={serial.parity}
                      onChange={(e) =>
                        setSerial((s) => ({ ...s, parity: e.target.value as SerialConfig['parity'] }))
                      }
                    >
                      <option value="none">None (无)</option>
                      <option value="even">Even (偶校验)</option>
                      <option value="odd">Odd (奇校验)</option>
                      <option value="mark">Mark</option>
                      <option value="space">Space</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>流控制 (Flow Control)</label>
                    <select
                      className="select"
                      value={serial.flowControl}
                      onChange={(e) =>
                        setSerial((s) => ({
                          ...s,
                          flowControl: e.target.value as SerialConfig['flowControl']
                        }))
                      }
                    >
                      <option value="none">None（思科/华为 Console 推荐）</option>
                      <option value="rtscts">RTS/CTS 硬件流控</option>
                      <option value="xonxoff">XON/XOFF 软件流控</option>
                    </select>
                  </div>
                </div>
              </>
            )}

            {/* 11. RDP */}
            {node === 'proto-rdp' && (
              <>
                <div className="form-grid-3">
                  <div className="field">
                    <label>Windows 域 (Domain)</label>
                    <input
                      className="input"
                      value={rdp.domain || ''}
                      onChange={(e) => {
                        setProtocol('rdp')
                        setRdp((r) => ({ ...r, domain: e.target.value }))
                      }}
                      placeholder="可选，如 CORP"
                    />
                  </div>
                  <div className="field">
                    <label>分辨率宽 (px)</label>
                    <input
                      className="input"
                      type="number"
                      value={rdp.width || 1440}
                      onChange={(e) => setRdp((r) => ({ ...r, width: Number(e.target.value) || 1440 }))}
                    />
                  </div>
                  <div className="field">
                    <label>分辨率高 (px)</label>
                    <input
                      className="input"
                      type="number"
                      value={rdp.height || 900}
                      onChange={(e) => setRdp((r) => ({ ...r, height: Number(e.target.value) || 900 }))}
                    />
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="field">
                    <label>RD 网关主机（可选）</label>
                    <input
                      className="input"
                      value={rdp.gatewayHost || ''}
                      onChange={(e) => setRdp((r) => ({ ...r, gatewayHost: e.target.value }))}
                      placeholder="rdgw.corp.com"
                    />
                  </div>
                  <div className="field">
                    <label>音频重定向</label>
                    <select
                      className="select"
                      value={rdp.audioMode || 'local'}
                      onChange={(e) =>
                        setRdp((r) => ({ ...r, audioMode: e.target.value as RdpConfig['audioMode'] }))
                      }
                    >
                      <option value="local">在此计算机播放</option>
                      <option value="remote">在远程计算机播放</option>
                      <option value="none">不播放</option>
                    </select>
                  </div>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
                  <label className="checkbox-inline">
                    <input
                      type="checkbox"
                      checked={Boolean(rdp.fullScreen)}
                      onChange={(e) => setRdp((r) => ({ ...r, fullScreen: e.target.checked }))}
                    />
                    全屏显示
                  </label>
                  <label className="checkbox-inline">
                    <input
                      type="checkbox"
                      checked={Boolean(rdp.multiMonitor)}
                      onChange={(e) => setRdp((r) => ({ ...r, multiMonitor: e.target.checked }))}
                    />
                    多显示器
                  </label>
                  <label className="checkbox-inline">
                    <input
                      type="checkbox"
                      checked={rdp.redirectClipboard !== false}
                      onChange={(e) => setRdp((r) => ({ ...r, redirectClipboard: e.target.checked }))}
                    />
                    共享剪贴板
                  </label>
                  <label className="checkbox-inline">
                    <input
                      type="checkbox"
                      checked={Boolean(rdp.redirectDrives)}
                      onChange={(e) => setRdp((r) => ({ ...r, redirectDrives: e.target.checked }))}
                    />
                    映射本地磁盘驱动器
                  </label>
                </div>
              </>
            )}

            {/* 12. 代理与跳板机 */}
            {node === 'conn-proxy' && (
              <>
                <div className="field">
                  <label>代理协议（支持 SSH / Telnet / Rlogin）</label>
                  <select
                    className="select"
                    value={proxyType}
                    onChange={(e) => setProxyType(e.target.value as ProxyType)}
                  >
                    <option value="none">直连（不使用代理）</option>
                    <option value="socks5">SOCKS5</option>
                    <option value="socks4">SOCKS4</option>
                    <option value="http">HTTP CONNECT</option>
                    <option value="https">HTTPS CONNECT</option>
                  </select>
                </div>
                {proxyType !== 'none' && (
                  <div className="form-grid-2">
                    <div className="field">
                      <label>代理主机</label>
                      <input className="input" value={proxyHost} onChange={(e) => setProxyHost(e.target.value)} />
                    </div>
                    <div className="field">
                      <label>代理端口</label>
                      <input className="input" type="number" value={proxyPort} onChange={(e) => setProxyPort(e.target.value)} />
                    </div>
                    <div className="field">
                      <label>代理用户名</label>
                      <input className="input" value={proxyUser} onChange={(e) => setProxyUser(e.target.value)} />
                    </div>
                    <div className="field">
                      <label>代理密码</label>
                      <input className="input" type="password" value={proxyPass} onChange={(e) => setProxyPass(e.target.value)} />
                    </div>
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>SSH 多跳跳板机链 (ProxyJump)</span>
                  <button type="button" className="btn" onClick={addJumpHost}>
                    <Plus size={12} /> 添加跳板机
                  </button>
                </div>
                {jumpHosts.map((hop, idx) => (
                  <div key={hop.id} className="rule-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                      <span style={{ fontSize: 12, color: 'var(--accent-hover)' }}>跳板机 #{idx + 1}</span>
                      <button
                        type="button"
                        className="icon-btn danger"
                        onClick={() => setJumpHosts((prev) => prev.filter((h) => h.id !== hop.id))}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                    <div className="form-grid-3">
                      <input
                        className="input"
                        value={hop.host}
                        onChange={(e) =>
                          setJumpHosts((p) => p.map((h) => (h.id === hop.id ? { ...h, host: e.target.value } : h)))
                        }
                        placeholder="跳板机 IP"
                      />
                      <input
                        className="input"
                        type="number"
                        value={hop.port}
                        onChange={(e) =>
                          setJumpHosts((p) =>
                            p.map((h) => (h.id === hop.id ? { ...h, port: Number(e.target.value) || 22 } : h))
                          )
                        }
                        placeholder="22"
                      />
                      <input
                        className="input"
                        value={hop.username}
                        onChange={(e) =>
                          setJumpHosts((p) => p.map((h) => (h.id === hop.id ? { ...h, username: e.target.value } : h)))
                        }
                        placeholder="用户名"
                      />
                    </div>
                    <div className="form-grid-2" style={{ marginTop: 6 }}>
                      <select
                        className="select"
                        value={hop.authType}
                        onChange={(e) =>
                          setJumpHosts((p) =>
                            p.map((h) => (h.id === hop.id ? { ...h, authType: e.target.value as AuthType } : h))
                          )
                        }
                      >
                        <option value="password">密码</option>
                        <option value="privateKey">私钥</option>
                        <option value="agent">SSH Agent</option>
                      </select>
                      {hop.authType === 'password' && (
                        <input
                          className="input"
                          type="password"
                          value={hop.password || ''}
                          onChange={(e) =>
                            setJumpHosts((p) => p.map((h) => (h.id === hop.id ? { ...h, password: e.target.value } : h)))
                          }
                          placeholder="跳板机密码"
                        />
                      )}
                      {hop.authType === 'privateKey' && (
                        <input
                          className="input"
                          value={hop.privateKeyPath || ''}
                          onChange={(e) =>
                            setJumpHosts((p) =>
                              p.map((h) => (h.id === hop.id ? { ...h, privateKeyPath: e.target.value } : h))
                            )
                          }
                          placeholder="私钥路径"
                        />
                      )}
                    </div>
                  </div>
                ))}
              </>
            )}

            {/* 13. 保持活动状态 */}
            {node === 'conn-keepalive' && (
              <>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={keepalive.enabled !== false}
                    onChange={(e) => setKeepalive((k) => ({ ...k, enabled: e.target.checked }))}
                  />
                  启用会话心跳保活（防止防火墙 NAT 超时或交换机 VTY 空闲自动踢下线）
                </label>
                <div className="form-grid-2">
                  <div className="field">
                    <label>保活发送间隔（秒）</label>
                    <input
                      className="input"
                      type="number"
                      value={keepalive.intervalSec ?? 15}
                      onChange={(e) => setKeepalive((k) => ({ ...k, intervalSec: Number(e.target.value) || 15 }))}
                    />
                  </div>
                  <div className="field">
                    <label>自定义保活字符串（可选，支持 \0 \r \n）</label>
                    <input
                      className="input"
                      value={keepalive.sendString || ''}
                      onChange={(e) => setKeepalive((k) => ({ ...k, sendString: e.target.value }))}
                      placeholder="留空发送协议层 NOP 心跳；如遇严格 VTY 可填 \0"
                    />
                  </div>
                </div>
              </>
            )}

            {/* 14. 终端 - 键盘 */}
            {node === 'term-keyboard' && (
              <>
                <div className="form-grid-2">
                  <div className="field">
                    <label>Backspace 退格键序列</label>
                    <select
                      className="select"
                      value={terminal.backspaceMode || 'ascii-127'}
                      onChange={(e) =>
                        setTerminal((t) => ({
                          ...t,
                          backspaceMode: e.target.value as TerminalProfileConfig['backspaceMode']
                        }))
                      }
                    >
                      <option value="ascii-127">ASCII 127 (0x7F · Linux 默认)</option>
                      <option value="ctrl-h">ASCII 8 / Ctrl+H (0x08 · 思科/华为/H3C/老设备)</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Delete 键序列</label>
                    <select
                      className="select"
                      value={terminal.deleteMode || 'vt-tilde'}
                      onChange={(e) =>
                        setTerminal((t) => ({
                          ...t,
                          deleteMode: e.target.value as TerminalProfileConfig['deleteMode']
                        }))
                      }
                    >
                      <option value="vt-tilde">VT220 (ESC [ 3 ~)</option>
                      <option value="ascii-127">ASCII 127 (0x7F)</option>
                      <option value="ctrl-h">Ctrl+H (0x08)</option>
                    </select>
                  </div>
                </div>
                <div className="field">
                  <label>功能键 F1–F12 模式</label>
                  <select
                    className="select"
                    value={terminal.functionKeyMode || 'xterm'}
                    onChange={(e) =>
                      setTerminal((t) => ({
                        ...t,
                        functionKeyMode: e.target.value as TerminalProfileConfig['functionKeyMode']
                      }))
                    }
                  >
                    <option value="xterm">Xterm R6 / Modern</option>
                    <option value="vt100">VT100+（网络设备 BootROM 菜单推荐）</option>
                    <option value="linux">Linux Console</option>
                  </select>
                </div>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={terminal.altAsMeta !== false}
                    onChange={(e) => setTerminal((t) => ({ ...t, altAsMeta: e.target.checked }))}
                  />
                  将 Alt 键作为 Meta 键发送（ESC 前缀）
                </label>
              </>
            )}

            {/* 15. 终端 - VT 模式 */}
            {node === 'term-vt' && (
              <>
                <div className="form-grid-2">
                  <div className="field">
                    <label>终端类型 (TERM / TTYPE)</label>
                    <select
                      className="select"
                      value={terminal.termType || 'xterm-256color'}
                      onChange={(e) =>
                        setTerminal((t) => ({
                          ...t,
                          termType: e.target.value as TerminalProfileConfig['termType']
                        }))
                      }
                    >
                      <option value="xterm-256color">xterm-256color</option>
                      <option value="vt100">vt100（交换机/防火墙经典兼容）</option>
                      <option value="vt220">vt220</option>
                      <option value="ansi">ansi</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>本地回显 (Local Echo)</label>
                    <select
                      className="select"
                      value={terminal.localEcho || 'auto'}
                      onChange={(e) =>
                        setTerminal((t) => ({
                          ...t,
                          localEcho: e.target.value as TerminalProfileConfig['localEcho']
                        }))
                      }
                    >
                      <option value="auto">自动协商（推荐）</option>
                      <option value="on">强制开启本地回显</option>
                      <option value="off">关闭本地回显</option>
                    </select>
                  </div>
                </div>
                <div className="field">
                  <label>回车换行映射 (Enter 键)</label>
                  <select
                    className="select"
                    value={terminal.newlineMode || 'cr'}
                    onChange={(e) =>
                      setTerminal((t) => ({
                        ...t,
                        newlineMode: e.target.value as TerminalProfileConfig['newlineMode']
                      }))
                    }
                  >
                    <option value="cr">CR (\r · 默认)</option>
                    <option value="crlf">CR+LF (\r\n · 传统 Telnet/串口设备)</option>
                    <option value="lf">LF (\n)</option>
                  </select>
                </div>
              </>
            )}

            {/* 16. 终端 - 编码与高级 */}
            {node === 'term-advanced' && (
              <div className="form-grid-2">
                <div className="field">
                  <label>字符编码</label>
                  <select className="select" value={encode} onChange={(e) => setEncode(e.target.value)}>
                    <option value="utf-8">UTF-8（推荐）</option>
                    <option value="gbk">GBK（国产老旧设备/Windows 中文）</option>
                    <option value="gb18030">GB18030</option>
                    <option value="big5">BIG5</option>
                    <option value="iso-8859-1">ISO-8859-1</option>
                  </select>
                </div>
                <div className="field">
                  <label>连接超时（秒）</label>
                  <input
                    className="input"
                    type="number"
                    value={readyTimeout}
                    onChange={(e) => setReadyTimeout(e.target.value)}
                  />
                </div>
              </div>
            )}

            {/* 17. 外观 - 窗口 */}
            {node === 'appear-window' && (
              <>
                <div className="field">
                  <label>终端配色方案</label>
                  <select
                    className="select"
                    value={appearance.colorScheme || 'jshell-dark'}
                    onChange={(e) =>
                      setAppearance((a) => ({
                        ...a,
                        colorScheme: e.target.value as AppearanceProfileConfig['colorScheme']
                      }))
                    }
                  >
                    {Object.entries(TERMINAL_THEMES).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>侧边栏颜色标签（区分核心/测试/外网设备）</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {COLOR_TAGS.map((c) => (
                      <button
                        key={c || 'none'}
                        type="button"
                        onClick={() => setColorTag(c)}
                        style={{
                          width: 24,
                          height: 24,
                          borderRadius: '50%',
                          background: c || 'transparent',
                          border: colorTag === c ? '2px solid #fff' : '1px solid var(--border-strong)',
                          cursor: 'pointer'
                        }}
                      />
                    ))}
                  </div>
                </div>
                <div className="field">
                  <label>设备备注</label>
                  <textarea
                    className="textarea"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="机房机柜位、资产编号、变更窗口说明..."
                  />
                </div>
              </>
            )}

            {/* 18. 外观 - 突出显示 (Keyword Highlighting) */}
            {node === 'appear-highlight' && (
              <>
                <div className="field">
                  <label>关键词突出显示集（零延迟单遍正则着色，不破坏原终端 ANSI 颜色）</label>
                  <select
                    className="select"
                    value={appearance.highlightPreset || 'none'}
                    onChange={(e) =>
                      setAppearance((a) => ({
                        ...a,
                        highlightPreset: e.target.value as AppearanceProfileConfig['highlightPreset']
                      }))
                    }
                  >
                    <option value="none">关闭（原样输出）</option>
                    <option value="network-security">网络与安全设备运维集（UP/DOWN、DENY/DROP、IP、接口名）</option>
                    <option value="linux-ops">Linux 运维日志集（ERROR/WARN/INFO、状态码、IP）</option>
                    <option value="custom">自定义高亮规则</option>
                  </select>
                </div>
                {appearance.highlightPreset === 'custom' && (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>
                      <button type="button" className="btn" onClick={addHighlightRule}>
                        <Plus size={12} /> 添加高亮词
                      </button>
                    </div>
                    {(appearance.customHighlights || []).map((h) => (
                      <div key={h.id} className="rule-card" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <input
                          className="input"
                          style={{ flex: 1 }}
                          value={h.pattern}
                          onChange={(e) =>
                            setAppearance((a) => ({
                              ...a,
                              customHighlights: (a.customHighlights || []).map((x) =>
                                x.id === h.id ? { ...x, pattern: e.target.value } : x
                              )
                            }))
                          }
                          placeholder="关键词或正则"
                        />
                        <input
                          type="color"
                          value={h.color.startsWith('#') ? h.color : '#f87171'}
                          onChange={(e) =>
                            setAppearance((a) => ({
                              ...a,
                              customHighlights: (a.customHighlights || []).map((x) =>
                                x.id === h.id ? { ...x, color: e.target.value } : x
                              )
                            }))
                          }
                          style={{ width: 34, height: 28, background: 'transparent', border: 'none' }}
                        />
                        <button
                          type="button"
                          className="icon-btn danger"
                          onClick={() =>
                            setAppearance((a) => ({
                              ...a,
                              customHighlights: (a.customHighlights || []).filter((x) => x.id !== h.id)
                            }))
                          }
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </>
                )}
              </>
            )}

            {/* 19. 高级 - 跟踪 */}
            {node === 'adv-trace' && (
              <>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={tracingEnabled}
                    onChange={(e) => setTracingEnabled(e.target.checked)}
                  />
                  记录协议级诊断跟踪（TCP 握手耗时、SSH 算法协商、Telnet IAC、登录脚本触发、隧道与 Modem 事件）
                </label>
                <div className="info-banner">
                  会话建立后，可在顶部工具栏随时点击「跟踪」按钮打开实时协议诊断抽屉，查看每一阶段的毫秒级耗时拆解。
                </div>
              </>
            )}

            {/* 20. 高级 - 响铃 */}
            {node === 'adv-bell' && (
              <div className="field">
                <label>收到远端响铃字符 (BEL 0x07) 时的提醒方式</label>
                <div className="segmented" style={{ alignSelf: 'flex-start' }}>
                  <button
                    type="button"
                    className={`seg-btn ${bellMode === 'none' ? 'active' : ''}`}
                    onClick={() => setBellMode('none')}
                  >
                    静音忽略
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${bellMode === 'visual' ? 'active' : ''}`}
                    onClick={() => setBellMode('visual')}
                  >
                    视觉边框闪烁（推荐）
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${bellMode === 'audio' ? 'active' : ''}`}
                    onClick={() => setBellMode('audio')}
                  >
                    清脆提示音
                  </button>
                </div>
              </div>
            )}

            {/* 21. 高级 - 日志记录 */}
            {node === 'adv-logging' && (
              <>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={Boolean(logging.enabled)}
                    onChange={(e) => setLogging((l) => ({ ...l, enabled: e.target.checked }))}
                  />
                  连接建立时自动开始记录会话操作日志（网络/安全设备变更审计必备）
                </label>
                <div className="field">
                  <label>日志保存目录（留空默认 Documents\JShell\Logs）</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="input"
                      style={{ flex: 1 }}
                      value={logging.directory || ''}
                      onChange={(e) => setLogging((l) => ({ ...l, directory: e.target.value }))}
                      placeholder="留空使用默认日志目录"
                    />
                    <button
                      type="button"
                      className="btn"
                      onClick={async () => {
                        const dir = await window.jshell.store.pickLocalFolder()
                        if (dir) setLogging((l) => ({ ...l, directory: dir }))
                      }}
                    >
                      <FolderOpen size={13} /> 选择
                    </button>
                  </div>
                </div>
                <div className="field">
                  <label>文件名模板（支持 %Y %m %d %H %M %S %n会话名 %h主机）</label>
                  <input
                    className="input"
                    value={logging.fileTemplate || '%Y%m%d_%H%M%S_%n.log'}
                    onChange={(e) => setLogging((l) => ({ ...l, fileTemplate: e.target.value }))}
                  />
                </div>
                <div style={{ display: 'flex', gap: 18 }}>
                  <label className="checkbox-inline">
                    <input
                      type="checkbox"
                      checked={logging.timestamp !== false}
                      onChange={(e) => setLogging((l) => ({ ...l, timestamp: e.target.checked }))}
                    />
                    每行附加毫秒时间戳
                  </label>
                  <label className="checkbox-inline">
                    <input
                      type="checkbox"
                      checked={logging.stripAnsi !== false}
                      onChange={(e) => setLogging((l) => ({ ...l, stripAnsi: e.target.checked }))}
                    />
                    自动去除 ANSI 颜色控制符（纯文本可读）
                  </label>
                </div>
              </>
            )}

            {/* 22. 文件传输 - X/YMODEM */}
            {node === 'xfer-xymodem' && (
              <>
                <div className="info-banner">
                  支持在 <strong>串口 Console / Telnet / SSH</strong> 通道上直接收发 <strong>XMODEM (128B / 1K CRC-16)</strong> 与 <strong>YMODEM (Batch 1K)</strong> 文件，适用于交换机/路由器 BootROM 固件升级与配置回灌。
                </div>
                <div className="field">
                  <label>XMODEM 发送块大小</label>
                  <div className="segmented" style={{ alignSelf: 'flex-start' }}>
                    <button
                      type="button"
                      className={`seg-btn ${(modem.xmodemBlockSize || 1024) === 1024 ? 'active' : ''}`}
                      onClick={() => setModem((m) => ({ ...m, xmodemBlockSize: 1024 }))}
                    >
                      1K (1024 字节 · 高速推荐)
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${modem.xmodemBlockSize === 128 ? 'active' : ''}`}
                      onClick={() => setModem((m) => ({ ...m, xmodemBlockSize: 128 }))}
                    >
                      标准 128 字节（兼容老旧 BootROM）
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* 23. 文件传输 - ZMODEM */}
            {node === 'xfer-zmodem' && (
              <>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={modem.zmodemAutoDetect !== false}
                    onChange={(e) => setModem((m) => ({ ...m, zmodemAutoDetect: e.target.checked }))}
                  />
                  启用 ZMODEM (rz / sz) 自动探测（在远端敲 rz 或 sz 时自动触发收发）
                </label>
                <div className="field">
                  <label>ZMODEM 默认下载保存目录（可选）</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="input"
                      style={{ flex: 1 }}
                      value={modem.defaultDownloadDir || ''}
                      onChange={(e) => setModem((m) => ({ ...m, defaultDownloadDir: e.target.value }))}
                      placeholder="留空时每次弹出目录选择对话框"
                    />
                    <button
                      type="button"
                      className="btn"
                      onClick={async () => {
                        const dir = await window.jshell.store.pickLocalFolder()
                        if (dir) setModem((m) => ({ ...m, defaultDownloadDir: dir }))
                      }}
                    >
                      <FolderOpen size={13} /> 选择
                    </button>
                  </div>
                </div>
              </>
            )}

            {testResult && (
              <div
                style={{
                  marginTop: 12,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '9px 12px',
                  borderRadius: 8,
                  fontSize: 12.5,
                  background: testResult.ok ? 'rgba(34, 197, 94, 0.1)' : 'rgba(239, 68, 68, 0.1)',
                  border: `1px solid ${testResult.ok ? 'rgba(34, 197, 94, 0.32)' : 'rgba(239, 68, 68, 0.32)'}`,
                  color: testResult.ok ? '#86efac' : '#fca5a5'
                }}
              >
                {testResult.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
                <span>
                  {testResult.ok
                    ? `连接探测成功 · 耗时 ${testResult.latencyMs}ms${testResult.usedLegacyAlgorithms ? '（网络设备兼容算法）' : ''}`
                    : testResult.error || '连接失败'}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="btn"
            onClick={handleTest}
            disabled={testing || (protocol !== 'serial' && !host.trim())}
          >
            {testing ? <Loader2 size={13} className="spin" /> : null}
            测试连通性
          </button>

          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => handleSubmit(false)}
              disabled={protocol !== 'serial' && !host.trim()}
            >
              仅保存
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => handleSubmit(true)}
              disabled={protocol !== 'serial' && !host.trim()}
            >
              保存并连接
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
