import React, { useState } from 'react'
import { Download, Loader2, Play, Trash2 } from 'lucide-react'
import type { DbDatabaseInfo, DbEngine, DbQueryResult } from '@shared/types'
import { getEngineMeta } from '../utils/db-engines'

interface DbQueryConsoleProps {
  tabId: string
  engine: DbEngine
  databases: DbDatabaseInfo[]
  selectedDatabase: string
  onSelectDatabase: (db: string) => void
  onNotify: (kind: 'success' | 'error' | 'info', message: string) => void
}

export const DbQueryConsole: React.FC<DbQueryConsoleProps> = ({
  tabId,
  engine,
  databases,
  selectedDatabase,
  onSelectDatabase,
  onNotify
}) => {
  const [sql, setSql] = useState(() => getEngineMeta(engine).defaultSql)
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<DbQueryResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [history, setHistory] = useState<string[]>([])
  const [resultView, setResultView] = useState<'table' | 'raw'>(engine === 'redis' ? 'raw' : 'table')

  const execute = async (customText?: string) => {
    const query = (customText ?? sql).trim()
    if (!query) return
    setRunning(true)
    setError(null)
    try {
      const res = await window.jshell.db.executeQuery(tabId, selectedDatabase || undefined, query)
      setResult(res)
      setHistory((prev) => [query, ...prev.filter((q) => q !== query)].slice(0, 20))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setError(msg)
      onNotify('error', msg)
    } finally {
      setRunning(false)
    }
  }

  const exportJson = () => {
    if (!result) return
    const blob = new Blob([JSON.stringify(result.rows, null, 2)], {
      type: 'application/json;charset=utf-8'
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `query-result-${Date.now()}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="query-console-split">
      <div className="query-editor-pane">
        <div className="db-subbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              className="btn btn-primary"
              style={{ height: 27, padding: '0 11px', fontSize: 12 }}
              disabled={running}
              onClick={() => void execute()}
            >
              {running ? <Loader2 size={13} className="spin" /> : <Play size={13} />}
              运行 (Ctrl+Enter)
            </button>

            {databases.length > 0 && (
              <select
                className="drive-select"
                style={{ height: 27, maxWidth: 200 }}
                value={selectedDatabase}
                onChange={(e) => onSelectDatabase(e.target.value)}
                title="目标数据库 / Schema"
              >
                {databases.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name}
                  </option>
                ))}
              </select>
            )}

            {history.length > 0 && (
              <select
                className="drive-select"
                style={{ height: 27, maxWidth: 220 }}
                value=""
                onChange={(e) => {
                  if (e.target.value) setSql(e.target.value)
                }}
              >
                <option value="">历史查询 ({history.length})</option>
                {history.map((h, i) => (
                  <option key={i} value={h}>
                    {h.replace(/\s+/g, ' ').slice(0, 60)}
                  </option>
                ))}
              </select>
            )}
          </div>

          <button
            className="btn btn-ghost"
            style={{ height: 26, fontSize: 12 }}
            onClick={() => setSql('')}
          >
            <Trash2 size={12} />
            清空
          </button>
        </div>

        <textarea
          className="query-textarea"
          value={sql}
          onChange={(e) => setSql(e.target.value)}
          spellCheck={false}
          placeholder={
            engine === 'redis'
              ? '输入 Redis 命令，每行一条，例如：\nPING\nGET mykey\nHGETALL user:1001'
              : '输入 SQL 语句，支持选中部分文本后按 Ctrl + Enter 仅执行选中内容...'
          }
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault()
              const target = e.currentTarget
              const selected = target.value.slice(target.selectionStart, target.selectionEnd).trim()
              void execute(selected || target.value)
            }
          }}
        />
      </div>

      <div className="query-result-pane">
        <div className="db-subbar" style={{ background: 'var(--bg-chrome)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12 }}>
            <span style={{ fontWeight: 600 }}>执行结果</span>
            {result && (
              <>
                <span style={{ color: 'var(--success)' }}>{result.message}</span>
                <span className="file-mono" style={{ color: 'var(--text-muted)' }}>
                  {result.executionMs} ms
                </span>
              </>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {result?.rawText && (
              <div className="mode-switch">
                <button
                  className={`mode-btn ${resultView === 'raw' ? 'active' : ''}`}
                  style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                  onClick={() => setResultView('raw')}
                >
                  文本输出
                </button>
                <button
                  className={`mode-btn ${resultView === 'table' ? 'active' : ''}`}
                  style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                  onClick={() => setResultView('table')}
                >
                  表格
                </button>
              </div>
            )}
            <button
              className="btn btn-ghost"
              style={{ height: 24, fontSize: 11.5 }}
              disabled={!result || result.rows.length === 0}
              onClick={exportJson}
            >
              <Download size={12} />
              导出 JSON
            </button>
          </div>
        </div>

        <div className="data-grid-wrap">
          {error ? (
            <div className="file-pane-empty" style={{ color: '#f87171', whiteSpace: 'pre-wrap' }}>
              {error}
            </div>
          ) : !result ? (
            <div className="file-pane-empty">
              按 Ctrl + Enter 或点击上方「运行」执行远程{engine === 'redis' ? '指令' : 'SQL 查询'}
            </div>
          ) : result.rawText && resultView === 'raw' ? (
            <pre className="ddl-pre" style={{ border: 'none', borderRadius: 0, height: '100%' }}>
              {result.rawText}
            </pre>
          ) : result.columns.length > 0 ? (
            <table className="data-grid">
              <thead>
                <tr>
                  <th style={{ width: 42, textAlign: 'center' }}>#</th>
                  {result.columns.map((col) => (
                    <th key={col}>{col}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row, idx) => (
                  <tr key={idx}>
                    <td style={{ textAlign: 'center', color: 'var(--text-muted)' }}>{idx + 1}</td>
                    {result.columns.map((col) => {
                      const val = row[col]
                      return (
                        <td key={col} title={val == null ? 'NULL' : String(val)}>
                          {val === null || val === undefined ? (
                            <span className="null-badge">NULL</span>
                          ) : (
                            String(val)
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="file-pane-empty" style={{ color: 'var(--success)' }}>
              {result.message || '执行成功'}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
