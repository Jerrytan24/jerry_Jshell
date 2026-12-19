import fs from 'node:fs/promises'
import path from 'node:path'
import type {
  DbConnectionConfig,
  SessionConfig,
  TerminalSettings,
  WorkspaceData
} from '../../src/shared/types'

export const DEFAULT_SETTINGS: TerminalSettings = {
  fontSize: 13.5,
  fontFamily: "'Cascadia Code', 'JetBrains Mono', 'Fira Code', Consolas, 'Courier New', monospace",
  lineHeight: 1.32,
  cursorStyle: 'bar',
  scrollback: 10000,
  copyOnSelect: false,
  rightClickPaste: true,
  showHiddenFiles: true,
  renderer: 'webgl'
}

export const DEFAULT_WORKSPACE: WorkspaceData = {
  groups: [
    { id: 'grp-prod', name: '生产环境', parentId: null, order: 0 },
    { id: 'grp-dev', name: '开发测试', parentId: null, order: 1 }
  ],
  sessions: [],
  dbConnections: [],
  settings: { ...DEFAULT_SETTINGS }
}

interface CryptoAdapter {
  isAvailable: () => boolean
  encrypt: (plain: string) => string
  decrypt: (cipher: string) => string
}

const ENC_PREFIX = 'enc:v1:'

function encryptField(value: string | undefined, cryptoAdapter?: CryptoAdapter): string | undefined {
  if (!value || !cryptoAdapter?.isAvailable()) return value
  if (value.startsWith(ENC_PREFIX)) return value
  return ENC_PREFIX + cryptoAdapter.encrypt(value)
}

function decryptField(value: string | undefined, cryptoAdapter?: CryptoAdapter): string | undefined {
  if (!value || !value.startsWith(ENC_PREFIX)) return value
  if (!cryptoAdapter?.isAvailable()) return ''
  try {
    return cryptoAdapter.decrypt(value.slice(ENC_PREFIX.length))
  } catch {
    return ''
  }
}

function transformSessionSecrets(
  session: SessionConfig,
  fn: (val: string | undefined) => string | undefined
): SessionConfig {
  return {
    ...session,
    password: fn(session.password),
    passphrase: fn(session.passphrase),
    privateKey: fn(session.privateKey),
    proxy: session.proxy
      ? { ...session.proxy, password: fn(session.proxy.password) }
      : undefined,
    jumpHosts: session.jumpHosts?.map((hop) => ({
      ...hop,
      password: fn(hop.password),
      passphrase: fn(hop.passphrase),
      privateKey: fn(hop.privateKey)
    })),
    loginPrompts: session.loginPrompts
      ? {
          ...session.loginPrompts,
          enablePassword: fn(session.loginPrompts.enablePassword)
        }
      : undefined,
    loginScripts: session.loginScripts?.map((rule) =>
      rule.hideInput ? { ...rule, send: fn(rule.send) || '' } : rule
    )
  }
}

function transformDbSecrets(
  db: DbConnectionConfig,
  fn: (val: string | undefined) => string | undefined
): DbConnectionConfig {
  return {
    ...db,
    password: fn(db.password),
    sshTunnel: db.sshTunnel
      ? {
          ...db.sshTunnel,
          password: fn(db.sshTunnel.password),
          passphrase: fn(db.sshTunnel.passphrase)
        }
      : undefined
  }
}

export class WorkspaceStore {
  private filePath: string
  private cryptoAdapter?: CryptoAdapter

  constructor(storageDir: string, cryptoAdapter?: CryptoAdapter) {
    this.filePath = path.join(storageDir, 'jshell-workspace.json')
    this.cryptoAdapter = cryptoAdapter
  }

  async load(): Promise<WorkspaceData> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<WorkspaceData>
      const sessions = (parsed.sessions || []).map((s) =>
        transformSessionSecrets(s, (v) => decryptField(v, this.cryptoAdapter))
      )
      const dbConnections = (parsed.dbConnections || []).map((d) =>
        transformDbSecrets(d, (v) => decryptField(v, this.cryptoAdapter))
      )
      return {
        groups: Array.isArray(parsed.groups) ? parsed.groups : DEFAULT_WORKSPACE.groups,
        sessions,
        dbConnections,
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) }
      }
    } catch {
      return {
        groups: [...DEFAULT_WORKSPACE.groups],
        sessions: [],
        dbConnections: [],
        settings: { ...DEFAULT_SETTINGS }
      }
    }
  }

  async save(data: WorkspaceData): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true })
    const encrypted: WorkspaceData = {
      groups: data.groups,
      settings: { ...DEFAULT_SETTINGS, ...data.settings },
      sessions: (data.sessions || []).map((s) =>
        transformSessionSecrets(s, (v) => encryptField(v, this.cryptoAdapter))
      ),
      dbConnections: (data.dbConnections || []).map((d) =>
        transformDbSecrets(d, (v) => encryptField(v, this.cryptoAdapter))
      )
    }
    const tmpPath = `${this.filePath}.tmp`
    await fs.writeFile(tmpPath, JSON.stringify(encrypted, null, 2), 'utf8')
    await fs.rename(tmpPath, this.filePath)
  }

  serializeForExport(data: WorkspaceData): string {
    const sanitized: WorkspaceData = {
      groups: data.groups,
      settings: data.settings,
      sessions: (data.sessions || []).map((s) => ({
        ...s,
        password: '',
        passphrase: '',
        privateKey: '',
        proxy: s.proxy ? { ...s.proxy, password: '' } : undefined,
        jumpHosts: s.jumpHosts?.map((h) => ({
          ...h,
          password: '',
          passphrase: '',
          privateKey: ''
        }))
      })),
      dbConnections: (data.dbConnections || []).map((d) => ({
        ...d,
        password: '',
        sshTunnel: d.sshTunnel
          ? { ...d.sshTunnel, password: '', passphrase: '' }
          : undefined
      }))
    }
    return JSON.stringify(sanitized, null, 2)
  }
}
