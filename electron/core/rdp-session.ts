/**
 * High-Performance Windows Native RDP Session Engine (mstsc.exe hardware-accelerated).
 *
 * Pre-verifies TCP 3389 reachability with openFastSocket (<100ms LAN), writes an isolated
 * .rdp connection profile (resolution, fullscreen, multi-monitor, drive/clipboard/audio
 * redirection, RD Gateway), optionally provisions scoped Windows Credential Manager entry
 * via cmdkey, and tracks the mstsc.exe window lifecycle.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { openFastSocket } from './fast-socket'
import type { RemoteSession, SessionCallbacks, SessionConnectSummary } from './session-base'
import type {
  ProtocolTraceEntry,
  SessionConfig,
  SshTunnelRuntimeStatus,
  TestConnectionResult
} from '../../src/shared/types'

export class RdpSession implements RemoteSession {
  readonly tabId: string
  readonly protocol = 'rdp' as const

  private readonly config: SessionConfig
  private readonly callbacks: SessionCallbacks
  private readonly startTime = performance.now()
  private traces: ProtocolTraceEntry[] = []
  private child: ChildProcess | null = null
  private tempRdpPath: string | null = null
  private credTarget: string | null = null
  private closed = false

  constructor(tabId: string, config: SessionConfig, callbacks: SessionCallbacks) {
    this.tabId = tabId
    this.config = config
    this.callbacks = callbacks
  }

  trace(category: ProtocolTraceEntry['category'], message: string): void {
    const entry: ProtocolTraceEntry = {
      ts: Date.now(),
      elapsedMs: Math.round((performance.now() - this.startTime) * 100) / 100,
      category,
      message
    }
    this.traces.push(entry)
    this.callbacks.onTrace?.(entry)
  }

  async connect(): Promise<SessionConnectSummary> {
    const start = performance.now()
    this.callbacks.onStatus('connecting')

    if (process.platform !== 'win32') {
      throw new Error('原生 RDP 客户端启动目前仅支持 Windows 平台')
    }

    const host = this.config.host.trim()
    const port = this.config.port || 3389
    this.trace('connect', `检测 RDP 端口可达性 ${host}:${port}...`)

    const { socket, tcpLatencyMs, resolvedAddress } = await openFastSocket({
      host,
      port,
      timeoutMs: Math.min(this.config.readyTimeout ?? 6000, 6000)
    })
    socket.destroy()
    this.trace('rdp', `TCP 3389 握手探测成功 (${resolvedAddress}:${port}, ${tcpLatencyMs}ms)`)

    const rdp = this.config.rdp || {}
    const fullAddr = port === 3389 ? host : `${host}:${port}`
    const fullUser = rdp.domain ? `${rdp.domain}\\${this.config.username}` : this.config.username

    // Register temporary credential in Windows Credential Manager if password is supplied
    if (this.config.username && this.config.password) {
      const target = `TERMSRV/${host}`
      this.credTarget = target
      spawnSync('cmdkey.exe', [`/generic:${target}`, `/user:${fullUser}`, `/pass:${this.config.password}`], {
        windowsHide: true
      })
      this.trace('rdp', `已向 Windows 凭据管理器托管临时 RDP 凭据 (${target})`)
    }

    const audioModeNum = rdp.audioMode === 'none' ? 2 : rdp.audioMode === 'remote' ? 1 : 0
    const lines = [
      `full address:s:${fullAddr}`,
      `prompt for credentials:i:${this.config.password ? 0 : 1}`,
      `administrative session:i:0`,
      `screen mode id:i:${rdp.fullScreen ? 2 : 1}`,
      `use multimon:i:${rdp.multiMonitor ? 1 : 0}`,
      `desktopwidth:i:${rdp.width || 1440}`,
      `desktopheight:i:${rdp.height || 900}`,
      `session bpp:i:${rdp.colorDepth || 32}`,
      `compression:i:1`,
      `redirectclipboard:i:${rdp.redirectClipboard !== false ? 1 : 0}`,
      `drivestoredirect:s:${rdp.redirectDrives ? '*' : ''}`,
      `audiomode:i:${audioModeNum}`,
      `disable wallpaper:i:${rdp.disableWallpaper ? 1 : 0}`,
      `authentication level:i:2`,
      `enablecredsspsupport:i:1`
    ]
    if (fullUser) {
      lines.push(`username:s:${fullUser}`)
    }
    if (rdp.gatewayHost?.trim()) {
      lines.push(`gatewayhostname:s:${rdp.gatewayHost.trim()}`)
      lines.push(`gatewayusagemethod:i:1`)
      lines.push(`gatewaycredentialssource:i:4`)
    }

    const tmpDir = path.join(os.tmpdir(), 'jshell-rdp')
    await fs.mkdir(tmpDir, { recursive: true })
    const rdpPath = path.join(tmpDir, `${this.tabId}.rdp`)
    // mstsc prefers UTF-16LE with BOM or ASCII/UTF-8
    await fs.writeFile(rdpPath, '\ufeff' + lines.join('\r\n') + '\r\n', 'utf16le')
    this.tempRdpPath = rdpPath

    this.trace('rdp', `启动原生硬件加速 mstsc.exe (${fullAddr})`)
    const proc = spawn('mstsc.exe', [rdpPath], { windowsHide: false })
    this.child = proc

    proc.once('exit', () => {
      if (!this.closed) {
        this.trace('rdp', '远程桌面窗口已关闭')
        this.disconnect()
      }
    })
    proc.once('error', (err) => {
      if (!this.closed) {
        this.callbacks.onStatus('error', err.message)
      }
    })

    const latencyMs = Math.round((performance.now() - start) * 100) / 100
    this.callbacks.onStatus('connected')
    this.callbacks.onData(
      `\r\n\x1b[1;36m[JShell RDP]\x1b[0m 已启动 Windows 原生硬件加速远程桌面 → \x1b[1;32m${fullAddr}\x1b[0m (TCP ${tcpLatencyMs}ms)\r\n` +
        `  用户: ${fullUser || '(由远程桌面弹窗输入)'}\r\n` +
        `  显示: ${rdp.fullScreen ? '全屏' : `${rdp.width || 1440}x${rdp.height || 900}`}${rdp.multiMonitor ? ' (多显示器)' : ''}\r\n` +
        `  重定向: 剪贴板=${rdp.redirectClipboard !== false ? '开' : '关'} · 本地磁盘=${rdp.redirectDrives ? '开' : '关'}\r\n`
    )
    return { latencyMs, tcpLatencyMs }
  }

  write(): void {}
  writeRaw(): void {}
  ackOutput(): void {}
  resize(): void {}

  getTraces(): ProtocolTraceEntry[] {
    return [...this.traces]
  }

  getTunnels(): SshTunnelRuntimeStatus[] {
    return []
  }

  async toggleLogging(): Promise<{ active: boolean }> {
    return { active: false }
  }

  setRawInterceptor(): void {}

  disconnect(): void {
    const wasClosed = this.closed
    this.closed = true
    try {
      if (this.child && !this.child.killed) {
        this.child.kill()
      }
    } catch {
      // ignore
    }
    this.child = null
    if (this.tempRdpPath) {
      void fs.unlink(this.tempRdpPath).catch(() => {})
      this.tempRdpPath = null
    }
    if (this.credTarget) {
      try {
        spawnSync('cmdkey.exe', [`/delete:${this.credTarget}`], { windowsHide: true })
      } catch {
        // ignore
      }
      this.credTarget = null
    }
    if (!wasClosed) {
      this.callbacks.onStatus('disconnected')
    }
  }
}

export async function testRdpConnection(config: SessionConfig): Promise<TestConnectionResult> {
  const start = performance.now()
  try {
    const { socket } = await openFastSocket({
      host: config.host,
      port: config.port || 3389,
      timeoutMs: Math.min(config.readyTimeout ?? 6000, 6000)
    })
    const latencyMs = Math.round((performance.now() - start) * 100) / 100
    socket.destroy()
    return { ok: true, latencyMs }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
