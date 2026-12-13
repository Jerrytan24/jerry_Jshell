import React, { useState } from 'react'
import { X } from 'lucide-react'
import type { FileEntry } from '@shared/types'

interface ChmodModalProps {
  entry: FileEntry
  onClose: () => void
  onSubmit: (mode: number) => Promise<void>
}

export const ChmodModal: React.FC<ChmodModalProps> = ({ entry, onClose, onSubmit }) => {
  const initialPerm = typeof entry.mode === 'number' ? entry.mode & 0o777 : 0o644
  const [perm, setPerm] = useState(initialPerm)
  const [octalText, setOctalText] = useState(initialPerm.toString(8).padStart(3, '0'))
  const [saving, setSaving] = useState(false)

  const toggleBit = (bit: number) => {
    const next = perm ^ bit
    setPerm(next)
    setOctalText(next.toString(8).padStart(3, '0'))
  }

  const handleOctalChange = (val: string) => {
    const clean = val.replace(/[^0-7]/g, '').slice(0, 3)
    setOctalText(clean)
    if (clean.length === 3) {
      setPerm(parseInt(clean, 8))
    }
  }

  const rows: Array<{ label: string; r: number; w: number; x: number }> = [
    { label: '所有者 (Owner)', r: 0o400, w: 0o200, x: 0o100 },
    { label: '用户组 (Group)', r: 0o040, w: 0o020, x: 0o010 },
    { label: '其他人 (Other)', r: 0o004, w: 0o002, x: 0o001 }
  ]

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog narrow" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">修改权限 (chmod)</span>
          <button className="icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          <div className="file-mono" style={{ color: 'var(--text-secondary)' }}>
            {entry.path}
          </div>

          <div className="field">
            <label>八进制权限值</label>
            <input
              className="input file-mono"
              value={octalText}
              onChange={(e) => handleOctalChange(e.target.value)}
            />
          </div>

          <table className="file-table">
            <thead>
              <tr>
                <th>角色</th>
                <th style={{ textAlign: 'center' }}>读 (r)</th>
                <th style={{ textAlign: 'center' }}>写 (w)</th>
                <th style={{ textAlign: 'center' }}>执行 (x)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.label}>
                  <td>{row.label}</td>
                  <td style={{ textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(perm & row.r)}
                      onChange={() => toggleBit(row.r)}
                    />
                  </td>
                  <td style={{ textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(perm & row.w)}
                      onChange={() => toggleBit(row.w)}
                    />
                  </td>
                  <td style={{ textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(perm & row.x)}
                      onChange={() => toggleBit(row.x)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="modal-footer">
          <span className="file-mono">0{perm.toString(8).padStart(3, '0')}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-ghost" onClick={onClose}>
              取消
            </button>
            <button
              className="btn btn-primary"
              disabled={saving}
              onClick={async () => {
                setSaving(true)
                try {
                  await onSubmit(perm)
                  onClose()
                } finally {
                  setSaving(false)
                }
              }}
            >
              应用权限
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
