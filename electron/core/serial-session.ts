/**
 * High-Performance Native Serial / Console Session Engine (RS-232 / USB-to-RJ45 Console).
 * Designed for direct Console management of Cisco/Huawei/H3C/Juniper/Sangfor/Hillstone switches,
 * routers, and security appliances, including BootROM X/YMODEM firmware flashing.
 *
 * Uses serialport N-API prebuilt native bindings for sub-millisecond kernel I/O with zero C++ compilation.
 */
import type { SerialPort as SerialPortClass } from 'serialport'
import { TerminalPipeline } from './terminal-pipeline'
import type { RemoteSession, SessionCallbacks, SessionConnectSummary } from './session-base'
import type {
  ProtocolTraceEntry,
  SerialPortInfo,
  SessionConfig,
  SshTunnelRuntimeStatus,
  TestConnectionResult
} from '../../src/shared/types'

let cachedSerialModule: typeof import('serialport') | null = null

function loadSerialPort(): typeof import('serialport') {
  if (!cachedSerialModule) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    cachedSerialModule = require('serialport') as typeof import('serialport')
  }
  return cachedSerialModule
}

export async function listSerialPorts(): Promise<SerialPortInfo[]> {
  try {
    const { SerialPort } = loadSerialPort()
    const list = await SerialPort.list()
    return list.map((p) => ({
      path: p.path,
      manufacturer: p.manufacturer || undefined,
      friendlyName: (p as unknown as { friendlyName?: string }).friendlyName || p.pnpId || p.path,
      serialNumber: p.serialNumber || undefined,
      vendorId: p.vendorId || undefined,
      productId: p.productId || undefined
    }))
  } catch {
    return []
  }
}

export class SerialSession implements RemoteSession {
  readonly tabId: string
  readonly protocol = 'serial' as const

  private readonly config: SessionConfig
  private readonly callbacks: SessionCallbacks
  private readonly pipeline: TerminalPipeline
  private port: SerialPortClass | null = null
  private keepaliveTimer: NodeJS.Timeout | null = null
  private closed = false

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
      pauseSource: () => this.port?.pause(),
      resumeSource: () => this.port?.resume()
    })
  }

  async connect(): Promise<SessionConnectSummary> {
    const start = performance.now()
    this.callbacks.onStatus('connecting')

    const serialCfg = this.config.serial || {
      portPath: this.config.host || 'COM1',
      baudRate: 9600,
      dataBits: 8 as const,
      stopBits: 1 as const,
      parity: 'none' as const,
      flowControl: 'none' as const
    }

    const portPath = serialCfg.portPath || this.config.host
    if (!portPath) {
      throw new Error('请先选择串口设备（例如 COM3）')
    }

    const { SerialPort } = loadSerialPort()
    this.pipeline.trace(
      'serial',
      `正在打开串口 ${portPath} (${serialCfg.baudRate} ${serialCfg.dataBits}${serialCfg.parity[0].toUpperCase()}${serialCfg.stopBits}, 流控=${serialCfg.flowControl})`
    )

    const sp = new SerialPort({
      path: portPath,
      baudRate: Number(serialCfg.baudRate) || 9600,
      dataBits: serialCfg.dataBits || 8,
      stopBits: serialCfg.stopBits || 1,
      parity: serialCfg.parity || 'none',
      rtscts: serialCfg.flowControl === 'rtscts',
      xon: serialCfg.flowControl === 'xonxoff',
      xoff: serialCfg.flowControl === 'xonxoff',
      autoOpen: false
    })

    await new Promise<void>((resolve, reject) => {
      sp.open((err) => {
        if (err) reject(err)
        else resolve()
      })
    })

    if (this.closed) {
      sp.close()
      throw new Error('连接已取消')
    }

    this.port = sp

    let logFilePath: string | undefined
    if (this.config.logging?.enabled && this.config.logging?.autoStart !== false) {
      try {
        logFilePath = await this.pipeline.startLogging()
      } catch (err) {
        this.pipeline.trace('log', `日志启动失败: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    sp.on('data', (chunk: Buffer) => this.pipeline.pushRaw(chunk))
    sp.on('error', (err) => {
      if (!this.closed) {
        this.pipeline.trace('serial', `串口错误: ${err.message}`)
        this.callbacks.onStatus('error', err.message)
      }
    })
    sp.on('close', () => {
      this.pipeline.flushOutput()
      if (!this.closed) this.disconnect()
    })

    this.startKeepalive()

    const latencyMs = Math.round((performance.now() - start) * 100) / 100
    this.pipeline.trace('connect', `串口 ${portPath} 打开成功，耗时 ${latencyMs}ms`)
    this.callbacks.onStatus('connected')
    return { latencyMs, logFilePath }
  }

  private startKeepalive(): void {
    const ka = this.config.keepalive
    if (!ka?.enabled || !ka.sendString) return
    const sec = Math.max(5, ka.intervalSec ?? 30)
    this.keepaliveTimer = setInterval(() => {
      if (!this.port || this.closed) return
      const payload = ka.sendString!.replace(/\\r/g, '\r').replace(/\\n/g, '\n').replace(/\\0/g, '\0')
      this.port.write(this.pipeline.encodeString(payload))
    }, sec * 1000)
  }

  write(data: string): void {
    if (!this.port || this.closed || !data) return
    if (this.config.terminal?.localEcho === 'on') {
      this.callbacks.onData(data === '\r' ? '\r\n' : data)
    }
    const nl = this.config.terminal?.newlineMode
    let text = data
    if (nl === 'crlf' && data === '\r') text = '\r\n'
    else if (nl === 'lf' && data === '\r') text = '\n'
    this.port.write(this.pipeline.encodeString(text))
  }

  writeRaw(buf: Buffer): void {
    if (!this.port || this.closed || buf.length === 0) return
    this.port.write(buf)
  }

  ackOutput(bytes: number): void {
    this.pipeline.ackOutput(bytes)
  }

  resize(): void {
    // Serial console has no out-of-band resize protocol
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
      if (this.port?.isOpen) {
        this.port.close()
      }
    } catch {
      // ignore
    }
    this.port = null
    if (!wasClosed) {
      this.callbacks.onStatus('disconnected')
    }
  }
}

export async function testSerialConnection(config: SessionConfig): Promise<TestConnectionResult> {
  const start = performance.now()
  try {
    const ports = await listSerialPorts()
    const target = config.serial?.portPath || config.host
    const found = ports.find((p) => p.path.toLowerCase() === target.toLowerCase())
    if (!found) {
      return {
        ok: false,
        error: `未检测到串口 ${target}（当前可用: ${ports.map((p) => p.path).join(', ') || '无'}）`
      }
    }
    return { ok: true, latencyMs: Math.round((performance.now() - start) * 100) / 100 }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
