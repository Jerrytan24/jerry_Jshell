/**
 * Low-Latency SSH Session, Multi-Hop Jump Host, and Port Forwarding Manager.
 * Core connection, algorithm fallback, proxy tunneling, jump-host forwarding,
 * and shell lifecycle adapted from electerm/src/app/server/session-ssh* (MIT License),
 * upgraded with Xshell-class capabilities & <100ms connection engineering:
 *   - openFastSocket: zero-DNS IP literal path, 5-min DNS cache, IPv4-first, TCP_NODELAY
 *   - One-shot network/security device algorithm negotiation + host legacy cache (no wasted 2nd handshake)
 *   - Shared TerminalPipeline: 0ms flush, Expect/Send scripts, Highlighting, Logging, Tracing, ZMODEM
 *   - SshTunnelManager: Local (-L), Remote (-R), and Dynamic SOCKS5 (-D) port forwarding
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  canRetryWithLegacyAlgorithms,
  markHostNeedsLegacy,
  resolveAlgorithmsForSession,
  shouldStartWithLegacy
} from './ssh-algorithms'
import { openFastSocket } from './fast-socket'
import { TerminalPipeline } from './terminal-pipeline'
import { SshTunnelManager } from './ssh-tunnel-manager'
import type { RemoteSession, SessionCallbacks, SessionConnectSummary } from './session-base'
import type {
  AuthType,
  JumpHostConfig,
  ProtocolTraceEntry,
  ProxyConfig,
  SessionConfig,
  SshTunnelRuntimeStatus,
  TestConnectionResult
} from '../../src/shared/types'

// Import AFTER ssh-algorithms so DH crypto patch is active.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { Client } = require('@electerm/ssh2') as typeof import('ssh2')
import type { Client as SshClient, ClientChannel, ConnectConfig } from 'ssh2'

interface EndpointCredentials {
  host: string
  port: number
  username: string
  authType: AuthType
  password?: string
  privateKeyPath?: string
  privateKey?: string
  passphrase?: string
}

function expandHome(filePath: string): string {
  if (filePath.startsWith('~/') || filePath.startsWith('~\\')) {
    return path.join(os.homedir(), filePath.slice(2))
  }
  return filePath
}

function tuneClientSocket(client: SshClient): void {
  try {
    const anyClient = client as unknown as {
      setNoDelay?: (v: boolean) => void
      _sock?: {
        setNoDelay?: (v: boolean) => void
        setKeepAlive?: (enable: boolean, initialDelay?: number) => void
        once?: (ev: string, fn: () => void) => void
      }
    }
    anyClient.setNoDelay?.(true)
    const sock = anyClient._sock
    if (sock) {
      const apply = () => {
        try {
          sock.setNoDelay?.(true)
          sock.setKeepAlive?.(true, 15000)
        } catch {
          // ignore
        }
      }
      apply()
      sock.once?.('connect', apply)
    }
  } catch {
    // ignore
  }
}

async function resolvePrivateKey(
  creds: EndpointCredentials
): Promise<string | Buffer | undefined> {
  if (creds.privateKey && creds.privateKey.trim()) {
    return creds.privateKey
  }
  if (creds.privateKeyPath && creds.privateKeyPath.trim()) {
    const resolved = expandHome(creds.privateKeyPath.trim())
    return fs.readFile(resolved)
  }
  return undefined
}

async function buildConnectConfig(
  creds: EndpointCredentials,
  sessionConfig: SessionConfig,
  options: {
    keepaliveInterval: number
    readyTimeout: number
    forceLegacy: boolean
    sock?: NodeJS.ReadWriteStream
  }
): Promise<ConnectConfig> {
  const cfg: ConnectConfig = {
    username: creds.username,
    readyTimeout: options.readyTimeout,
    keepaliveInterval: options.keepaliveInterval,
    keepaliveCountMax: 4,
    tryKeyboard: true,
    algorithms: resolveAlgorithmsForSession(
      sessionConfig,
      options.forceLegacy
    ) as ConnectConfig['algorithms']
  }

  if (options.sock) {
    cfg.sock = options.sock
  } else {
    cfg.host = creds.host
    cfg.port = creds.port || 22
  }

  if (creds.authType === 'privateKey') {
    const key = await resolvePrivateKey(creds)
    if (!key) {
      throw new Error('请选择私钥文件或粘贴私钥内容')
    }
    cfg.privateKey = key
    if (creds.passphrase) {
      cfg.passphrase = creds.passphrase
    }
  } else if (creds.authType === 'agent') {
    cfg.agent =
      process.env.SSH_AUTH_SOCK ||
      (process.platform === 'win32' ? 'pageant' : undefined)
    cfg.agentForward = true
  } else {
    cfg.password = creds.password || ''
  }

  return cfg
}

function connectSingleClient(
  creds: EndpointCredentials,
  cfg: ConnectConfig,
  onTrace?: (msg: string) => void
): Promise<SshClient> {
  return new Promise<SshClient>((resolve, reject) => {
    const client = new Client()
    let settled = false

    const fail = (err: Error) => {
      if (settled) return
      settled = true
      try {
        client.end()
      } catch {
        // ignore
      }
      reject(err)
    }

    client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
      onTrace?.(`Keyboard-Interactive 验证 (${prompts.length} 个提示)`)
      const answers = prompts.map(() => creds.password || '')
      finish(answers)
    })

    client.on('ready', () => {
      if (settled) return
      settled = true
      tuneClientSocket(client)
      resolve(client)
    })

    client.on('error', (err) => {
      fail(err instanceof Error ? err : new Error(String(err)))
    })

    client.on('close', () => {
      if (!settled) {
        fail(new Error('SSH 连接在握手完成前已关闭'))
      }
    })

    try {
      client.connect(cfg)
      tuneClientSocket(client)
    } catch (err) {
      fail(err instanceof Error ? err : new Error(String(err)))
    }
  })
}

async function connectEndpointWithRetry(
  creds: EndpointCredentials,
  sessionConfig: SessionConfig,
  params: {
    keepaliveInterval: number
    readyTimeout: number
    proxy?: ProxyConfig
    upstream?: SshClient
    onTrace?: (msg: string) => void
  }
): Promise<{ client: SshClient; usedLegacyAlgorithms: boolean; tcpLatencyMs: number }> {
  const startLegacy = shouldStartWithLegacy({ ...sessionConfig, host: creds.host, port: creds.port })

  const attempt = async (forceLegacy: boolean): Promise<{ client: SshClient; tcpLatencyMs: number }> => {
    let sock: NodeJS.ReadWriteStream | undefined
    let tcpLatencyMs = 0

    if (params.upstream) {
      const t0 = performance.now()
      sock = await new Promise<ClientChannel>((resolve, reject) => {
        params.upstream!.forwardOut(
          '127.0.0.1',
          0,
          creds.host,
          creds.port || 22,
          (err, stream) => {
            if (err) {
              reject(
                new Error(`跳板机转发至 ${creds.host}:${creds.port || 22} 失败: ${err.message}`)
              )
            } else {
              resolve(stream)
            }
          }
        )
      })
      tcpLatencyMs = Math.round((performance.now() - t0) * 100) / 100
      params.onTrace?.(`跳板机隧道就绪 -> ${creds.host}:${creds.port || 22} (${tcpLatencyMs}ms)`)
    } else {
      const fast = await openFastSocket({
        host: creds.host,
        port: creds.port || 22,
        timeoutMs: params.readyTimeout,
        proxy: params.proxy
      })
      sock = fast.socket
      tcpLatencyMs = fast.tcpLatencyMs
      params.onTrace?.(
        `TCP 已建立 (${fast.resolvedAddress}:${creds.port || 22}, ${tcpLatencyMs}ms, DNS${fast.dnsCached ? '命中缓存' : '实时解析'}, TCP_NODELAY=ON)`
      )
    }

    try {
      const cfg = await buildConnectConfig(creds, sessionConfig, {
        keepaliveInterval: params.keepaliveInterval,
        readyTimeout: params.readyTimeout,
        forceLegacy,
        sock
      })
      const client = await connectSingleClient(creds, cfg, params.onTrace)
      return { client, tcpLatencyMs }
    } catch (err) {
      if (sock && 'destroy' in sock && typeof sock.destroy === 'function') {
        sock.destroy()
      }
      throw err
    }
  }

  try {
    if (startLegacy) {
      params.onTrace?.('启用网络/安全设备一步兼容算法包（免二次握手）')
    }
    const { client, tcpLatencyMs } = await attempt(startLegacy)
    return { client, usedLegacyAlgorithms: startLegacy, tcpLatencyMs }
  } catch (err) {
    if (!startLegacy && canRetryWithLegacyAlgorithms(err)) {
      params.onTrace?.('检测到老旧设备加密套件，自动回退兼容算法并记住该主机')
      markHostNeedsLegacy(creds.host, creds.port || 22)
      const { client, tcpLatencyMs } = await attempt(true)
      return { client, usedLegacyAlgorithms: true, tcpLatencyMs }
    }
    throw err
  }
}

async function establishConnectionChain(
  config: SessionConfig,
  onTrace?: (msg: string) => void
): Promise<{
  client: SshClient
  upstreams: SshClient[]
  usedLegacyAlgorithms: boolean
  tcpLatencyMs: number
}> {
  const kaSec = config.keepalive?.intervalSec
  const keepaliveInterval =
    config.keepalive?.enabled === false
      ? 0
      : kaSec
        ? Math.max(5, kaSec) * 1000
        : (config.keepaliveInterval ?? 15000)
  const readyTimeout = config.readyTimeout ?? 15000
  const hops: JumpHostConfig[] = (config.jumpHosts || []).filter(
    (h) => h.host && h.host.trim()
  )
  const target: EndpointCredentials = {
    host: config.host.trim(),
    port: config.port || 22,
    username: config.username.trim(),
    authType: config.authType,
    password: config.password,
    privateKeyPath: config.privateKeyPath,
    privateKey: config.privateKey,
    passphrase: config.passphrase
  }

  const upstreams: SshClient[] = []
  let usedLegacy = false
  let lastTcpMs = 0

  try {
    let currentClient: SshClient | undefined

    for (let i = 0; i < hops.length; i++) {
      const hop = hops[i]
      onTrace?.(`连接跳板机 #${i + 1}: ${hop.username}@${hop.host}:${hop.port || 22}`)
      const res = await connectEndpointWithRetry(
        {
          host: hop.host.trim(),
          port: hop.port || 22,
          username: hop.username.trim(),
          authType: hop.authType,
          password: hop.password,
          privateKeyPath: hop.privateKeyPath,
          privateKey: hop.privateKey,
          passphrase: hop.passphrase
        },
        config,
        {
          keepaliveInterval,
          readyTimeout,
          proxy: i === 0 ? config.proxy : undefined,
          upstream: currentClient,
          onTrace
        }
      )
      if (currentClient) upstreams.push(currentClient)
      currentClient = res.client
      usedLegacy = usedLegacy || res.usedLegacyAlgorithms
      lastTcpMs = res.tcpLatencyMs
    }

    const finalRes = await connectEndpointWithRetry(target, config, {
      keepaliveInterval,
      readyTimeout,
      proxy: hops.length === 0 ? config.proxy : undefined,
      upstream: currentClient,
      onTrace
    })
    if (currentClient) upstreams.push(currentClient)
    usedLegacy = usedLegacy || finalRes.usedLegacyAlgorithms
    lastTcpMs = finalRes.tcpLatencyMs

    return {
      client: finalRes.client,
      upstreams,
      usedLegacyAlgorithms: usedLegacy,
      tcpLatencyMs: lastTcpMs
    }
  } catch (err) {
    for (const conn of upstreams) {
      try {
        conn.end()
      } catch {
        // ignore
      }
    }
    throw err
  }
}

export type SshSessionCallbacks = SessionCallbacks

export class SshSession implements RemoteSession {
  public readonly tabId: string
  public readonly protocol = 'ssh' as const
  public readonly config: SessionConfig

  private client: SshClient | null = null
  private upstreams: SshClient[] = []
  private channel: ClientChannel | null = null
  private tunnelManager: SshTunnelManager | null = null
  private keepaliveStringTimer: NodeJS.Timeout | null = null
  private readonly pipeline: TerminalPipeline
  private readonly callbacks: SessionCallbacks
  private closed = false
  private lastCols = 0
  private lastRows = 0

  constructor(tabId: string, config: SessionConfig, callbacks: SessionCallbacks) {
    this.tabId = tabId
    this.config = config
    this.callbacks = callbacks
    this.pipeline = new TerminalPipeline(config, {
      onData: callbacks.onData,
      onCwd: callbacks.onCwd,
      onTrace: callbacks.onTrace,
      onBell: callbacks.onBell,
      onZmodemDetect: callbacks.onZmodemDetect,
      sendRaw: (data) => this.writeRaw(typeof data === 'string' ? Buffer.from(data, 'utf8') : data),
      pauseSource: () => this.channel?.pause(),
      resumeSource: () => this.channel?.resume()
    })
  }

  getConnection(): SshClient {
    if (!this.client || this.closed) {
      throw new Error('SSH 会话尚未连接或已断开')
    }
    return this.client
  }

  isConnected(): boolean {
    return !!this.client && !this.closed
  }

  async connect(cols = 100, rows = 30): Promise<SessionConnectSummary> {
    const startTs = performance.now()
    this.callbacks.onStatus('connecting')
    this.pipeline.trace(
      'connect',
      `SSH 连接 ${this.config.username}@${this.config.host}:${this.config.port || 22} (设备模板=${this.config.deviceProfile || 'auto'})`
    )

    const { client, upstreams, usedLegacyAlgorithms, tcpLatencyMs } = await establishConnectionChain(
      this.config,
      (m) => this.pipeline.trace('ssh', m)
    )

    if (this.closed) {
      client.end()
      upstreams.forEach((u) => u.end())
      throw new Error('连接已取消')
    }

    this.client = client
    this.upstreams = upstreams

    tuneClientSocket(client)
    for (const upstream of upstreams) {
      tuneClientSocket(upstream)
    }

    client.on('error', (err) => {
      if (!this.closed) {
        this.pipeline.trace('ssh', `SSH 错误: ${err.message}`)
        this.callbacks.onStatus('error', err.message)
      }
    })

    client.on('close', () => {
      if (!this.closed) {
        this.disconnect()
      }
    })

    const initCols = Math.max(20, cols || 100)
    const initRows = Math.max(8, rows || 30)
    this.lastCols = initCols
    this.lastRows = initRows

    const termType = this.config.terminal?.termType || 'xterm-256color'
    const shellWindow = {
      term: termType,
      cols: initCols,
      rows: initRows
    }

    const shellOpts = {
      env: {
        TERM: termType,
        LANG: 'en_US.UTF-8',
        LC_CTYPE: 'en_US.UTF-8'
      }
    }

    const openShell = () =>
      new Promise<ClientChannel>((resolve, reject) => {
        ;(client as unknown as {
          shell: (
            w: Record<string, unknown>,
            o: Record<string, unknown>,
            cb: (err: Error | null, stream: ClientChannel) => void
          ) => void
        }).shell(shellWindow, shellOpts, (err, stream) => {
          if (err) reject(err)
          else resolve(stream)
        })
      })

    const shellStart = performance.now()
    try {
      this.channel = await openShell()
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      const cfg = (client as unknown as { config?: { allowAgentFwd?: boolean } }).config
      if (msg === 'Unable to request agent forwarding' && cfg?.allowAgentFwd) {
        cfg.allowAgentFwd = false
        this.channel = await openShell()
      } else {
        this.disconnect()
        throw err
      }
    }
    const shellMs = Math.round((performance.now() - shellStart) * 100) / 100
    this.pipeline.trace('ssh', `交互式 PTY Shell 就绪 (term=${termType}, ${shellMs}ms)`)

    // Start session logging if enabled
    let logFilePath: string | undefined
    if (this.config.logging?.enabled && this.config.logging?.autoStart !== false) {
      try {
        logFilePath = await this.pipeline.startLogging()
      } catch (err) {
        this.pipeline.trace('log', `日志启动失败: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    // Start configured SSH tunnels (-L / -R / -D) asynchronously or immediately
    let tunnels: SshTunnelRuntimeStatus[] = []
    if (this.config.sshTunnels?.some((r) => r.enabled !== false)) {
      this.tunnelManager = new SshTunnelManager(client, (m) => this.pipeline.trace('tunnel', m))
      tunnels = await this.tunnelManager.startRules(this.config.sshTunnels)
    }

    const onChunk = (chunk: Buffer) => this.pipeline.pushRaw(chunk)
    this.channel.on('data', onChunk)
    this.channel.stderr?.on('data', onChunk)
    this.channel.on('close', () => {
      this.pipeline.flushOutput()
      if (!this.closed) {
        this.disconnect()
      }
    })

    // Optional in-band keepalive string (vital for network/security devices with VTY idle-timeout)
    if (this.config.keepalive?.enabled !== false && this.config.keepalive?.sendString) {
      const sec = Math.max(5, this.config.keepalive.intervalSec ?? 30)
      const str = this.config.keepalive.sendString
        .replace(/\\r/g, '\r')
        .replace(/\\n/g, '\n')
        .replace(/\\0/g, '\0')
      this.keepaliveStringTimer = setInterval(() => {
        if (!this.channel || this.closed) return
        this.channel.write(this.pipeline.encodeString(str))
      }, sec * 1000)
    }

    const latencyMs = Math.round((performance.now() - startTs) * 100) / 100
    this.pipeline.trace(
      'connect',
      `SSH 会话连接完成，总耗时 ${latencyMs}ms (TCP ${tcpLatencyMs}ms · Shell ${shellMs}ms)`
    )
    this.callbacks.onStatus('connected')
    return { usedLegacyAlgorithms, latencyMs, tcpLatencyMs, logFilePath, tunnels }
  }

  write(data: string): void {
    if (!this.channel || this.closed || !data) return
    if (this.config.terminal?.localEcho === 'on') {
      this.callbacks.onData(data === '\r' ? '\r\n' : data)
    }
    const nl = this.config.terminal?.newlineMode
    let text = data
    if (nl === 'crlf' && data === '\r') text = '\r\n'
    else if (nl === 'lf' && data === '\r') text = '\n'
    this.channel.write(this.pipeline.encodeString(text))
  }

  writeRaw(buf: Buffer): void {
    if (!this.channel || this.closed || buf.length === 0) return
    this.channel.write(buf)
  }

  ackOutput(bytes: number): void {
    this.pipeline.ackOutput(bytes)
  }

  resize(cols: number, rows: number): void {
    if (!this.channel || this.closed) return
    const safeCols = Math.max(20, Math.floor(cols))
    const safeRows = Math.max(8, Math.floor(rows))
    if (safeCols === this.lastCols && safeRows === this.lastRows) return
    this.lastCols = safeCols
    this.lastRows = safeRows
    this.channel.setWindow(safeRows, safeCols, 0, 0)
  }

  getTraces(): ProtocolTraceEntry[] {
    return this.pipeline.getTraces()
  }

  getTunnels(): SshTunnelRuntimeStatus[] {
    return this.tunnelManager?.getStatuses() || []
  }

  async toggleLogging(enabled?: boolean): Promise<{ active: boolean; filePath?: string }> {
    const next = enabled ?? !this.pipeline.isLoggingActive()
    if (next) {
      const filePath = await this.pipeline.startLogging()
      return { active: true, filePath }
    }
    this.pipeline.stopLogging()
    return { active: false, filePath: this.pipeline.getLogFilePath() }
  }

  setRawInterceptor(fn: ((chunk: Buffer) => void) | null): void {
    this.pipeline.setRawInterceptor(fn)
  }

  trace(category: ProtocolTraceEntry['category'], message: string): void {
    this.pipeline.trace(category, message)
  }

  disconnect(): void {
    if (this.keepaliveStringTimer) {
      clearInterval(this.keepaliveStringTimer)
      this.keepaliveStringTimer = null
    }
    if (this.tunnelManager) {
      this.tunnelManager.close()
      this.tunnelManager = null
    }

    if (this.closed && !this.client && !this.upstreams.length) return
    const wasClosed = this.closed
    this.closed = true
    this.pipeline.dispose()

    try {
      this.channel?.end()
      this.channel?.destroy()
    } catch {
      // ignore
    }
    this.channel = null

    try {
      this.client?.end()
    } catch {
      // ignore
    }
    this.client = null

    for (const upstream of this.upstreams) {
      try {
        upstream.end()
      } catch {
        // ignore
      }
    }
    this.upstreams = []

    if (!wasClosed) {
      this.callbacks.onStatus('disconnected')
    }
  }
}

export async function testSshConnection(config: SessionConfig): Promise<TestConnectionResult> {
  const start = performance.now()
  try {
    const { client, upstreams, usedLegacyAlgorithms } = await establishConnectionChain(config)
    const latencyMs = Math.round((performance.now() - start) * 100) / 100
    try {
      client.end()
    } catch {
      // ignore
    }
    upstreams.forEach((u) => {
      try {
        u.end()
      } catch {
        // ignore
      }
    })
    return { ok: true, latencyMs, usedLegacyAlgorithms }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}
