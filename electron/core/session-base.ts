import type {
  ProtocolTraceEntry,
  SessionProtocol,
  SessionStatus,
  SshTunnelRuntimeStatus
} from '../../src/shared/types'

export interface SessionCallbacks {
  onData: (data: string) => void
  onStatus: (status: SessionStatus, error?: string) => void
  onCwd?: (cwd: string) => void
  onTrace?: (entry: ProtocolTraceEntry) => void
  onBell?: () => void
  onZmodemDetect?: (direction: 'send' | 'receive') => void
}

export interface SessionConnectSummary {
  latencyMs: number
  tcpLatencyMs?: number
  usedLegacyAlgorithms?: boolean
  logFilePath?: string
  tunnels?: SshTunnelRuntimeStatus[]
}

export interface RemoteSession {
  readonly tabId: string
  readonly protocol: SessionProtocol
  connect(cols?: number, rows?: number): Promise<SessionConnectSummary>
  write(data: string): void
  writeRaw(buf: Buffer): void
  ackOutput(bytes: number): void
  resize(cols: number, rows: number): void
  disconnect(): void
  getTraces(): ProtocolTraceEntry[]
  getTunnels(): SshTunnelRuntimeStatus[]
  toggleLogging(enabled?: boolean): Promise<{ active: boolean; filePath?: string }>
  setRawInterceptor(fn: ((chunk: Buffer) => void) | null): void
  trace(category: ProtocolTraceEntry['category'], message: string): void
}
