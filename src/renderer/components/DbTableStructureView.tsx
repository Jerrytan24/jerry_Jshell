import React, { useEffect, useState } from 'react'
import { ArrowLeft, Copy, KeyRound, RefreshCw } from 'lucide-react'
import type { DbTableStructure } from '@shared/types'

interface DbTableStructureViewProps {
  tabId: string
  database: string
  table: string
  onBackToData: () => void
  onNotify: (kind: 'success' | 'error' | 'info', message: string) => void
}

export const DbTableStructureView: React.FC<DbTableStructureViewProps> = ({
  tabId,
  database,
  table,
  onBackToData,
  onNotify
}) => {
  const [structure, setStructure] = useState<DbTableStructure | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await window.jshell.db.getTableStructure(tabId, database, table)
      setStructure(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId, database, table])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="db-subbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            className="btn btn-secondary"
            style={{ height: 27, padding: '0 9px', fontSize: 12 }}
            onClick={onBackToData}
          >
            <ArrowLeft size={13} />
            返回数据视图
          </button>
          <span className="file-mono" style={{ fontWeight: 600 }}>
            表结构 & DDL — {database}.{table}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          {structure?.ddl && (
            <button
              className="btn btn-secondary"
              style={{ height: 27, padding: '0 9px', fontSize: 12 }}
              onClick={() => {
                navigator.clipboard.writeText(structure.ddl).catch(() => {})
                onNotify('success', '已复制建表 DDL 到剪贴板')
              }}
            >
              <Copy size={12} />
              复制 DDL
            </button>
          )}
          <button className="icon-btn" onClick={() => void load()} title="刷新">
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
          </button>
        </div>
      </div>

      <div style={{ flex: 1, overflow: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 18 }}>
        {error ? (
          <div className="file-pane-empty" style={{ color: '#f87171' }}>
            {error}
          </div>
        ) : loading && !structure ? (
          <div className="file-pane-empty">正在读取表结构...</div>
        ) : structure ? (
          <>
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8 }}>
                字段设计 ({structure.columns.length})
              </div>
              <div style={{ border: '1px solid var(--border-subtle)', borderRadius: 6, overflow: 'auto' }}>
                <table className="data-grid">
                  <thead>
                    <tr>
                      <th>字段名</th>
                      <th>完整类型</th>
                      <th>主键</th>
                      <th>允许空</th>
                      <th>自增</th>
                      <th>默认值</th>
                      <th>注释</th>
                    </tr>
                  </thead>
                  <tbody>
                    {structure.columns.map((c) => (
                      <tr key={c.name}>
                        <td style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                          {c.isPrimaryKey && (
                            <KeyRound
                              size={11}
                              color="#fbbf24"
                              style={{ marginRight: 5, verticalAlign: 'middle' }}
                            />
                          )}
                          {c.name}
                        </td>
                        <td style={{ color: '#60a5fa' }}>{c.fullType}</td>
                        <td>{c.isPrimaryKey ? 'PRI' : '—'}</td>
                        <td>{c.nullable ? 'YES' : 'NO'}</td>
                        <td>{c.isAutoIncrement ? 'AUTO' : '—'}</td>
                        <td>{c.defaultValue === null ? <span className="null-badge">NULL</span> : c.defaultValue}</td>
                        <td style={{ fontFamily: 'var(--font-sans)', color: 'var(--text-secondary)' }}>
                          {c.comment || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8 }}>
                索引 ({structure.indexes.length})
              </div>
              <div style={{ border: '1px solid var(--border-subtle)', borderRadius: 6, overflow: 'auto' }}>
                <table className="data-grid">
                  <thead>
                    <tr>
                      <th>索引名</th>
                      <th>包含字段</th>
                      <th>唯一</th>
                      <th>类型</th>
                    </tr>
                  </thead>
                  <tbody>
                    {structure.indexes.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="file-pane-empty">
                          暂无索引信息
                        </td>
                      </tr>
                    ) : (
                      structure.indexes.map((idx) => (
                        <tr key={idx.name}>
                          <td style={{ fontWeight: 600 }}>{idx.name}</td>
                          <td>{idx.columns.join(', ')}</td>
                          <td>{idx.primary ? 'PRIMARY' : idx.unique ? 'UNIQUE' : 'NORMAL'}</td>
                          <td>{idx.type || 'BTREE'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {structure.ddl && (
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8 }}>建表 DDL</div>
                <pre className="ddl-pre">{structure.ddl}</pre>
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  )
}
