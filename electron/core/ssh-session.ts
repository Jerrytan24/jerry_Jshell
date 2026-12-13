/**
 * Low-Latency SSH Session & Multi-Hop Connection Manager.
 * Core connection, algorithm fallback, proxy tunneling, jump-host forwarding,
 * and shell lifecycle adapted from electerm/src/app/server/session-ssh* (MIT License),
 * tuned for Xshell-grade sub-millisecond interactive responsiveness:
 *   - TCP_NODELAY & TCP keepalive enforced on every direct, proxy, and jump-host socket
 *   - StringDecoder UTF-8 fast path + guarded/deduplicated OSC 7 CWD detection
 *   - Adaptive 0ms immediate flush for interactive keystrokes + 4ms/64KB burst coalescing
 *   - Watermark backpressure flow control so massive output never stalls typing or Ctrl+C
 */
import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import iconv from 'iconv-lite'
import {
  canRetryWithLegacyAlgorithms,
  getDefaultAlgorithms,
  getLegacyAlgorithms
} from './ssh-algorithms'
import { openProxySocket } from './proxy-socket'
import type {
  AuthType,
  JumpHostConfig,
  ProxyConfig,
  SessionConfig,
  SessionStatus,
  TestConnectionResult
} from '../../src/shared/types'

// Import AFTER ssh-algorithms so DH crypto patch is active.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { Client } = require('@electerm/ssh2') as typeof import('ssh2')
import type { Client as SshClient, ClientChannel, ConnectConfig } from 'ssh2'

const UTF8_ALIASES = new Set(['utf-8', 'utf8', 'utf-8-strict'])

// High-throughput flood coalescing & flow-control thresholds
// Interactive output (<= 8KB) ALWAYS flushes synchronously with ZERO timer
// to avoid Windows' 15.6ms setTimeout timer granularity stall.
const INTERACTIVE_IMMEDIATE_BYTES = 8192
const MAX_BATCH_CHARS = 64 * 1024
const HIGH_WATERMARK_BYTES = 256 * 1024
const LOW_WATERMARK_BYTES = 64 * 1024

function openLowLatencyTcpSocket(
  host: string,
  port: number,
  timeout: number
): Promise<net.Socket> {
  return new Promise<net.Socket>((resolve, reject) => {
    let settled = false
    const socket = net.createConnection({
      host,
      port,
      noDelay: true,
      keepAlive: true,
      keepAliveInitialDelay: 15000
    })

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      socket.destroy()
      reject(new Error(`TCP 连接 ${host}:${port} 超时 (${Math.round(timeout / 1000)}s)`))
    }, timeout)

    socket.once('connect', () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.setNoDelay(true)
      socket.setKeepAlive(true, 15000)
      resolve(socket)
    })

    socket.once('error', (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      reject(err)
    })
  })
}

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
  options: {
    keepaliveInterval: number
    readyTimeout: number
    useLegacyAlgorithms: boolean
    sock?: NodeJS.ReadWriteStream
  }
): Promise<ConnectConfig> {
  const cfg: ConnectConfig = {
    username: creds.username,
    readyTimeout: options.readyTimeout,
    keepaliveInterval: options.keepaliveInterval,
    keepaliveCountMax: 4,
    tryKeyboard: true,
    algorithms: (options.useLegacyAlgorithms
      ? getLegacyAlgorithms()
      : getDefaultAlgorithms()) as ConnectConfig['algorithms']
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
  cfg: ConnectConfig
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
      // Enforce TCP_NODELAY before handshake completes as well
      tuneClientSocket(client)
    } catch (err) {
      fail(err instanceof Error ? err : new Error(String(err)))
    }
  })
}

