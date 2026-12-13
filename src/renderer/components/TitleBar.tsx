import React, { useEffect, useState } from 'react'
import {
  Minus,
  Square,
  Copy,
  X,
  Plus,
  PanelLeftClose,
  PanelLeftOpen,
  Database
} from 'lucide-react'
import type { AnyOpenTab } from '@shared/types'

interface TitleBarProps {
  tabs: AnyOpenTab[]
  activeTabId: string | null
  sidebarOpen: boolean
  onToggleSidebar: () => void
  onSelectTab: (tabId: string) => void
  onCloseTab: (tabId: string) => void
  onNewSession: () => void
  onGoHome: () => void
}

export const TitleBar: React.FC<TitleBarProps> = ({
  tabs,
  activeTabId,
  sidebarOpen,
  onToggleSidebar,
  onSelectTab,
  onCloseTab,
  onNewSession,
  onGoHome
}) => {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    window.jshell.window.isMaximized().then(setMaximized).catch(() => {})
    return window.jshell.window.onMaximizedChange(setMaximized)
  }, [])

  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <button
          className="brand"
          tabIndex={-1}
          onClick={onGoHome}
          title="返回主页 / 快速连接"
        >
          <span className="brand-mark">J</span>
          <span>JShell</span>
        </button>
        <button
          className="icon-btn"
          tabIndex={-1}
          onClick={onToggleSidebar}
          title={sidebarOpen ? '收起侧边栏' : '展开侧边栏'}
        >
          {sidebarOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
        </button>
      </div>

      <div className="tabs-strip">
        {tabs.map((tab) => {
          const isActive = tab.tabId === activeTabId
          const tooltip =
            tab.kind === 'ssh'
              ? `${tab.username}@${tab.host}:${tab.port}`
              : `[${tab.engine.toUpperCase()}] ${tab.host}:${tab.port}`

          return (
            <div
              key={tab.tabId}
              className={`tab-item ${isActive ? 'active' : ''}`}
              onClick={() => onSelectTab(tab.tabId)}
              title={tooltip}
            >
              <span className={`status-dot ${tab.status}`} />
              {tab.kind === 'db' && (
                <Database size={12} color="var(--accent-hover)" style={{ flexShrink: 0 }} />
              )}
              <span className="tab-title">{tab.title}</span>
              <button
                className="tab-close"
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation()
                  onCloseTab(tab.tabId)
                }}
                title="关闭标签"
              >
                <X size={12} />
              </button>
            </div>
          )
        })}

        <button
          className="tab-add-btn"
          tabIndex={-1}
          onClick={onNewSession}
          title="新建连接"
        >
          <Plus size={15} />
        </button>
      </div>

      <div className="window-controls">
        <button
          className="win-btn"
          tabIndex={-1}
          onClick={() => window.jshell.window.minimize()}
          title="最小化"
        >
          <Minus size={14} />
        </button>
        <button
          className="win-btn"
          tabIndex={-1}
          onClick={() => window.jshell.window.maximize()}
          title={maximized ? '还原' : '最大化'}
        >
          {maximized ? <Copy size={12} /> : <Square size={12} />}
        </button>
        <button
          className="win-btn close"
          tabIndex={-1}
          onClick={() => window.jshell.window.close()}
          title="关闭"
        >
          <X size={14} />
        </button>
      </div>
    </header>
  )
}
