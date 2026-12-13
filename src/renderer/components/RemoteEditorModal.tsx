import React, { useEffect, useState } from 'react'
import { Loader2, Save, X } from 'lucide-react'

interface RemoteEditorModalProps {
  tabId: string
  remotePath: string
  onClose: () => void
  onSaved: () => void
}

export const RemoteEditorModal: React.FC<RemoteEditorModalProps> = ({
  tabId,
  remotePath,
  onClose,
  onSaved
}) => {
  const [content, setContent] = useState('')
  const [original, setOriginal] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const dirty = content !== original

  useEffect(() => {
    let active = true
    setLoading(true)
    setError(null)
    window.jshell.sftp
      .readFile(tabId, remotePath)
      .then((res) => {
        if (!active) return
        setContent(res.content)
        setOriginal(res.content)
      })
      .catch((err) => {
        if (!active) return
        setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [tabId, remotePath])

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    try {
      await window.jshell.sftp.writeFile(tabId, remotePath, content)
      setOriginal(content)
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        if (!loading && !saving) void handleSave()
      }
      if (e.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <span className="modal-title file-mono" style={{ fontSize: 13 }}>
              {remotePath}
            </span>
            {dirty && (
              <span
                style={{
                  fontSize: 11,
                  padding: '1px 7px',
                  borderRadius: 99,
                  background: 'rgba(245, 158, 11, 0.16)',
                  color: '#fbbf24'
                }}
              >
                未保存
              </span>
            )}
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-body" style={{ padding: 12 }}>
          {loading ? (
            <div className="file-pane-empty">正在读取远程文件...</div>
          ) : error ? (
            <div className="file-pane-empty" style={{ color: '#f87171' }}>
              {error}
            </div>
          ) : (
            <textarea
              className="code-editor-area"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              spellCheck={false}
            />
          )}
        </div>

        <div className="modal-footer">
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            快捷键 Ctrl + S 保存 · 共 {content.split('\n').length} 行
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-ghost" onClick={onClose}>
              关闭
            </button>
            <button
              className="btn btn-primary"
              disabled={loading || saving || !!error || !dirty}
              onClick={handleSave}
            >
              {saving ? <Loader2 size={13} className="spin" /> : <Save size={13} />}
              保存到服务器
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