async function connectEndpointWithRetry(
  creds: EndpointCredentials,
  params: {
    keepaliveInterval: number
    readyTimeout: number
    proxy?: ProxyConfig
    upstream?: SshClient
  }
): Promise<{ client: SshClient; usedLegacyAlgorithms: boolean }> {
  const attempt = async (useLegacyAlgorithms: boolean): Promise<SshClient> => {
    let sock: NodeJS.ReadWriteStream | undefined
    if (params.upstream) {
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
    } else if (params.proxy && params.proxy.type !== 'none') {
      sock = await openProxySocket(
        creds.host,
        creds.port || 22,
        params.proxy,
        params.readyTimeout
      )
    } else {
      // Open kernel TCP socket directly with noDelay: true before SSH handshake
      sock = await openLowLatencyTcpSocket(
        creds.host,
        creds.port || 22,
        params.readyTimeout
      )
    }

    try {
      const cfg = await buildConnectConfig(creds, {
        keepaliveInterval: params.keepaliveInterval,
        readyTimeout: params.readyTimeout,
        useLegacyAlgorithms,
        sock
      })
      return await connectSingleClient(creds, cfg)
    } catch (err) {
      if (sock && 'destroy' in sock && typeof sock.destroy === 'function') {
        sock.destroy()
      }
      throw err
    }
  }

  try {
    const client = await attempt(false)
    return { client, usedLegacyAlgorithms: false }
  } catch (err) {
    if (canRetryWithLegacyAlgorithms(err)) {
      const client = await attempt(true)
      return { client, usedLegacyAlgorithms: true }
    }
    throw err
  }
}

