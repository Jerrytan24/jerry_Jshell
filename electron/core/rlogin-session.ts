/**
 * High-Performance RFC 1282 Rlogin Session Engine.
 * Supports legacy Unix/Solaris/AIX/network appliances using Rlogin (default TCP 513):
 *   - Uses openFastSocket (zero-DNS IP literal path, DNS cache, TCP_NODELAY)
 *   - RFC 1282 handshake: \0<localUser>\0<remoteUser>\0<term>/<speed>\0 + 0x00 server ACK
 *   - In-band window resize notification (0xFF 0xFF 's' 's' + rows/cols BE)
 *   - Shared TerminalPipeline (0ms flush, Login Scripts, Highlighting, Logging, Tracing)
 */
import net from 'node:net'
import os from 'node:os'
import { openFastSocket } from './fast-socket'
import { TerminalPipeline } from './terminal-pipeline'
import type { RemoteSession, SessionCallbacks, SessionConnectSummary } from './session-base'
import type {
  ProtocolTraceEntry,
  SessionConfig,
  SshTunnelRuntimeStatus,
  TestConnectionResult
} from '../../src/shared/types'

export class RloginSession implements RemoteSession {
  readonly tabId: string
  readonly protocol = 'rlogin' as const

  private readonly config: SessionConfig
  private readonly callbacks: SessionCallbacks
  private readonly pipeline: TerminalPipeline
  private socket: net.Socket | null = null
  private keepaliveTimer: NodeJS.Timeout | null = null
  private closed = false
  private handshakeDone = false
  private cols = 100
  private rows = 30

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
      pauseSource: () => this.socket?.pause(),
      resumeSource: () => this.socket?.resume()
    })
  }

  async connect(cols = 100, rows = 30): Promise<SessionConnectSummary> {
    const start = performance.now()
    this.cols = Math.max(20, cols || 100)
    this.rows = Math.max(8, rows || 30)
    this.callbacks.onStatus('connecting')

    const port = this.config.port || 513
    this.pipeline.trace('connect', `Rlogin 连接 ${this.config.host}:${port}...`)

    const { socket, tcpLatencyMs, resolvedAddress } = await openFastSocket({
      host: this.config.host,
      port,
      timeoutMs: this.config.readyTimeout ?? 10000,
      proxy: this.config.proxy
    })

    if (this.closed) {
      socket.destroy()
      throw new Error('连接已取消')
    }

    this.socket = socket
    this.pipeline.trace('rlogin', `TCP 已建立 (${resolvedAddress}:${port}, ${tcpLatencyMs}ms, TCP_NODELAY=ON)`)

    // Send RFC 1282 startup string: \0 local-user \0 remote-user \0 term/speed \0
    const localUser = os.userInfo().username || this.config.username || 'user'
    const remoteUser = this.config.username || localUser
    const term = `${this.config.terminal?.termType || 'xterm-256color'}/38400`
    const handshakeBuf = Buffer.from(`\0${localUser}\0${remoteUser}\0${term}\0`, 'utf8')

    await new Promise<void>((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        reject(new Error('Rlogin 服务端握手超时'))
      }, Math.min(this.config.readyTimeout ?? 8000, 8000))

      const onInitial = (chunk: Buffer) => {
        if (settled || chunk.length === 0) return
        settled = true
        clearTimeout(timer)
        socket.removeListener('data', onInitial)
        if (chunk[0] === 0x00) {
          this.handshakeDone = true
          this.pipeline.trace('rlogin', `RFC 1282 握手确认成功 (user=${remoteUser}, term=${term})`)
          const remainder = chunk.subarray(1)
          if (remainder.length > 0) {
            this.pipeline.pushRaw(remainder)
          }
          resolve()
        } else {
          const errText = chunk.toString('utf8').trim() || 'Rlogin 服务端拒绝连接'
          reject(new Error(errText))
        }
      }

      socket.on('data', onInitial)
      socket.once('error', (err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(err)
      })
      socket.write(handshakeBuf)
    })

    if (this.closed) {
      socket.destroy()
      throw new Error('连接已取消')
    }

    let logFilePath: string | undefined
    if (this.config.logging?.enabled && this.config.logging?.autoStart !== false) {
      try {
        logFilePath = await this.pipeline.startLogging()
      } catch (err) {
        this.pipeline.trace('log', `日志启动失败: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    socket.on('data', (chunk) => this.pipeline.pushRaw(chunk))
    socket.on('error', (err) => {
      if (!this.closed) {
        this.pipeline.trace('rlogin', `连接错误: ${err.message}`)
        this.callbacks.onStatus('error', err.message)
      }
    })
    socket.on('close', () => {
      this.pipeline.flushOutput()
      if (!this.closed) this.disconnect()
    })

    this.sendWindowSize()
    this.startKeepalive()

    const latencyMs = Math.round((performance.now() - start) * 100) / 100
    this.pipeline.trace('connect', `Rlogin 会话就绪，总耗时 ${latencyMs}ms`)
    this.callbacks.onStatus('connected')
    return { latencyMs, tcpLatencyMs, logFilePath }
  }

  private startKeepalive(): void {
    const ka = this.config.keepalive
    if (!ka?.enabled || !ka.sendString) return
    const sec = Math.max(5, ka.intervalSec ?? 30)
    this.keepaliveTimer = setInterval(() => {
      if (!this.socket || this.closed) return
      const payload = ka.sendString!.replace(/\\r/g, '\r').replace(/\\n/g, '\n').replace(/\\0/g, '\0')
      this.socket.write(this.pipeline.encodeString(payload))
    }, sec * 1000)
  }

  private sendWindowSize(): void {
    if (!this.socket || !this.handshakeDone || this.closed) return
    // RFC 1282 window size escape: 0xFF 0xFF 's' 's' rows(2) cols(2) xpixel(2) ypixel(2)
    const frame = Buffer.alloc(12)
    frame[0] = 0xff
    frame[1] = 0xff
    frame[2] = 0x73 // 's'
    frame[3] = 0x73 // 's'
    frame.writeUInt16BE(this.rows, 4)
    frame.writeUInt16BE(this.cols, 6)
    frame.writeUInt16BE(0, 8)
    frame.writeUInt16BE(0, 10)
    this.socket.write(frame)
  }

  write(data: string): void {
    if (!this.socket || this.closed || !data) return
    this.socket.write(this.pipeline.encodeString(data))
  }

  writeRaw(buf: Buffer): void {
    if (!this.socket || this.closed || buf.length === 0) return
    this.socket.write(buf)
  }

  ackOutput(bytes: number): void {
    this.pipeline.ackOutput(bytes)
  }

  resize(cols: number, rows: number): void {
    const safeCols = Math.max(20, Math.floor(cols))
    const safeRows = Math.max(8, Math.floor(rows))
    if (safeCols === this.cols && safeRows === this.rows) return
    this.cols = safeCols
    this.rows = safeRows
    this.sendWindowSize()
  }

  getTraces(): ProtocolTraceEntry[] {
    return this.pipeline.getTraces()
  }

  getTunnels(): SshTunnelRuntimeStatus[] {
    return []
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
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer)
      this.keepaliveTimer = null
    }
    const wasClosed = this.closed
    this.closed = true
    this.pipeline.dispose()
    try {
      this.socket?.end()
      this.socket?.destroy()
    } catch {
      // ignore
    }
    this.socket = null
    if (!wasClosed) {
      this.callbacks.onStatus('disconnected')
    }
  }
}

export async function testRloginConnection(config: SessionConfig): Promise<TestConnectionResult> {
  const start = performance.now()
  try {
    const { socket } = await openFastSocket({
      host: config.host,
      port: config.port || 513,
      timeoutMs: Math.min(config.readyTimeout ?? 8000, 8000),
      proxy: config.proxy
    })
    const latencyMs = Math.round((performance.now() - start) * 100) / 100
    socket.destroy()
    return { ok: true, latencyMs }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
