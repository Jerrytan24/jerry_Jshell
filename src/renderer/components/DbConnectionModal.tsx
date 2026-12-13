import React, { useState } from 'react'
import {
  CheckCircle2,
  Database,
  FolderOpen,
  Loader2,
  X,
  XCircle
} from 'lucide-react'
import type {
  AuthType,
  DbCompatMode,
  DbConnectionConfig,
  DbEngine,
  SessionConfig,
  SessionGroup,
  TestConnectionResult
} from '@shared/types'
import { uid } from '../utils/format'
import { DB_ENGINES, getEngineMeta } from '../utils/db-engines'

interface DbConnectionModalProps {
  initial?: DbConnectionConfig | null
  defaultGroupId?: string | null
  groups: SessionGroup[]
  sshSessions: SessionConfig[]
  onClose: () => void
  onSave: (config: DbConnectionConfig, connectNow: boolean) => void
}

export const DbConnectionModal: React.FC<DbConnectionModalProps> = ({
  initial,
  defaultGroupId,
  groups,
  sshSessions,
  onClose,
  onSave
}) => {
  const [tab, setTab] = useState<'basic' | 'tunnel'>('basic')
  const [engine, setEngine] = useState<DbEngine>(initial?.engine || 'mysql')
  const [compatMode, setCompatMode] = useState<DbCompatMode | undefined>(initial?.compatMode)
  const [name, setName] = useState(initial?.name || '')
  const [groupId, setGroupId] = useState<string>(initial?.groupId ?? defaultGroupId ?? '')
  const [host, setHost] = useState(initial?.host || '127.0.0.1')
  const [port, setPort] = useState(String(initial?.port || 3306))
  const [username, setUsername] = useState(initial?.username ?? 'root')
  const [password, setPassword] = useState(initial?.password || '')
  const [database, setDatabase] = useState(initial?.database || '')
  const [ssl, setSsl] = useState(Boolean(initial?.ssl))
  const [notes, setNotes] = useState(initial?.notes || '')

  // SSH Tunnel
  const [tunnelEnabled, setTunnelEnabled] = useState(Boolean(initial?.sshTunnel?.enabled))
  const [tunnelSessionId, setTunnelSessionId] = useState(initial?.sshTunnel?.sshSessionId || '')
  const [tunnelHost, setTunnelHost] = useState(initial?.sshTunnel?.host || '')
  const [tunnelPort, setTunnelPort] = useState(String(initial?.sshTunnel?.port || 22))
  const [tunnelUser, setTunnelUser] = useState(initial?.sshTunnel?.username || 'root')
  const [tunnelAuth, setTunnelAuth] = useState<AuthType>(initial?.sshTunnel?.authType || 'password')
  const [tunnelPassword, setTunnelPassword] = useState(initial?.sshTunnel?.password || '')
  const [tunnelKeyPath, setTunnelKeyPath] = useState(initial?.sshTunnel?.privateKeyPath || '')
  const [tunnelPassphrase, setTunnelPassphrase] = useState(initial?.sshTunnel?.passphrase || '')

  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null)

  const engineMeta = getEngineMeta(engine)

  const selectEngine = (next: DbEngine) => {
    setEngine(next)
    const meta = getEngineMeta(next)
    const defaultCompat = meta.compatModes?.[0]?.mode
    setCompatMode(defaultCompat)
    if (!initial) {
      setPort(String(meta.defaultPort))
      setUsername(meta.defaultUser)
      setDatabase(meta.defaultDb)
      setSsl(Boolean(meta.defaultSsl))
    }
    setTestResult(null)
  }

  const selectCompatMode = (nextMode: DbCompatMode) => {
    setCompatMode(nextMode)
    const cm = engineMeta.compatModes?.find((m) => m.mode === nextMode)
    if (cm && !initial) {
      setPort(String(cm.port))
      setUsername(cm.user)
      setDatabase(cm.db)
    }
    setTestResult(null)
  }

  const buildConfig = (): DbConnectionConfig => {
    const now = Date.now()
    const cleanHost = host.trim()
    return {
      id: initial?.id || uid('db'),
      name: name.trim() || `${engineMeta.label} - ${cleanHost}`,
      groupId: groupId || null,
      engine,
      compatMode: engineMeta.compatModes ? compatMode || engineMeta.compatModes[0].mode : undefined,
      host: cleanHost,
      port: Number(port) || engineMeta.defaultPort,
      username: username.trim() || undefined,
      password: password || undefined,
      database: database.trim() || undefined,
      ssl,
      sshTunnel: tunnelEnabled
        ? {
            enabled: true,
            sshSessionId: tunnelSessionId || undefined,
            host: tunnelSessionId ? undefined : tunnelHost.trim(),
            port: tunnelSessionId ? undefined : Number(tunnelPort) || 22,
            username: tunnelSessionId ? undefined : tunnelUser.trim(),
            authType: tunnelSessionId ? undefined : tunnelAuth,
            password: tunnelSessionId ? undefined : tunnelPassword,
            privateKeyPath: tunnelSessionId ? undefined : tunnelKeyPath.trim(),
            passphrase: tunnelSessionId ? undefined : tunnelPassphrase
          }
        : { enabled: false },
      notes: notes.trim() || undefined,
      createdAt: initial?.createdAt || now,
      updatedAt: now,
      lastConnectedAt: initial?.lastConnectedAt
    }
  }

  const handleTest = async () => {
    if (!host.trim()) return
    setTesting(true)
    setTestResult(null)
    try {
      const res = await window.jshell.db.test(buildConfig())
      setTestResult(res)
    } catch (err) {
      setTestResult({ ok: false, error: err instanceof Error ? err.message : String(err) })
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog" style={{ maxWidth: 660 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Database size={16} color="var(--accent-hover)" />
            <span className="modal-title">{initial ? '编辑数据库连接' : '新建数据库连接'}</span>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-tabs">
          <button
            className={`modal-tab ${tab === 'basic' ? 'active' : ''}`}
            onClick={() => setTab('basic')}
          >
            基础连接
          </button>
          <button
            className={`modal-tab ${tab === 'tunnel' ? 'active' : ''}`}
            onClick={() => setTab('tunnel')}
          >
            SSH 隧道 {tunnelEnabled ? '●' : ''}
          </button>
        </div>

        <div className="modal-body">
          {tab === 'basic' && (
            <>
              <div className="field">
                <label>数据库引擎（支持 12 种主流 / 国产 / 云原生数据库）</label>
                <div className="engine-grid">
                  {DB_ENGINES.map((e) => (
                    <button
                      key={e.id}
                      type="button"
                      className={`engine-card ${engine === e.id ? 'active' : ''}`}
                      style={{ padding: '8px 6px' }}
                      onClick={() => selectEngine(e.id)}
                    >
                      <span className={`engine-pill ${e.id}`}>{e.short}</span>
                      <span style={{ fontSize: 11.5 }}>{e.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {engineMeta.compatModes && (
                <div className="field">
                  <label>协议 / 兼容模式</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {engineMeta.compatModes.map((cm) => {
                      const activeMode = (compatMode || engineMeta.compatModes![0].mode) === cm.mode
                      return (
                        <button
                          key={cm.mode}
                          type="button"
                          className={`btn ${activeMode ? 'btn-primary' : 'btn-secondary'}`}
                          style={{ height: 28, fontSize: 12 }}
                          onClick={() => selectCompatMode(cm.mode)}
                        >
                          {cm.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              <div className="form-grid-2">
                <div className="field">
                  <label>连接名称</label>
                  <input
                    className="input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={`如：生产 ${engineMeta.label} 主库`}
                  />
                </div>
                <div className="field">
                  <label>所属分组</label>
                  <select
                    className="select"
                    value={groupId}
                    onChange={(e) => setGroupId(e.target.value)}
                  >
                    <option value="">未分组</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="form-grid-3">
                <div className="field">
                  <label>主机地址 / IP *</label>
                  <input
                    className="input"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="127.0.0.1 或 db.internal"
                  />
                </div>
                <div className="field">
                  <label>端口</label>
                  <input
                    className="input"
                    value={port}
                    onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))}
                  />
                </div>
                <div className="field">
                  <label>{engineMeta.dbLabel}</label>
                  <input
                    className="input"
                    value={database}
                    onChange={(e) => setDatabase(e.target.value)}
                    placeholder={engineMeta.dbPlaceholder}
                  />
                </div>
              </div>

              <div className="form-grid-2">
                <div className="field">
                  <label>{engine === 'redis' ? 'ACL 用户名（可选）' : '用户名'}</label>
                  <input
                    className="input"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={engine === 'redis' ? 'Redis 6+ ACL 留空默认' : engineMeta.defaultUser}
                  />
                </div>
                <div className="field">
                  <label>密码</label>
                  <input
                    className="input"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="输入数据库访问密码"
                  />
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={ssl}
                    onChange={(e) => setSsl(e.target.checked)}
                  />
                  <span>启用 SSL / TLS 加密连接</span>
                </label>
                {engineMeta.hint && (
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    {engineMeta.hint}
                  </span>
                )}
              </div>

              <div className="field">
                <label>备注</label>
                <input
                  className="input"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="可选说明"
                />
              </div>
            </>
          )}

          {tab === 'tunnel' && (
            <>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontWeight: 500 }}>
                <input
                  type="checkbox"
                  checked={tunnelEnabled}
                  onChange={(e) => setTunnelEnabled(e.target.checked)}
                />
                <span>通过 SSH 隧道连接内网数据库（Navicat SSH 通道）</span>
              </label>

              {tunnelEnabled && (
                <>
                  <div className="field">
                    <label>复用已保存的 SSH 主机</label>
                    <select
                      className="select"
                      value={tunnelSessionId}
                      onChange={(e) => setTunnelSessionId(e.target.value)}
                    >
                      <option value="">自定义 SSH 隧道主机...</option>
                      {sshSessions.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.username}@{s.host}:{s.port})
                        </option>
                      ))}
                    </select>
                  </div>

                  {!tunnelSessionId && (
                    <div className="hop-card">
                      <div className="form-grid-3">
                        <div className="field">
                          <label>SSH 主机</label>
                          <input
                            className="input"
                            value={tunnelHost}
                            onChange={(e) => setTunnelHost(e.target.value)}
                            placeholder="跳板机 IP"
                          />
                        </div>
                        <div className="field">
                          <label>SSH 端口</label>
                          <input
                            className="input"
                            value={tunnelPort}
                            onChange={(e) => setTunnelPort(e.target.value.replace(/\D/g, ''))}
                          />
                        </div>
                        <div className="field">
                          <label>SSH 用户名</label>
                          <input
                            className="input"
                            value={tunnelUser}
                            onChange={(e) => setTunnelUser(e.target.value)}
                          />
                        </div>
                      </div>

                      <div className="form-grid-2">
                        <div className="field">
                          <label>认证方式</label>
                          <select
                            className="select"
                            value={tunnelAuth}
                            onChange={(e) => setTunnelAuth(e.target.value as AuthType)}
                          >
                            <option value="password">密码</option>
                            <option value="privateKey">私钥文件</option>
                            <option value="agent">SSH Agent</option>
                          </select>
                        </div>
                        {tunnelAuth === 'password' && (
                          <div className="field">
                            <label>SSH 密码</label>
                            <input
                              className="input"
                              type="password"
                              value={tunnelPassword}
                              onChange={(e) => setTunnelPassword(e.target.value)}
                            />
                          </div>
                        )}
                        {tunnelAuth === 'privateKey' && (
                          <div className="field">
                            <label>私钥文件</label>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <input
                                className="input"
                                style={{ flex: 1 }}
                                value={tunnelKeyPath}
                                onChange={(e) => setTunnelKeyPath(e.target.value)}
                              />
                              <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={async () => {
                                  const picked = await window.jshell.store.pickKeyFile()
                                  if (picked) setTunnelKeyPath(picked)
                                }}
                              >
                                <FolderOpen size={13} />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                      {tunnelAuth === 'privateKey' && (
                        <div className="field">
                          <label>私钥口令（可选）</label>
                          <input
                            className="input"
                            type="password"
                            value={tunnelPassphrase}
                            onChange={(e) => setTunnelPassphrase(e.target.value)}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {testResult && (
            <div
              style={{
                padding: '9px 12px',
                borderRadius: 6,
                background: testResult.ok ? 'rgba(34, 197, 94, 0.12)' : 'var(--danger-soft)',
                border: `1px solid ${testResult.ok ? 'rgba(34,197,94,0.3)' : 'rgba(239,68,68,0.3)'}`,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 12.5
              }}
            >
              {testResult.ok ? (
                <>
                  <CheckCircle2 size={15} color="var(--success)" />
                  <span>
                    连接成功！{testResult.serverVersion ? `${testResult.serverVersion} · ` : ''}
                    延迟 {testResult.latencyMs} ms
                  </span>
                </>
              ) : (
                <>
                  <XCircle size={15} color="#f87171" />
                  <span>连接失败：{testResult.error}</span>
                </>
              )}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!host.trim() || testing}
            onClick={handleTest}
          >
            {testing && <Loader2 size={13} className="spin" />}
            测试连接
          </button>

          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!host.trim()}
              onClick={() => onSave(buildConfig(), false)}
            >
              仅保存
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!host.trim()}
              onClick={() => onSave(buildConfig(), true)}
            >
              保存并连接
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
