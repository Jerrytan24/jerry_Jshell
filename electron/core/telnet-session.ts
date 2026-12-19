/**
 * High-Performance RFC 854 / 855 / 1073 / 1091 Telnet Session Engine.
 * Built for switches, routers, firewalls, and OOB consoles (Cisco, Huawei, H3C, Ruijie, Juniper).
 *
 * Optimizations for <100ms connect & sub-ms keystroke response:
 *   - Uses openFastSocket (zero-DNS IP literal path, DNS cache, IPv4-first, TCP_NODELAY)
 *   - Single-pass binary IAC state machine (zero string regex overhead)
 *   - Immediate negotiation of SGA (Suppress Go Ahead), ECHO, TTYPE, and NAWS (window size)
 *   - Built-in Login Prompt & Expect/Send automation, Keyword Highlighting, Logging, Tracing, X/Y/ZMODEM
 */
import net from 'node:net'
import { openFastSocket } from './fast-socket'
import { TerminalPipeline } from './terminal-pipeline'
import type { RemoteSession, SessionCallbacks, SessionConnectSummary } from './session-base'
import type {
  ProtocolTraceEntry,
  SessionConfig,
  SshTunnelRuntimeStatus,
  TestConnectionResult
} from '../../src/shared/types'

// Telnet commands (RFC 854)
const IAC = 255
const DONT = 254
const DO = 253
const WONT = 252
const WILL = 251
const SB = 250
const NOP = 241
const SE = 240

// Telnet options
const OPT_BINARY = 0
const OPT_ECHO = 1
const OPT_SGA = 3
const OPT_TTYPE = 24
const OPT_NAWS = 31

const OPT_NAMES: Record<number, string> = {
  [OPT_BINARY]: 'BINARY',
  [OPT_ECHO]: 'ECHO',
  [OPT_SGA]: 'SGA',
  [OPT_TTYPE]: 'TTYPE',
  [OPT_NAWS]: 'NAWS'
}

export class TelnetSession implements RemoteSession {
  readonly tabId: string
  readonly protocol = 'telnet' as const

  private readonly config: SessionConfig
  private readonly callbacks: SessionCallbacks
  private readonly pipeline: TerminalPipeline
  private socket: net.Socket | null = null
  private keepaliveTimer: NodeJS.Timeout | null = null
  private closed = false

  private cols = 100
  private rows = 30
  private nawsEnabled = false
  private remoteEcho = false

  // IAC binary parser state
  private iacState: 'data' | 'iac' | 'cmd' | 'sb' | 'sb_iac' = 'data'
  private iacCmd = 0
  private sbBuf: number[] = []
  private rawPassthrough = false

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

    const port = this.config.port || 23
    this.pipeline.trace('connect', `Telnet 连接 ${this.config.host}:${port}...`)

