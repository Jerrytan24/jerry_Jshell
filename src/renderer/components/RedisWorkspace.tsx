import React, { useCallback, useEffect, useState } from 'react'
import {
  Clock,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X
} from 'lucide-react'
import type { RedisKeyDetail, RedisKeyItem } from '@shared/types'

interface RedisWorkspaceProps {
  tabId: string
  dbIndex: number
  onNotify: (kind: 'success' | 'error' | 'info', message: string) => void
  onChanged?: () => void
}

export const RedisWorkspace: React.FC<RedisWorkspaceProps> = ({
  tabId,
  dbIndex,
  onNotify,
  onChanged
}) => {
  const [pattern, setPattern] = useState('*')
  const [keys, setKeys] = useState<RedisKeyItem[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [detail, setDetail] = useState<RedisKeyDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  // Editable value state
  const [stringDraft, setStringDraft] = useState('')
  const [hashDraft, setHashDraft] = useState<Array<{ field: string; value: string }>>([])
  const [listDraft, setListDraft] = useState<string[]>([])
  const [zsetDraft, setZsetDraft] = useState<Array<{ member: string; score: number }>>([])
  const [ttlDraft, setTtlDraft] = useState('-1')
  const [saving, setSaving] = useState(false)

  // New Key Modal
  const [newKeyOpen, setNewKeyOpen] = useState(false)
  const [newKeyName, setNewKeyName] = useState('')
  const [newKeyType, setNewKeyType] = useState<'string' | 'hash' | 'list' | 'set' | 'zset'>('string')
  const [newKeyVal, setNewKeyVal] = useState('')
  const [newKeyTtl, setNewKeyTtl] = useState('-1')

  const scan = useCallback(async () => {
    setLoading(true)
    try {
      const list = await window.jshell.db.redisScanKeys(tabId, dbIndex, pattern || '*', 300)
      setKeys(list)
    } catch (err) {
      onNotify('error', `扫描 Redis 键失败: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setLoading(false)
    }
  }, [tabId, dbIndex, pattern, onNotify])

  useEffect(() => {
    setSelectedKey(null)
    setDetail(null)
    void scan()
  }, [dbIndex, scan])

  const loadKeyDetail = async (key: string) => {
    setSelectedKey(key)
    setDetailLoading(true)
    try {
      const d = await window.jshell.db.redisGetKey(tabId, dbIndex, key)
      setDetail(d)
      setTtlDraft(String(d.ttl))
      if (d.type === 'string') setStringDraft(String(d.value ?? ''))
      else if (d.type === 'hash') setHashDraft(Array.isArray(d.value) ? d.value : [])
      else if (d.type === 'list' || d.type === 'set') setListDraft(Array.isArray(d.value) ? d.value : [])
      else if (d.type === 'zset') setZsetDraft(Array.isArray(d.value) ? d.value : [])
    } catch (err) {
      onNotify('error', `读取 Key 失败: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setDetailLoading(false)
    }
  }

  const handleSaveDetail = async () => {
    if (!detail) return
    setSaving(true)
    try {
      let value: unknown = stringDraft
      if (detail.type === 'hash') value = hashDraft
      else if (detail.type === 'list' || detail.type === 'set') value = listDraft
      else if (detail.type === 'zset') value = zsetDraft

      await window.jshell.db.redisSetKey(tabId, dbIndex, {
        key: detail.key,
        type: detail.type,
        value,
        ttl: Number(ttlDraft)
      })
      onNotify('success', `已保存 Key「${detail.key}」`)
      void loadKeyDetail(detail.key)
      void scan()
    } catch (err) {
      onNotify('error', `保存失败: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteKey = async (key: string) => {
    if (!window.confirm(`确定删除 Redis Key「${key}」吗？`)) return
    try {
      await window.jshell.db.redisDeleteKey(tabId, dbIndex, key)
      if (selectedKey === key) {
        setSelectedKey(null)
        setDetail(null)
      }
      onNotify('success', `已删除 ${key}`)
      void scan()
      onChanged?.()
    } catch (err) {
      onNotify('error', `删除失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanKey = newKeyName.trim()
    if (!cleanKey) return
    try {
      let value: unknown = newKeyVal
      if (newKeyType === 'hash') value = [{ field: 'field1', value: newKeyVal || 'value1' }]
      else if (newKeyType === 'list' || newKeyType === 'set') value = [newKeyVal || 'item1']
      else if (newKeyType === 'zset') value = [{ member: newKeyVal || 'member1', score: 1 }]

      await window.jshell.db.redisSetKey(tabId, dbIndex, {
        key: cleanKey,
        type: newKeyType,
        value,
        ttl: Number(newKeyTtl)
      })
      setNewKeyOpen(false)
      setNewKeyName('')
      setNewKeyVal('')
      onNotify('success', `已创建 Key「${cleanKey}」`)
      await scan()
      void loadKeyDetail(cleanKey)
      onChanged?.()
    } catch (err) {
      onNotify('error', `创建失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  return (
    <div className="redis-split">
      <div className="redis-keys-col">
        <div className="db-tree-header">
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="btn btn-primary"
              style={{ flex: 1, height: 28, fontSize: 12 }}
              onClick={() => setNewKeyOpen(true)}
            >
              <Plus size={13} />
              新建 Key (db{dbIndex})
            </button>
            <button className="icon-btn" onClick={() => void scan()} title="重新扫描">
              <RefreshCw size={13} className={loading ? 'spin' : ''} />
            </button>
          </div>
          <form
            className="search-box"
            onSubmit={(e) => {
              e.preventDefault()
              void scan()
            }}
          >
            <Search size={13} />
            <input
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              placeholder="SCAN 匹配模式，如 user:*"
            />
          </form>
        </div>

        <div className="db-tree-scroll">
          {keys.length === 0 ? (
            <div className="file-pane-empty">
              {loading ? '正在扫描键...' : `db${dbIndex} 中无匹配键`}
            </div>
          ) : (
            keys.map((item) => (
              <div
                key={item.key}
                className={`db-node-row ${selectedKey === item.key ? 'active' : ''}`}
                onClick={() => void loadKeyDetail(item.key)}
                title={item.key}
              >
                <span className={`redis-type-tag ${item.type}`}>{item.type.slice(0, 4)}</span>
                <span
                  className="file-mono"
                  style={{
                    flex: 1,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    color: 'inherit'
                  }}
                >
                  {item.key}
                </span>
                <span className="db-node-meta hide-on-hover">
                  {item.ttl < 0 ? '∞' : `${item.ttl}s`}
                </span>
                <div className="row-hover-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    className="icon-btn danger"
                    style={{ width: 22, height: 22 }}
                    onClick={() => void handleDeleteKey(item.key)}
                    title="删除 Key"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="redis-detail-col">
        {!detail ? (
          <div className="file-pane-empty" style={{ marginTop: 60 }}>
            {detailLoading ? '正在加载键值详情...' : '从左侧选择一个 Redis Key 查看或编辑内容'}
          </div>
        ) : (
          <>
            <div className="db-subbar">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <span className={`redis-type-tag ${detail.type}`}>{detail.type}</span>
                <span className="file-mono" style={{ fontWeight: 600 }}>
                  {detail.key}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Clock size={13} color="var(--text-muted)" />
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>TTL(秒):</span>
                <input
                  className="mini-filter file-mono"
                  style={{ width: 76, height: 26 }}
                  value={ttlDraft}
                  onChange={(e) => setTtlDraft(e.target.value)}
                  title="-1 表示永不过期"
                />
                <button
                  className="btn btn-primary"
                  style={{ height: 26, padding: '0 10px', fontSize: 12 }}
                  disabled={saving}
                  onClick={handleSaveDetail}
                >
                  <Save size={12} />
                  保存
                </button>
                <button
                  className="btn btn-danger"
                  style={{ height: 26, padding: '0 8px', fontSize: 12 }}
                  onClick={() => void handleDeleteKey(detail.key)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>

            <div style={{ flex: 1, overflow: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {detail.type === 'string' && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      className="btn btn-ghost"
                      style={{ height: 24, fontSize: 11.5 }}
                      onClick={() => {
                        try {
                          setStringDraft(JSON.stringify(JSON.parse(stringDraft), null, 2))
                        } catch {
                          onNotify('info', '当前文本不是合法 JSON')
                        }
                      }}
                    >
                      <Sparkles size={12} />
                      格式化 JSON
                    </button>
                  </div>
                  <textarea
                    className="code-editor-area"
                    value={stringDraft}
                    onChange={(e) => setStringDraft(e.target.value)}
                    spellCheck={false}
                  />
                </>
              )}

              {detail.type === 'hash' && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      共 {hashDraft.length} 个字段
                    </span>
                    <button
                      className="btn btn-secondary"
                      style={{ height: 26, fontSize: 12 }}
                      onClick={() => setHashDraft((p) => [...p, { field: '', value: '' }])}
                    >
                      <Plus size={12} />
                      添加字段
                    </button>
                  </div>
                  <table className="data-grid">
                    <thead>
                      <tr>
                        <th>Field</th>
                        <th>Value</th>
                        <th style={{ width: 44 }} />
                      </tr>
                    </thead>
                    <tbody>
                      {hashDraft.map((row, i) => (
                        <tr key={i}>
                          <td>
                            <input
                              className="cell-inline-input"
                              value={row.field}
                              onChange={(e) =>
                                setHashDraft((p) =>
                                  p.map((x, idx) => (idx === i ? { ...x, field: e.target.value } : x))
                                )
                              }
                            />
                          </td>
                          <td>
                            <input
                              className="cell-inline-input"
                              value={row.value}
                              onChange={(e) =>
                                setHashDraft((p) =>
                                  p.map((x, idx) => (idx === i ? { ...x, value: e.target.value } : x))
                                )
                              }
                            />
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <button
                              className="icon-btn danger"
                              onClick={() => setHashDraft((p) => p.filter((_, idx) => idx !== i))}
                            >
                              <Trash2 size={12} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}

              {(detail.type === 'list' || detail.type === 'set') && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      共 {listDraft.length} 个元素
                    </span>
                    <button
                      className="btn btn-secondary"
                      style={{ height: 26, fontSize: 12 }}
                      onClick={() => setListDraft((p) => [...p, ''])}
                    >
                      <Plus size={12} />
                      添加元素
                    </button>
                  </div>
                  <table className="data-grid">
                    <thead>
                      <tr>
                        <th style={{ width: 54 }}>#</th>
                        <th>Value</th>
                        <th style={{ width: 44 }} />
                      </tr>
                    </thead>
                    <tbody>
                      {listDraft.map((item, i) => (
                        <tr key={i}>
                          <td>{i}</td>
                          <td>
                            <input
                              className="cell-inline-input"
                              value={item}
                              onChange={(e) =>
                                setListDraft((p) =>
                                  p.map((x, idx) => (idx === i ? e.target.value : x))
                                )
                              }
                            />
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <button
                              className="icon-btn danger"
                              onClick={() => setListDraft((p) => p.filter((_, idx) => idx !== i))}
                            >
                              <Trash2 size={12} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}

              {detail.type === 'zset' && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      共 {zsetDraft.length} 个有序成员
                    </span>
                    <button
                      className="btn btn-secondary"
                      style={{ height: 26, fontSize: 12 }}
                      onClick={() => setZsetDraft((p) => [...p, { member: '', score: 0 }])}
                    >
                      <Plus size={12} />
                      添加成员
                    </button>
                  </div>
                  <table className="data-grid">
                    <thead>
                      <tr>
                        <th>Member</th>
                        <th style={{ width: 130 }}>Score</th>
                        <th style={{ width: 44 }} />
                      </tr>
                    </thead>
                    <tbody>
                      {zsetDraft.map((item, i) => (
                        <tr key={i}>
                          <td>
                            <input
                              className="cell-inline-input"
                              value={item.member}
                              onChange={(e) =>
                                setZsetDraft((p) =>
                                  p.map((x, idx) => (idx === i ? { ...x, member: e.target.value } : x))
                                )
                              }
                            />
                          </td>
                          <td>
                            <input
                              className="cell-inline-input"
                              type="number"
                              value={item.score}
                              onChange={(e) =>
                                setZsetDraft((p) =>
                                  p.map((x, idx) =>
                                    idx === i ? { ...x, score: Number(e.target.value) } : x
                                  )
                                )
                              }
                            />
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <button
                              className="icon-btn danger"
                              onClick={() => setZsetDraft((p) => p.filter((_, idx) => idx !== i))}
                            >
                              <Trash2 size={12} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </div>
          </>
        )}
      </div>

      {newKeyOpen && (
        <div className="modal-backdrop" onClick={() => setNewKeyOpen(false)}>
          <form
            className="modal-dialog narrow"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateKey}
          >
            <div className="modal-header">
              <span className="modal-title">新建 Redis Key (db{dbIndex})</span>
              <button type="button" className="icon-btn" onClick={() => setNewKeyOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="modal-body">
              <div className="field">
                <label>Key 名称 *</label>
                <input
                  className="input file-mono"
                  required
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                  placeholder="如 app:config:theme"
                />
              </div>
              <div className="form-grid-2">
                <div className="field">
                  <label>数据类型</label>
                  <select
                    className="select"
                    value={newKeyType}
                    onChange={(e) => setNewKeyType(e.target.value as any)}
                  >
                    <option value="string">String</option>
                    <option value="hash">Hash</option>
                    <option value="list">List</option>
                    <option value="set">Set</option>
                    <option value="zset">ZSet</option>
                  </select>
                </div>
                <div className="field">
                  <label>TTL 秒（-1 永不过期）</label>
                  <input
                    className="input file-mono"
                    value={newKeyTtl}
                    onChange={(e) => setNewKeyTtl(e.target.value)}
                  />
                </div>
              </div>
              <div className="field">
                <label>初始值</label>
                <textarea
                  className="textarea"
                  rows={3}
                  value={newKeyVal}
                  onChange={(e) => setNewKeyVal(e.target.value)}
                />
              </div>
            </div>
            <div className="modal-footer">
              <span />
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-ghost" onClick={() => setNewKeyOpen(false)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary">
                  创建 Key
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
