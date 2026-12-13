import React, { useState } from 'react'
import { X } from 'lucide-react'
import type { TerminalSettings } from '@shared/types'

interface SettingsModalProps {
  settings: TerminalSettings
  onClose: () => void
  onSave: (next: TerminalSettings) => void
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onClose,
  onSave
}) => {
  const [draft, setDraft] = useState<TerminalSettings>({ ...settings })

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog narrow" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">终端与文件面板设置</span>
          <button className="icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          <div className="field">
            <label>终端字体</label>
            <input
              className="input file-mono"
              value={draft.fontFamily}
              onChange={(e) => setDraft({ ...draft, fontFamily: e.target.value })}
            />
          </div>

          <div className="form-grid-3">
            <div className="field">
              <label>字号 (px)</label>
              <input
                className="input"
                type="number"
                min={10}
                max={24}
                step={0.5}
                value={draft.fontSize}
                onChange={(e) =>
                  setDraft({ ...draft, fontSize: Number(e.target.value) || 13.5 })
                }
              />
            </div>
            <div className="field">
              <label>行高</label>
              <input
                className="input"
                type="number"
                min={1}
                max={2}
                step={0.05}
                value={draft.lineHeight}
                onChange={(e) =>
                  setDraft({ ...draft, lineHeight: Number(e.target.value) || 1.32 })
                }
              />
            </div>
            <div className="field">
              <label>光标样式</label>
              <select
                className="select"
                value={draft.cursorStyle}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    cursorStyle: e.target.value as TerminalSettings['cursorStyle']
                  })
                }
              >
                <option value="bar">竖线</option>
                <option value="block">方块</option>
                <option value="underline">下划线</option>
              </select>
            </div>
          </div>

          <div className="form-grid-2">
            <div className="field">
              <label>终端历史回滚行数</label>
              <input
                className="input"
                type="number"
                min={1000}
                max={100000}
                step={1000}
                value={draft.scrollback}
                onChange={(e) =>
                  setDraft({ ...draft, scrollback: Number(e.target.value) || 10000 })
                }
              />
            </div>
            <div className="field">
              <label>终端渲染引擎</label>
              <select
                className="select"
                value={draft.renderer || 'webgl'}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    renderer: e.target.value as 'webgl' | 'dom'
                  })
                }
              >
                <option value="webgl">WebGL GPU 硬件加速（推荐）</option>
                <option value="dom">DOM 轻量兼容模式</option>
              </select>
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={draft.rightClickPaste}
              onChange={(e) => setDraft({ ...draft, rightClickPaste: e.target.checked })}
            />
            <span>终端右键自动复制选中内容 / 无选中时粘贴（Xshell 习惯）</span>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={draft.copyOnSelect}
              onChange={(e) => setDraft({ ...draft, copyOnSelect: e.target.checked })}
            />
            <span>终端鼠标划选文本时自动复制到剪贴板</span>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={draft.showHiddenFiles}
              onChange={(e) => setDraft({ ...draft, showHiddenFiles: e.target.checked })}
            />
            <span>SFTP 与本地文件列表显示隐藏文件（以 . 开头）</span>
          </label>
        </div>

        <div className="modal-footer">
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>更改即时生效</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-ghost" onClick={onClose}>
              取消
            </button>
            <button
              className="btn btn-primary"
              onClick={() => {
                onSave(draft)
                onClose()
              }}
            >
              保存设置
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