    const { socket, tcpLatencyMs, resolvedAddress, dnsCached } = await openFastSocket({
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
    this.pipeline.trace(
      'telnet',
      `TCP 已建立 (${resolvedAddress}:${port}, ${tcpLatencyMs}ms, DNS${dnsCached ? '命中缓存' : '实时解析'}, TCP_NODELAY=ON)`
    )

    let logFilePath: string | undefined
    if (this.config.logging?.enabled && this.config.logging?.autoStart !== false) {
      try {
        logFilePath = await this.pipeline.startLogging()
      } catch (err) {
        this.pipeline.trace('log', `日志启动失败: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    socket.on('data', (chunk) => this.handleChunk(chunk))
    socket.on('error', (err) => {
      if (!this.closed) {
        this.pipeline.trace('telnet', `连接错误: ${err.message}`)
        this.callbacks.onStatus('error', err.message)
      }
    })
    socket.on('close', () => {
      this.pipeline.flushOutput()
      if (!this.closed) {
        this.disconnect()
      }
    })

    // Proactively offer SGA, NAWS, TTYPE for low-latency character-at-a-time network CLI
    socket.write(
      Buffer.from([
        IAC, WILL, OPT_SGA,
        IAC, DO, OPT_SGA,
        IAC, WILL, OPT_NAWS,
        IAC, WILL, OPT_TTYPE
      ])
    )

    this.startKeepalive()

    const latencyMs = Math.round((performance.now() - start) * 100) / 100
    this.pipeline.trace('connect', `Telnet 会话就绪，总耗时 ${latencyMs}ms`)
    this.callbacks.onStatus('connected')
    return { latencyMs, tcpLatencyMs, logFilePath }
  }

  private startKeepalive(): void {
    const ka = this.config.keepalive
    if (ka?.enabled === false) return
    const sec = Math.max(5, ka?.intervalSec ?? Math.round((this.config.keepaliveInterval ?? 30000) / 1000))
    this.keepaliveTimer = setInterval(() => {
      if (!this.socket || this.closed) return
      if (ka?.sendString) {
        const payload = ka.sendString.replace(/\\r/g, '\r').replace(/\\n/g, '\n').replace(/\\0/g, '\0')
        this.socket.write(this.pipeline.encodeString(payload))
      } else {
        this.socket.write(Buffer.from([IAC, NOP]))
      }
    }, sec * 1000)
  }

  private handleChunk(chunk: Buffer): void {
    if (this.closed || chunk.length === 0) return

    // During binary X/Y/ZMODEM transfer, pass raw bytes directly to modem engine
    if (this.rawPassthrough) {
      this.pipeline.pushRaw(chunk)
      return
    }

    // Fast path: if no IAC (0xFF) byte exists and parser is in data state, skip byte loop!
    if (this.iacState === 'data' && !chunk.includes(IAC)) {
      this.pipeline.pushRaw(chunk)
      return
    }

    const out: number[] = []
    for (let i = 0; i < chunk.length; i++) {
      const b = chunk[i]
      switch (this.iacState) {
        case 'data':
          if (b === IAC) {
            this.iacState = 'iac'
          } else {
            out.push(b)
          }
          break
        case 'iac':
          if (b === IAC) {
            out.push(IAC)
            this.iacState = 'data'
          } else if (b === WILL || b === WONT || b === DO || b === DONT) {
            this.iacCmd = b
            this.iacState = 'cmd'
          } else if (b === SB) {
            this.sbBuf = []
            this.iacState = 'sb'
          } else {
            // NOP / GA / AYT etc.
            this.iacState = 'data'
          }
          break
        case 'cmd':
          this.handleNegotiation(this.iacCmd, b)
          this.iacState = 'data'
          break
        case 'sb':
          if (b === IAC) {
            this.iacState = 'sb_iac'
          } else {
            this.sbBuf.push(b)
          }
          break
        case 'sb_iac':
          if (b === SE) {
            this.handleSubnegotiation(this.sbBuf)
            this.sbBuf = []
            this.iacState = 'data'
          } else if (b === IAC) {
            this.sbBuf.push(IAC)
            this.iacState = 'sb'
          } else {
            this.iacState = 'data'
          }
          break
      }
    }

    if (out.length > 0) {
      this.pipeline.pushRaw(Buffer.from(out))
    }
  }

  private handleNegotiation(cmd: number, opt: number): void {
    if (!this.socket || this.closed) return
    const optName = OPT_NAMES[opt] || `OPT(${opt})`

    if (cmd === DO) {
      if (opt === OPT_SGA || opt === OPT_BINARY || opt === OPT_TTYPE) {
        this.socket.write(Buffer.from([IAC, WILL, opt]))
        this.pipeline.trace('telnet', `协商 DO ${optName} → WILL ${optName}`)
      } else if (opt === OPT_NAWS) {
        this.nawsEnabled = true
        this.socket.write(Buffer.from([IAC, WILL, OPT_NAWS]))
        this.sendNaws()
        this.pipeline.trace('telnet', `协商 DO NAWS → WILL NAWS (${this.cols}x${this.rows})`)
      } else {
        this.socket.write(Buffer.from([IAC, WONT, opt]))
      }
    } else if (cmd === WILL) {
      if (opt === OPT_ECHO) {
        this.remoteEcho = true
        this.socket.write(Buffer.from([IAC, DO, OPT_ECHO]))
        this.pipeline.trace('telnet', '协商 WILL ECHO → DO ECHO (远端回显)')
      } else if (opt === OPT_SGA || opt === OPT_BINARY) {
        this.socket.write(Buffer.from([IAC, DO, opt]))
      } else {
        this.socket.write(Buffer.from([IAC, DONT, opt]))
      }
    } else if (cmd === WONT && opt === OPT_ECHO) {
      this.remoteEcho = false
    }
  }

  private handleSubnegotiation(sb: number[]): void {
    if (!this.socket || this.closed || sb.length < 2) return
    // TTYPE SEND (1) -> TTYPE IS (0) <termType>
    if (sb[0] === OPT_TTYPE && sb[1] === 1) {
      const term = this.config.terminal?.termType || 'xterm-256color'
      const termBytes = Buffer.from(term, 'ascii')
      const reply = Buffer.concat([
        Buffer.from([IAC, SB, OPT_TTYPE, 0]),
        termBytes,
        Buffer.from([IAC, SE])
      ])
      this.socket.write(reply)
      this.pipeline.trace('telnet', `回复终端类型 TTYPE IS ${term}`)
    }
  }

  private sendNaws(): void {
    if (!this.socket || this.closed) return
    const payload = Buffer.alloc(4)
    payload.writeUInt16BE(this.cols, 0)
    payload.writeUInt16BE(this.rows, 2)
    // Escape any 0xFF byte inside NAWS payload
    const escaped: number[] = [IAC, SB, OPT_NAWS]
    for (const byte of payload) {
      escaped.push(byte)
      if (byte === IAC) escaped.push(IAC)
    }
    escaped.push(IAC, SE)
    this.socket.write(Buffer.from(escaped))
  }

  write(data: string): void {
    if (!this.socket || this.closed || !data) return
    // Handle local echo mode (auto echoes only when remote server didn't claim WILL ECHO)
    const echoMode = this.config.terminal?.localEcho || 'auto'
    if (echoMode === 'on' || (echoMode === 'auto' && !this.remoteEcho)) {
      this.callbacks.onData(data === '\r' ? '\r\n' : data)
    }
    // Map newline if configured (Telnet NVT default is \r\n for Enter on older devices)
    const nl = this.config.terminal?.newlineMode
    let text = data
    if (nl === 'crlf' && data === '\r') text = '\r\n'
    else if (nl === 'lf' && data === '\r') text = '\n'

    const raw = this.pipeline.encodeString(text)
    this.writeRaw(raw)
  }

  writeRaw(buf: Buffer): void {
    if (!this.socket || this.closed || buf.length === 0) return
    if (this.rawPassthrough || !buf.includes(IAC)) {
      this.socket.write(buf)
      return
    }
    // Escape literal 0xFF as 0xFF 0xFF per RFC 854
    const out: number[] = []
    for (const b of buf) {
      out.push(b)
      if (b === IAC) out.push(IAC)
    }
    this.socket.write(Buffer.from(out))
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
    if (this.nawsEnabled) {
      this.sendNaws()
    }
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
    this.rawPassthrough = Boolean(fn)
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

export async function testTelnetConnection(config: SessionConfig): Promise<TestConnectionResult> {
  const start = performance.now()
  try {
    const { socket } = await openFastSocket({
      host: config.host,
      port: config.port || 23,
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
