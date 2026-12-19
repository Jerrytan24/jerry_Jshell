/**
 * High-Performance Shared Terminal Processing Pipeline (SSH / Telnet / Rlogin / Serial).
 *
 * Implements Xshell-class capabilities with sub-millisecond overhead:
 *   - 0ms zero-timer interactive flush (<=8KB) + setImmediate burst coalescing + 256KB watermark flow control
 *   - Expect / Send Login Scripts & Login Prompts state machine (for Cisco/Huawei/H3C/Hillstone/Sangfor)
 *   - Single-pass ANSI-safe Keyword Highlighting (network/security ops, linux ops, custom rules)
 *   - Async non-blocking Session Logger (timestamp, ANSI strip, custom path template)
 *   - Ring-buffered Protocol Tracer (ms-precision diagnostics)
 *   - Inline ZMODEM auto-trigger detector (**\x18B00 / **\x18B01) & raw binary modem takeover hook
 */
import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import iconv from 'iconv-lite'
import type {
  HighlightRule,
  LoginPromptConfig,
  LoginScriptRule,
  ProtocolTraceEntry,
  SessionConfig
} from '../../src/shared/types'

const UTF8_ALIASES = new Set(['utf-8', 'utf8', 'utf-8-strict'])
const INTERACTIVE_IMMEDIATE_BYTES = 8192
const MAX_BATCH_CHARS = 64 * 1024
const HIGH_WATERMARK_BYTES = 256 * 1024
const LOW_WATERMARK_BYTES = 64 * 1024
const MAX_TRACE_ENTRIES = 500

// eslint-disable-next-line no-control-regex
const ANSI_STRIP_REGEX = /\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-?]*[ -/]*[@-~]|[@-Z\\-_])/g
// eslint-disable-next-line no-control-regex
const OSC7_REGEX = /\x1b\]7;file:\/\/[^/]*(\/[^\x07\x1b]*)(?:\x07|\x1b\\)/g

// ZMODEM header signatures: "**\x18B00" (ZRQINIT -> remote sz sending file to us)
// or "**\x18B01" (ZRINIT -> remote rz waiting to receive file from us)
const ZMODEM_SZ_MARKER = Buffer.from([0x2a, 0x2a, 0x18, 0x42, 0x30, 0x30])
const ZMODEM_RZ_MARKER = Buffer.from([0x2a, 0x2a, 0x18, 0x42, 0x30, 0x31])

export function stripAnsi(text: string): string {
  return text.replace(ANSI_STRIP_REGEX, '')
}

// Built-in Xshell-style Keyword Highlighting Presets
const NETWORK_SECURITY_HIGHLIGHTS: HighlightRule[] = [
  {
    id: 'net-err',
    pattern: '\\b(DOWN|ERROR|FAIL(?:ED)?|DENY|DENIED|DROP(?:PED)?|BLOCK(?:ED)?|CRITICAL|ALERT|ALARM|REJECT|SHUTDOWN|CRC|ERR-DISABLED|INVALID)\\b',
    isRegex: true,
    color: '\x1b[1;31m',
    enabled: true
  },
  {
    id: 'net-warn',
    pattern: '\\b(WARN(?:ING)?|TIMEOUT|RETRY|STANDBY|PENDING|DEGRADED|HALF-DUPLEX|CONGESTION)\\b',
    isRegex: true,
    color: '\x1b[1;33m',
    enabled: true
  },
  {
    id: 'net-ok',
    pattern: '\\b(UP|OK|SUCCESS|ESTABLISHED|FULL|ACTIVE|PERMIT|ALLOW(?:ED)?|CONNECTED|READY|ONLINE|PASS(?:ED)?)\\b',
    isRegex: true,
    color: '\x1b[1;32m',
    enabled: true
  },
  {
    id: 'net-ip-if',
    pattern: '(?:\\b(?:\\d{1,3}\\.){3}\\d{1,3}(?:/\\d{1,2})?\\b|\\b(?:GigabitEthernet|Ten-?GigabitEthernet|FastEthernet|Ethernet|XGigabitEthernet|Eth-Trunk|Port-channel|Vlanif|Vlan|LoopBack|Tunnel|ge-|xe-|et-)\\d+(?:/\\d+)*(?:\\.\\d+)?\\b)',
    isRegex: true,
    color: '\x1b[36m',
    enabled: true
  }
]