async function establishConnectionChain(config: SessionConfig): Promise<{
  client: SshClient
  upstreams: SshClient[]
  usedLegacyAlgorithms: boolean
}> {
  const keepaliveInterval = config.keepaliveInterval ?? 15000
  const readyTimeout = config.readyTimeout ?? 20000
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

  try {
    let currentClient: SshClient | undefined

    for (let i = 0; i < hops.length; i++) {
      const hop = hops[i]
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
        {
          keepaliveInterval,
          readyTimeout,
          proxy: i === 0 ? config.proxy : undefined,
          upstream: currentClient
        }
      )
      if (currentClient) upstreams.push(currentClient)
      currentClient = res.client
      usedLegacy = usedLegacy || res.usedLegacyAlgorithms
    }

    const finalRes = await connectEndpointWithRetry(target, {
      keepaliveInterval,
      readyTimeout,
      proxy: hops.length === 0 ? config.proxy : undefined,
      upstream: currentClient
    })
    if (currentClient) upstreams.push(currentClient)
    usedLegacy = usedLegacy || finalRes.usedLegacyAlgorithms

    return {
      client: finalRes.client,
      upstreams,
      usedLegacyAlgorithms: usedLegacy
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

export interface SshSessionCallbacks {
  onData: (data: string) => void
  onStatus: (status: SessionStatus, error?: string) => void
  onCwd?: (cwd: string) => void
}

// Detect OSC 7 working directory escape sequence: ESC ] 7 ; file://host/path BEL/ST
const OSC7_REGEX = /\x1b\]7;file:\/\/[^/]*(\/[^\x07\x1b]*)(?:\x07|\x1b\\)/g

export class SshSession {
  public readonly tabId: string
  public readonly config: SessionConfig
  private client: SshClient | null = null
  private upstreams: SshClient[] = []
  private channel: ClientChannel | null = null
  private callbacks: SshSessionCallbacks
  private closed = false
  private encode: string
  private isUtf8: boolean
  private decoder = new StringDecoder('utf8')
  private lastCwd = ''

  // Adaptive output pipeline state (uses setImmediate only for massive floods, never 15.6ms Windows setTimeout)
  private pendingOutput = ''
  private flushImmediate: NodeJS.Immediate | null = null
  private unackedBytes = 0
  private channelPaused = false
  private lastCols = 0
  private lastRows = 0

  constructor(tabId: string, config: SessionConfig, callbacks: SshSessionCallbacks) {
    this.tabId = tabId
    this.config = config
    this.callbacks = callbacks
    this.encode = (config.encode || 'utf-8').toLowerCase()
    this.isUtf8 = UTF8_ALIASES.has(this.encode)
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

  private flushOutput(): void {
    if (this.flushImmediate) {
      clearImmediate(this.flushImmediate)
      this.flushImmediate = null
    }
    if (!this.pendingOutput || this.closed) return
    const batch = this.pendingOutput
    this.pendingOutput = ''

    this.unackedBytes += batch.length
    if (this.unackedBytes >= HIGH_WATERMARK_BYTES && !this.channelPaused && this.channel) {
      this.channelPaused = true
      this.channel.pause()
    }

    this.callbacks.onData(batch)
  }

  ackOutput(bytes: number): void {
    if (this.closed || bytes <= 0) return
    this.unackedBytes = Math.max(0, this.unackedBytes - bytes)
    if (this.channelPaused && this.unackedBytes <= LOW_WATERMARK_BYTES && this.channel) {
      this.channelPaused = false
      this.channel.resume()
    }
  }

  async connect(
    cols = 100,
    rows = 30
  ): Promise<{ usedLegacyAlgorithms: boolean; latencyMs: number }> {
    const startTs = Date.now()
    this.callbacks.onStatus('connecting')

    const { client, upstreams, usedLegacyAlgorithms } = await establishConnectionChain(
      this.config
    )

    if (this.closed) {
      client.end()
      upstreams.forEach((u) => u.end())
      throw new Error('连接已取消')
    }

    this.client = client
    this.upstreams = upstreams

    // Ensure TCP_NODELAY on every socket in the chain (direct + jump hosts)
    tuneClientSocket(client)
    for (const upstream of upstreams) {
      tuneClientSocket(upstream)
    }

    client.on('error', (err) => {
      if (!this.closed) {
        this.callbacks.onStatus('error', err.message)
      }
    })

    client.on('close', () => {
      if (!this.closed) {
        this.closed = true
        this.callbacks.onStatus('disconnected')
      }
    })

    const initCols = Math.max(20, cols || 100)
    const initRows = Math.max(8, rows || 30)
    this.lastCols = initCols
    this.lastRows = initRows

    const shellWindow = {
      term: 'xterm-256color',
      cols: initCols,
      rows: initRows
    }

    const shellOpts = {
      env: {
        TERM: 'xterm-256color',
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

    const handleOutput = (chunk: Buffer) => {
      if (this.closed || chunk.length === 0) return

      const text = this.isUtf8
        ? this.decoder.write(chunk)
        : iconv.decode(chunk, this.encode)

      if (!text) return

      // Fast O(1) guard: skip regex entirely for 99.99% of terminal packets
      if (this.callbacks.onCwd && text.includes('\x1b]7;')) {
        OSC7_REGEX.lastIndex = 0
        let match: RegExpExecArray | null
        while ((match = OSC7_REGEX.exec(text)) !== null) {
          try {
            const decodedPath = decodeURIComponent(match[1])
            if (decodedPath && decodedPath !== this.lastCwd) {
              this.lastCwd = decodedPath
              this.callbacks.onCwd(decodedPath)
            }
          } catch {
            // ignore malformed URI
          }
        }
      }

      // Zero-timer interactive fast path: flush EVERY interactive chunk immediately (0ms).
      // Never use Windows setTimeout (15.6ms OS tick granularity) on terminal output.
      if (!this.pendingOutput && text.length <= INTERACTIVE_IMMEDIATE_BYTES) {
        this.unackedBytes += text.length
        if (this.unackedBytes >= HIGH_WATERMARK_BYTES && !this.channelPaused && this.channel) {
          this.channelPaused = true
          this.channel.pause()
        }
        this.callbacks.onData(text)
        return
      }

      // Large burst coalescing via setImmediate (same tick cycle, <1ms)
      this.pendingOutput += text
      if (this.pendingOutput.length >= MAX_BATCH_CHARS) {
        this.flushOutput()
      } else if (!this.flushImmediate) {
        this.flushImmediate = setImmediate(() => this.flushOutput())
      }
    }

    this.channel.on('data', handleOutput)
    this.channel.stderr?.on('data', handleOutput)
    this.channel.on('close', () => {
      this.flushOutput()
      if (!this.closed) {
        this.disconnect()
      }
    })

    const latencyMs = Date.now() - startTs
    this.callbacks.onStatus('connected')
    return { usedLegacyAlgorithms, latencyMs }
  }

  write(data: string): void {
    if (!this.channel || this.closed || !data) return
    if (this.isUtf8) {
      this.channel.write(Buffer.from(data, 'utf8'))
      return
    }
    try {
      this.channel.write(iconv.encode(data, this.encode))
    } catch {
      this.channel.write(Buffer.from(data, 'utf8'))
    }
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

  disconnect(): void {
    if (this.flushImmediate) {
      clearImmediate(this.flushImmediate)
      this.flushImmediate = null
    }
    this.pendingOutput = ''
    this.unackedBytes = 0
    this.channelPaused = false

    if (this.closed && !this.client && !this.upstreams.length) return
    const wasClosed = this.closed
    this.closed = true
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
  const start = Date.now()
  try {
    const { client, upstreams, usedLegacyAlgorithms } = await establishConnectionChain(config)
    const latencyMs = Date.now() - start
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
