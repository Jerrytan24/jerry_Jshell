import React, { useState } from 'react'
import {
  CheckCircle2,
  FolderOpen,
  Loader2,
  Plus,
  Trash2,
  X,
  XCircle
} from 'lucide-react'
import type {
  AuthType,
  JumpHostConfig,
  ProxyType,
  SessionConfig,
  SessionGroup,
  TestConnectionResult
} from '@shared/types'
import { uid } from '../utils/format'

interface SessionModalProps {
  initial?: SessionConfig | null
  defaultGroupId?: string | null
  groups: SessionGroup[]
  onClose: () => void
  onSave: (config: SessionConfig, connectImmediately: boolean) => void
}

const COLOR_TAGS = ['', '#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#a855f7', '#06b6d4']

export const SessionModal: React.FC<SessionModalProps> = ({
  initial,
  defaultGroupId,
  groups,
  onClose,
  onSave
}) => {
  const [tab, setTab] = useState<'basic' | 'network' | 'advanced'>('basic')

  const [name, setName] = useState(initial?.name || '')
  const [groupId, setGroupId] = useState<string>(initial?.groupId ?? defaultGroupId ?? '')
  const [host, setHost] = useState(initial?.host || '')
  const [port, setPort] = useState(String(initial?.port || 22))
  const [username, setUsername] = useState(initial?.username || 'root')
  const [authType, setAuthType] = useState<AuthType>(initial?.authType || 'password')
  const [password, setPassword] = useState(initial?.password || '')
  const [privateKeyPath, setPrivateKeyPath] = useState(initial?.privateKeyPath || '')
  const [privateKey, setPrivateKey] = useState(initial?.privateKey || '')
  const [passphrase, setPassphrase] = useState(initial?.passphrase || '')

  const [proxyType, setProxyType] = useState<ProxyType>(initial?.proxy?.type || 'none')
  const [proxyHost, setProxyHost] = useState(initial?.proxy?.host || '')
  const [proxyPort, setProxyPort] = useState(String(initial?.proxy?.port || 1080))
  const [proxyUser, setProxyUser] = useState(initial?.proxy?.username || '')
  const [proxyPass, setProxyPass] = useState(initial?.proxy?.password || '')

  const [jumpHosts, setJumpHosts] = useState<JumpHostConfig[]>(initial?.jumpHosts || [])

  const [encode, setEncode] = useState(initial?.encode || 'utf-8')
  const [keepalive, setKeepalive] = useState(String((initial?.keepaliveInterval ?? 15000) / 1000))
  const [readyTimeout, setReadyTimeout] = useState(String((initial?.readyTimeout ?? 20000) / 1000))
  const [startupPath, setStartupPath] = useState(initial?.startupPath || '')
  const [colorTag, setColorTag] = useState(initial?.colorTag || '')
  const [notes, setNotes] = useState(initial?.notes || '')

  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null)

  const buildConfig = (): SessionConfig => {
    const now = Date.now()
    const cleanHost = host.trim()
    return {
      id: initial?.id || uid('sess'),
      name: name.trim() || cleanHost,
      groupId: groupId || null,
      host: cleanHost,
      port: Number(port) || 22,
      username: username.trim() || 'root',
      authType,
      password: authType === 'password' ? password : '',
      privateKeyPath: authType === 'privateKey' ? privateKeyPath.trim() : '',
      privateKey: authType === 'privateKey' ? privateKey : '',
      passphrase: authType === 'privateKey' ? passphrase : '',
      proxy:
        proxyType === 'none'
          ? { type: 'none' }
          : {
              type: proxyType,
              host: proxyHost.trim(),
              port: Number(proxyPort) || 1080,
              username: proxyUser.trim() || undefined,
              password: proxyPass || undefined
            },
      jumpHosts: jumpHosts.filter((h) => h.host.trim()),
      encode: encode || 'utf-8',
      keepaliveInterval: Math.max(5, Number(keepalive) || 15) * 1000,
      readyTimeout: Math.max(5, Number(readyTimeout) || 20) * 1000,
      startupPath: startupPath.trim() || undefined,
      colorTag: colorTag || undefined,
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
      const res = await window.jshell.ssh.test(buildConfig())
      setTestResult(res)
    } catch (err) {
      setTestResult({ ok: false, error: err instanceof Error ? err.message : String(err) })
    } finally {
      setTesting(false)
    }
  }

  const addJumpHost = () => {
    setJumpHosts((prev) => [
      ...prev,
      {
        id: uid('hop'),
        host: '',
        port: 22,
        username: 'root',
        authType: 'password',
        password: ''
      }
    ])
  }

  const updateHop = (id: string, patch: Partial<JumpHostConfig>) => {
    setJumpHosts((prev) => prev.map((h) => (h.id === id ? { ...h, ...patch } : h)))
  }

  const removeHop = (id: string) => {
    setJumpHosts((prev) => prev.filter((h) => h.id !== id))
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">{initial ? '编辑会话配置' : '新建 SSH 会话'}</span>
          <button className="icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-tabs">
          <button
            className={`modal-tab ${tab === 'basic' ? 'active' : ''}`}
            onClick={() => setTab('basic')}
          >
            基础与认证
          </button>
          <button
            className={`modal-tab ${tab === 'network' ? 'active' : ''}`}
            onClick={() => setTab('network')}
          >
            跳板机与代理
          </button>
          <button
            className={`modal-tab ${tab === 'advanced' ? 'active' : ''}`}
            onClick={() => setTab('advanced')}
          >
            高级设置
          </button>
        </div>

        <div className="modal-body">
          {tab === 'basic' && (
            <>
              <div className="form-grid-2">
                <div className="field">
                  <label>会话名称</label>
                  <input
                    className="input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="如：生产主库-01（留空默认主机地址）"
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
                    placeholder="192.168.1.100 或 server.example.com"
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
                  <label>用户名 *</label>
                  <input
                    className="input"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="root"
                  />
                </div>
              </div>

              <div className="field">
                <label>认证方式</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  {(
                    [
                      ['password', '密码登录'],
                      ['privateKey', 'SSH 私钥'],
                      ['agent', 'SSH Agent']
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`btn ${authType === val ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => setAuthType(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {authType === 'password' && (
                <div className="field">
                  <label>登录密码</label>
                  <input
                    className="input"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="留空可在无密码/键盘交互场景下使用"
                  />
                </div>
              )}

              {authType === 'privateKey' && (
                <>
                  <div className="field">
                    <label>私钥文件路径</label>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input
                        className="input"
                        style={{ flex: 1 }}
                        value={privateKeyPath}
                        onChange={(e) => setPrivateKeyPath(e.target.value)}
                        placeholder="如 C:\Users\you\.ssh\id_ed25519"
                      />
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={async () => {
                          const picked = await window.jshell.store.pickKeyFile()
                          if (picked) setPrivateKeyPath(picked)
                        }}
                      >
                        <FolderOpen size={13} />
                        浏览
                      </button>
                    </div>
                  </div>
                  <div className="field">
                    <label>或直接粘贴私钥内容（可选，优先于文件路径）</label>
                    <textarea
                      className="textarea"
                      rows={3}
                      value={privateKey}
                      onChange={(e) => setPrivateKey(e.target.value)}
                      placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                    />
                  </div>
                  <div className="field">
                    <label>私钥口令 (Passphrase，可选)</label>
                    <input
                      className="input"
                      type="password"
                      value={passphrase}
                      onChange={(e) => setPassphrase(e.target.value)}
                    />
                  </div>
                </>
              )}

              {authType === 'agent' && (
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  将使用系统 `SSH_AUTH_SOCK`（Windows 下自动支持 Pageant）进行密钥代理认证。
                </div>
              )}

              <div className="field">
                <label>颜色标签</label>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  {COLOR_TAGS.map((color) => (
                    <button
                      key={color || 'none'}
                      type="button"
                      onClick={() => setColorTag(color)}
                      style={{
                        width: 22,
                        height: 22,
                        borderRadius: '50%',
                        background: color || 'var(--bg-elevated)',
                        border:
                          colorTag === color
                            ? '2px solid #fff'
                            : '1px solid var(--border-strong)'
                      }}
                      title={color || '默认'}
                    />
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === 'network' && (
            <>
              <div className="field">
                <label>代理设置 (HTTP / SOCKS4 / SOCKS5)</label>
                <div className="form-grid-3">
                  <select
                    className="select"
                    value={proxyType}
                    onChange={(e) => setProxyType(e.target.value as ProxyType)}
                  >
                    <option value="none">不使用代理</option>
                    <option value="socks5">SOCKS5</option>
                    <option value="socks4">SOCKS4</option>
                    <option value="http">HTTP CONNECT</option>
                    <option value="https">HTTPS CONNECT</option>
                  </select>
                  <input
                    className="input"
                    disabled={proxyType === 'none'}
                    placeholder="代理端口"
                    value={proxyPort}
                    onChange={(e) => setProxyPort(e.target.value.replace(/\D/g, ''))}
                  />
                  <input
                    className="input"
                    disabled={proxyType === 'none'}
                    placeholder="代理主机 127.0.0.1"
                    value={proxyHost}
                    onChange={(e) => setProxyHost(e.target.value)}
                  />
                </div>
              </div>

              {proxyType !== 'none' && (
                <div className="form-grid-2">
                  <div className="field">
                    <label>代理用户名（可选）</label>
                    <input
                      className="input"
                      value={proxyUser}
                      onChange={(e) => setProxyUser(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>代理密码（可选）</label>
                    <input
                      className="input"
                      type="password"
                      value={proxyPass}
                      onChange={(e) => setProxyPass(e.target.value)}
                    />
                  </div>
                </div>
              )}

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginTop: 6
                }}
              >
                <span style={{ fontWeight: 600, fontSize: 12.5 }}>
                  跳板机链 (ProxyJump，按顺序逐跳转发)
                </span>
                <button type="button" className="btn btn-secondary" onClick={addJumpHost}>
                  <Plus size={13} />
                  添加跳板机
                </button>
              </div>

              {jumpHosts.length === 0 ? (
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--text-muted)',
                    padding: '10px 12px',
                    borderRadius: 6,
                    background: 'var(--bg-chrome)'
                  }}
                >
                  未配置跳板机，将直接连接目标主机。
                </div>
              ) : (
                jumpHosts.map((hop, idx) => (
                  <div key={hop.id} className="hop-card">
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center'
                      }}
                    >
                      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent-hover)' }}>
                        第 {idx + 1} 跳
                      </span>
                      <button
                        type="button"
                        className="icon-btn danger"
                        onClick={() => removeHop(hop.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                    <div className="form-grid-3">
                      <input
                        className="input"
                        placeholder="跳板机主机"
                        value={hop.host}
                        onChange={(e) => updateHop(hop.id, { host: e.target.value })}
                      />
                      <input
                        className="input"
                        placeholder="端口"
                        value={String(hop.port)}
                        onChange={(e) =>
                          updateHop(hop.id, { port: Number(e.target.value.replace(/\D/g, '')) || 22 })
                        }
                      />
                      <input
                        className="input"
                        placeholder="用户名"
                        value={hop.username}
                        onChange={(e) => updateHop(hop.id, { username: e.target.value })}
                      />
                    </div>
                    <div className="form-grid-2">
                      <select
                        className="select"
                        value={hop.authType}
                        onChange={(e) =>
                          updateHop(hop.id, { authType: e.target.value as AuthType })
                        }
                      >
                        <option value="password">密码认证</option>
                        <option value="privateKey">私钥文件</option>
                        <option value="agent">SSH Agent</option>
                      </select>
                      {hop.authType === 'password' ? (
                        <input
                          className="input"
                          type="password"
                          placeholder="跳板机密码"
                          value={hop.password || ''}
                          onChange={(e) => updateHop(hop.id, { password: e.target.value })}
                        />
                      ) : hop.authType === 'privateKey' ? (
                        <input
                          className="input"
                          placeholder="私钥路径"
                          value={hop.privateKeyPath || ''}
                          onChange={(e) => updateHop(hop.id, { privateKeyPath: e.target.value })}
                        />
                      ) : (
                        <span style={{ fontSize: 12, color: 'var(--text-muted)', alignSelf: 'center' }}>
                          使用 SSH Agent
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </>
          )}

          {tab === 'advanced' && (
            <>
              <div className="form-grid-3">
                <div className="field">
                  <label>字符编码</label>
                  <select
                    className="select"
                    value={encode}
                    onChange={(e) => setEncode(e.target.value)}
                  >
                    <option value="utf-8">UTF-8 (推荐)</option>
                    <option value="gbk">GBK</option>
                    <option value="gb18030">GB18030</option>
                    <option value="big5">Big5</option>
                  </select>
                </div>
                <div className="field">
                  <label>心跳保活 (秒)</label>
                  <input
                    className="input"
                    value={keepalive}
                    onChange={(e) => setKeepalive(e.target.value.replace(/\D/g, ''))}
                  />
                </div>
                <div className="field">
                  <label>连接超时 (秒)</label>
                  <input
                    className="input"
                    value={readyTimeout}
                    onChange={(e) => setReadyTimeout(e.target.value.replace(/\D/g, ''))}
                  />
                </div>
              </div>

              <div className="field">
                <label>SFTP 初始目录（留空默认用户家目录）</label>
                <input
                  className="input"
                  value={startupPath}
                  onChange={(e) => setStartupPath(e.target.value)}
                  placeholder="如 /var/www/html 或 /opt/app"
                />
              </div>

              <div className="field">
                <label>备注</label>
                <textarea
                  className="textarea"
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="记录服务器用途、注意事项等..."
                />
              </div>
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
                    连接测试成功！延迟 {testResult.latencyMs} ms
                    {testResult.usedLegacyAlgorithms ? '（已自动兼容旧设备加密算法）' : ''}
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