const LINUX_OPS_HIGHLIGHTS: HighlightRule[] = [
  {
    id: 'lnx-err',
    pattern: '\\b(ERROR|FATAL|PANIC|EXCEPTION|SEGFAULT|OOM|KILLED|FAILED|REFUSED|TIMEOUT)\\b',
    isRegex: true,
    color: '\x1b[1;31m',
    enabled: true
  },
  {
    id: 'lnx-warn',
    pattern: '\\b(WARN|WARNING|DEPRECATED|RETRYING)\\b',
    isRegex: true,
    color: '\x1b[1;33m',
    enabled: true
  },
  {
    id: 'lnx-ok',
    pattern: '\\b(INFO|OK|RUNNING|ACTIVE|LISTEN|CONNECTED|HEALTHY|200|201)\\b',
    isRegex: true,
    color: '\x1b[1;32m',
    enabled: true
  },
  {
    id: 'lnx-ip',
    pattern: '\\b(?:\\d{1,3}\\.){3}\\d{1,3}(?::\\d{1,5})?\\b',
    isRegex: true,
    color: '\x1b[36m',
    enabled: true
  }
]

interface CompiledHighlight {
  regex: RegExp
  ansi: string
}

function colorTokenToAnsi(color: string, bold?: boolean): string {
  if (color.startsWith('\x1b[')) return color
  // Convert #rrggbb to 24-bit truecolor ANSI
  const hex = color.replace(/^#/, '')
  if (/^[0-9a-fA-F]{6}$/.test(hex)) {
    const r = parseInt(hex.slice(0, 2), 16)
    const g = parseInt(hex.slice(2, 4), 16)
    const b = parseInt(hex.slice(4, 6), 16)
    return `\x1b[${bold ? '1;' : ''}38;2;${r};${g};${b}m`
  }
  return bold ? '\x1b[1;36m' : '\x1b[36m'
}

export function compileHighlightRules(config: SessionConfig): CompiledHighlight[] {
  const preset = config.appearance?.highlightPreset || 'none'
  let rules: HighlightRule[] = []
  if (preset === 'network-security') {
    rules = NETWORK_SECURITY_HIGHLIGHTS
  } else if (preset === 'linux-ops') {
    rules = LINUX_OPS_HIGHLIGHTS
  } else if (preset === 'custom') {
    rules = config.appearance?.customHighlights || []
  }

  const compiled: CompiledHighlight[] = []
  for (const r of rules) {
    if (r.enabled === false || !r.pattern) continue
    try {
      const source = r.isRegex
        ? r.pattern
        : r.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      compiled.push({
        regex: new RegExp(source, 'gi'),
        ansi: colorTokenToAnsi(r.color, r.bold)
      })
    } catch {
      // ignore invalid user regex
    }
  }
  return compiled
}

/**
 * Applies keyword highlighting ONLY to plain text segments outside ANSI CSI/OSC sequences,
 * preventing corruption of remote terminal colors or cursor movement commands.
 */
export function applyKeywordHighlights(text: string, rules: CompiledHighlight[]): string {
  if (!rules.length || !text) return text
  // Fast split preserving ANSI escape sequences in odd indices
  // eslint-disable-next-line no-control-regex
  const parts = text.split(/(\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-?]*[ -/]*[@-~]|[@-Z\\-_]))/g)
  for (let i = 0; i < parts.length; i += 2) {
    let seg = parts[i]
    if (!seg) continue
    for (const rule of rules) {
      rule.regex.lastIndex = 0
      seg = seg.replace(rule.regex, (m) => `${rule.ansi}${m}\x1b[0m`)
    }
    parts[i] = seg
  }
  return parts.join('')
}

function formatLogFileName(template: string, sessionName: string, host: string): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const safe = (s: string) => s.replace(/[<>:"/\\|?*\s]+/g, '_') || 'session'
  return template
    .replace(/%Y/g, String(d.getFullYear()))
    .replace(/%m/g, pad(d.getMonth() + 1))
    .replace(/%d/g, pad(d.getDate()))
    .replace(/%H/g, pad(d.getHours()))
    .replace(/%M/g, pad(d.getMinutes()))
    .replace(/%S/g, pad(d.getSeconds()))
    .replace(/%n/g, safe(sessionName))
    .replace(/%h/g, safe(host))
}

function formatTimestampPrefix(): string {
  const d = new Date()
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `[${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}] `
}

interface ExpectStep {
  id: string
  matcher: RegExp
  send: string
  delayMs: number
  hideInput: boolean
  label: string
}

export interface PipelineCallbacks {
  onData: (text: string) => void
  onCwd?: (cwd: string) => void
  onTrace?: (entry: ProtocolTraceEntry) => void
  onBell?: () => void
  onZmodemDetect?: (direction: 'send' | 'receive') => void
  sendRaw: (data: Buffer | string) => void
  pauseSource?: () => void
  resumeSource?: () => void
}

export class TerminalPipeline {
  private readonly config: SessionConfig
  private readonly callbacks: PipelineCallbacks
  private readonly encode: string
  private readonly isUtf8: boolean
  private readonly decoder = new StringDecoder('utf8')
  private readonly startTime = performance.now()
  private readonly highlights: CompiledHighlight[]

  // Burst coalescing & backpressure
  private pendingOutput = ''
  private flushImmediate: NodeJS.Immediate | null = null
  private unackedBytes = 0
  private sourcePaused = false
  private closed = false
  private lastCwd = ''

  // Protocol trace ring buffer
  private traces: ProtocolTraceEntry[] = []

  // Async session logger
  private logStream: fs.WriteStream | null = null
  private logFilePath: string | undefined
  private logLineStart = true

  // Login prompts & Expect/Send automation state
  private expectQueue: ExpectStep[] = []
  private expectIndex = 0
  private expectTail = ''
  private expectPendingTimer: NodeJS.Timeout | null = null

  // Raw binary interceptor (used while X/Y/ZMODEM transfer owns the channel)
  private rawInterceptor: ((chunk: Buffer) => void) | null = null
  private zmodemCooldownUntil = 0

  constructor(config: SessionConfig, callbacks: PipelineCallbacks) {
    this.config = config
    this.callbacks = callbacks
    this.encode = (config.encode || 'utf-8').toLowerCase()
    this.isUtf8 = UTF8_ALIASES.has(this.encode)
    this.highlights = compileHighlightRules(config)
    this.buildExpectQueue()
  }

  private buildExpectQueue(): void {
    const steps: ExpectStep[] = []
    const prompts: LoginPromptConfig | undefined = this.config.loginPrompts
    const proto = this.config.protocol || 'ssh'

    // Auto-login prompts (primarily for Telnet / Serial / network gear with secondary prompts)
    if (prompts?.enabled || (proto === 'telnet' && (this.config.username || this.config.password))) {
      const userRegexStr = prompts?.usernamePrompt?.trim() || '(?:login|username|user)\\s*:\\s*$'
      const passRegexStr = prompts?.passwordPrompt?.trim() || 'password\\s*:\\s*$'
      if (this.config.username) {
        try {
          steps.push({
            id: 'prompt-user',
            matcher: new RegExp(userRegexStr, 'im'),
            send: `${this.config.username}\r`,
            delayMs: 30,
            hideInput: false,
            label: '自动用户名登录提示符'
          })
        } catch {
          // ignore
        }
      }
      if (this.config.password) {
        try {
          steps.push({
            id: 'prompt-pass',
            matcher: new RegExp(passRegexStr, 'im'),
            send: `${this.config.password}\r`,
            delayMs: 30,
            hideInput: true,
            label: '自动密码登录提示符'
          })
        } catch {
          // ignore
        }
      }
      if (prompts?.enableCommand && prompts?.enablePrompt) {
        try {
          steps.push({
            id: 'prompt-enable',
            matcher: new RegExp(prompts.enablePrompt, 'im'),
            send: `${prompts.enableCommand}\r`,
            delayMs: 40,
            hideInput: false,
            label: '自动提权命令'
          })
          if (prompts.enablePassword) {
            steps.push({
              id: 'prompt-enable-pass',
              matcher: /password\s*:\s*$/im,
              send: `${prompts.enablePassword}\r`,
              delayMs: 40,
              hideInput: true,
              label: '自动提权密码'
            })
          }
        } catch {
          // ignore
        }
      }
    }

    // Custom Expect / Send Login Scripts
    const rules: LoginScriptRule[] = this.config.loginScripts || []
    for (const r of rules) {
      if (r.enabled === false || !r.expect) continue
      try {
        const src = r.isRegex
          ? r.expect
          : r.expect.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        steps.push({
          id: r.id,
          matcher: new RegExp(src, 'im'),
          send: r.send.replace(/\\r/g, '\r').replace(/\\n/g, '\n') + (r.send.endsWith('\r') || r.send.endsWith('\n') ? '' : '\r'),
          delayMs: Math.max(0, r.delayMs ?? 40),
          hideInput: Boolean(r.hideInput),
          label: `登录脚本 [${r.expect}]`
        })
      } catch {
        // ignore invalid regex
      }
    }

    this.expectQueue = steps
  }

  trace(category: ProtocolTraceEntry['category'], message: string): void {
    const entry: ProtocolTraceEntry = {
      ts: Date.now(),
      elapsedMs: Math.round((performance.now() - this.startTime) * 100) / 100,
      category,
      message
    }
    this.traces.push(entry)
    if (this.traces.length > MAX_TRACE_ENTRIES) {
      this.traces.shift()
    }
    this.callbacks.onTrace?.(entry)
  }

  getTraces(): ProtocolTraceEntry[] {
    return [...this.traces]
  }

  isLoggingActive(): boolean {
    return Boolean(this.logStream)
  }

  getLogFilePath(): string | undefined {
    return this.logFilePath
  }

  async startLogging(): Promise<string> {
    if (this.logStream && this.logFilePath) return this.logFilePath
    const logCfg = this.config.logging
    const dir =
      logCfg?.directory?.trim() || path.join(os.homedir(), 'Documents', 'JShell', 'Logs')
    await fsPromises.mkdir(dir, { recursive: true })
    const tpl = logCfg?.fileTemplate?.trim() || '%Y%m%d_%H%M%S_%n.log'
    const fileName = formatLogFileName(tpl, this.config.name || 'session', this.config.host || 'local')
    const fullPath = path.join(dir, fileName)
    this.logStream = fs.createWriteStream(fullPath, { flags: 'a', encoding: 'utf8' })
    this.logFilePath = fullPath
    this.logLineStart = true
    this.trace('log', `开始记录会话日志: ${fullPath}`)
    return fullPath
  }

  stopLogging(): void {
    if (!this.logStream) return
    try {
      this.logStream.end()
    } catch {
      // ignore
    }
    this.logStream = null
    this.trace('log', `已停止会话日志: ${this.logFilePath || ''}`)
  }

  setRawInterceptor(fn: ((chunk: Buffer) => void) | null): void {
    this.rawInterceptor = fn
  }

  pushRaw(chunk: Buffer): void {
    if (this.closed || chunk.length === 0) return

    // If X/Y/ZMODEM file transfer owns the binary channel, route bytes directly with 0 decoding
    if (this.rawInterceptor) {
      this.rawInterceptor(chunk)
      return
    }

    // Ultra-fast ZMODEM auto-detect (only scans if CAN byte 0x18 is present in chunk)
    if (
      this.config.modem?.zmodemAutoDetect !== false &&
      Date.now() > this.zmodemCooldownUntil &&
      chunk.includes(0x18)
    ) {
      if (chunk.includes(ZMODEM_SZ_MARKER)) {
        this.zmodemCooldownUntil = Date.now() + 2000
        this.trace('modem', '检测到远端 ZMODEM 发送请求 (sz / ZRQINIT)')
        this.callbacks.onZmodemDetect?.('receive')
      } else if (chunk.includes(ZMODEM_RZ_MARKER)) {
        this.zmodemCooldownUntil = Date.now() + 2000
        this.trace('modem', '检测到远端 ZMODEM 接收就绪 (rz / ZRINIT)')
        this.callbacks.onZmodemDetect?.('send')
      }
    }

    const decoded = this.isUtf8
      ? this.decoder.write(chunk)
      : iconv.decode(chunk, this.encode)
    if (!decoded) return

    // Bell notification (\x07 outside OSC7 terminator)
    if (
      this.config.bellMode &&
      this.config.bellMode !== 'none' &&
      decoded.includes('\x07') &&
      !decoded.includes('\x1b]7;')
    ) {
      this.callbacks.onBell?.()
    }

    // Fast O(1) OSC 7 CWD guard
    if (this.callbacks.onCwd && decoded.includes('\x1b]7;')) {
      OSC7_REGEX.lastIndex = 0
      let match: RegExpExecArray | null
      while ((match = OSC7_REGEX.exec(decoded)) !== null) {
        try {
          const decodedPath = decodeURIComponent(match[1])
          if (decodedPath && decodedPath !== this.lastCwd) {
            this.lastCwd = decodedPath
            this.callbacks.onCwd(decodedPath)
          }
        } catch {
          // ignore
        }
      }
    }

    // Async non-blocking session logging
    if (this.logStream) {
      this.writeLogChunk(decoded)
    }

    // Expect / Send Login Prompt & Script automation
    if (this.expectIndex < this.expectQueue.length && !this.expectPendingTimer) {
      this.evaluateExpect(decoded)
    }

    // Optional keyword highlighting (zero overhead if preset === 'none')
    const out = this.highlights.length > 0 ? applyKeywordHighlights(decoded, this.highlights) : decoded

    // Zero-timer interactive fast path (0ms synchronous flush)
    if (!this.pendingOutput && out.length <= INTERACTIVE_IMMEDIATE_BYTES) {
      this.unackedBytes += out.length
      if (this.unackedBytes >= HIGH_WATERMARK_BYTES && !this.sourcePaused) {
        this.sourcePaused = true
        this.callbacks.pauseSource?.()
      }
      this.callbacks.onData(out)
      return
    }

    this.pendingOutput += out
    if (this.pendingOutput.length >= MAX_BATCH_CHARS) {
      this.flushOutput()
    } else if (!this.flushImmediate) {
      this.flushImmediate = setImmediate(() => this.flushOutput())
    }
  }

  private writeLogChunk(rawText: string): void {
    if (!this.logStream) return
    const strip = this.config.logging?.stripAnsi !== false
    const withTs = Boolean(this.config.logging?.timestamp)
    const content = strip ? stripAnsi(rawText) : rawText
    if (!content) return
    if (!withTs) {
      this.logStream.write(content)
      return
    }
    let formatted = ''
    for (let i = 0; i < content.length; i++) {
      const ch = content[i]
      if (this.logLineStart && ch !== '\r' && ch !== '\n') {
        formatted += formatTimestampPrefix()
        this.logLineStart = false
      }
      formatted += ch
      if (ch === '\n') this.logLineStart = true
    }
    this.logStream.write(formatted)
  }

  private evaluateExpect(chunkText: string): void {
    const clean = stripAnsi(chunkText)
    if (!clean) return
    this.expectTail = (this.expectTail + clean).slice(-2048)

    const current = this.expectQueue[this.expectIndex]
    if (!current) return
    if (current.matcher.test(this.expectTail)) {
      this.expectTail = ''
      this.expectIndex++
      const sendNow = () => {
        this.expectPendingTimer = null
        if (this.closed) return
        this.trace(
          'script',
          `${current.label} 匹配成功 → 发送 ${current.hideInput ? '******' : JSON.stringify(current.send)}`
        )
        this.callbacks.sendRaw(this.encodeString(current.send))
      }
      if (current.delayMs > 0) {
        this.expectPendingTimer = setTimeout(sendNow, current.delayMs)
      } else {
        sendNow()
      }
    }
  }

  encodeString(data: string): Buffer {
    if (this.isUtf8) return Buffer.from(data, 'utf8')
    try {
      return iconv.encode(data, this.encode)
    } catch {
      return Buffer.from(data, 'utf8')
    }
  }

  flushOutput(): void {
    if (this.flushImmediate) {
      clearImmediate(this.flushImmediate)
      this.flushImmediate = null
    }
    if (!this.pendingOutput || this.closed) return
    const batch = this.pendingOutput
    this.pendingOutput = ''
    this.unackedBytes += batch.length
    if (this.unackedBytes >= HIGH_WATERMARK_BYTES && !this.sourcePaused) {
      this.sourcePaused = true
      this.callbacks.pauseSource?.()
    }
    this.callbacks.onData(batch)
  }

  ackOutput(bytes: number): void {
    if (this.closed || bytes <= 0) return
    this.unackedBytes = Math.max(0, this.unackedBytes - bytes)
    if (this.sourcePaused && this.unackedBytes <= LOW_WATERMARK_BYTES) {
      this.sourcePaused = false
      this.callbacks.resumeSource?.()
    }
  }

  dispose(): void {
    if (this.closed) return
    this.closed = true
    if (this.flushImmediate) {
      clearImmediate(this.flushImmediate)
      this.flushImmediate = null
    }
    if (this.expectPendingTimer) {
      clearTimeout(this.expectPendingTimer)
      this.expectPendingTimer = null
    }
    this.pendingOutput = ''
    this.rawInterceptor = null
    this.stopLogging()
  }
}
