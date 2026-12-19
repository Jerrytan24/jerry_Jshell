import React, { useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import '@xterm/xterm/css/xterm.css'
import { ArrowDown, ArrowUp, RefreshCw, X } from 'lucide-react'
import type { SessionConfig, SessionStatus, TerminalSettings } from '@shared/types'
import { TERMINAL_THEMES } from '../utils/device-profiles'

export interface TerminalViewHandle {
  fit: () => void
  focus: () => void
  clear: () => void
  openSearch: () => void
  getDimensions: () => { cols: number; rows: number }
}

interface TerminalViewProps {
  tabId: string
  visible: boolean
  status: SessionStatus
  error?: string
  settings: TerminalSettings
  sessionConfig?: SessionConfig
  onReconnect: () => void
  onReady?: (dims: { cols: number; rows: number }) => void
  onRttSample?: (rttMs: number) => void
}

const DARK_TERMINAL_THEME = {
  background: '#0d1117',
  foreground: '#e6edf3',
  cursor: '#60a5fa',
  cursorAccent: '#0d1117',
  selectionBackground: 'rgba(59, 130, 246, 0.34)',
  black: '#1f2937',
  red: '#f87171',
  green: '#4ade80',
  yellow: '#fbbf24',
  blue: '#60a5fa',
  magenta: '#c084fc',
  cyan: '#22d3ee',
  white: '#e5e7eb',
  brightBlack: '#6b7280',
  brightRed: '#fca5a5',
  brightGreen: '#86efac',
  brightYellow: '#fde68a',
  brightBlue: '#93c5fd',
  brightMagenta: '#d8b4fe',
  brightCyan: '#67e8f9',
  brightWhite: '#ffffff'
}

const ACK_BATCH_THRESHOLD = 32 * 1024

function isEditableFormControl(el: Element | null): boolean {
  if (!el) return false
  if (el.classList.contains('xterm-helper-textarea')) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

const TerminalViewInner = React.forwardRef<TerminalViewHandle, TerminalViewProps>(
  ({ tabId, visible, status, error, settings, sessionConfig, onReconnect, onReady, onRttSample }, ref) => {
    const containerRef = useRef<HTMLDivElement | null>(null)
    const termRef = useRef<Terminal | null>(null)
    const fitRef = useRef<FitAddon | null>(null)
    const searchRef = useRef<SearchAddon | null>(null)
    const webglRef = useRef<WebglAddon | null>(null)
    const lastSizeRef = useRef<{ cols: number; rows: number }>({ cols: 0, rows: 0 })

    const settingsRef = useRef(settings)
    settingsRef.current = settings
    const sessionCfgRef = useRef(sessionConfig)
    sessionCfgRef.current = sessionConfig
    const onRttRef = useRef(onRttSample)
    onRttRef.current = onRttSample
    const [bellFlash, setBellFlash] = useState(false)

    // Track single-keystroke echo RTT without touching React state on hot path
    const pendingKeyTsRef = useRef<number>(0)
    const lastRttEmitTsRef = useRef<number>(0)

    const [searchOpen, setSearchOpen] = useState(false)
    const [searchText, setSearchText] = useState('')
    const searchInputRef = useRef<HTMLInputElement | null>(null)

    const sendRaw = (data: string) => {
      if (data.length === 1 && pendingKeyTsRef.current === 0) {
        pendingKeyTsRef.current = performance.now()
      }
      window.jshell.ssh.write(tabId, data)
    }

    const performFit = () => {
      const term = termRef.current
      const fit = fitRef.current
      if (!term || !fit || !containerRef.current) return
      const rect = containerRef.current.getBoundingClientRect()
      if (rect.width < 20 || rect.height < 20) return
      try {
        fit.fit()
        if (term.cols !== lastSizeRef.current.cols || term.rows !== lastSizeRef.current.rows) {
          lastSizeRef.current = { cols: term.cols, rows: term.rows }
          window.jshell.ssh.resize(tabId, term.cols, term.rows)
        }
      } catch {
        // ignore layout race
      }
    }

    useImperativeHandle(ref, () => ({
      fit: performFit,
      focus: () => termRef.current?.focus(),
      clear: () => termRef.current?.clear(),
      openSearch: () => {
        setSearchOpen(true)
        setTimeout(() => searchInputRef.current?.focus(), 20)
      },
      getDimensions: () => ({
        cols: termRef.current?.cols || 100,
        rows: termRef.current?.rows || 30
      })
    }))

    useEffect(() => {
      const container = containerRef.current
      if (!container) return

      const schemeKey = sessionCfgRef.current?.appearance?.colorScheme || 'jshell-dark'
      const activeTheme = TERMINAL_THEMES[schemeKey]?.theme || DARK_TERMINAL_THEME

      const term = new Terminal({
        fontSize: settings.fontSize,
        fontFamily: settings.fontFamily,
        lineHeight: settings.lineHeight,
        cursorStyle: settings.cursorStyle,
        cursorBlink: true,
        scrollback: settings.scrollback,
        theme: activeTheme,
        allowProposedApi: true,
        allowTransparency: false,
        minimumContrastRatio: 1,
        fastScrollModifier: 'alt',
        fastScrollSensitivity: 5,
        scrollSensitivity: 3,
        customGlyphs: true
      })

      const fitAddon = new FitAddon()
      const searchAddon = new SearchAddon()
      const webLinksAddon = new WebLinksAddon()
      const unicode11Addon = new Unicode11Addon()

      term.loadAddon(fitAddon)
      term.loadAddon(searchAddon)
      term.loadAddon(webLinksAddon)
      term.loadAddon(unicode11Addon)
      term.unicode.activeVersion = '11'
      term.open(container)

      // Harden xterm helper textarea against browser autocomplete/spellcheck overhead
      if (term.textarea) {
        term.textarea.setAttribute('autocomplete', 'off')
        term.textarea.setAttribute('autocorrect', 'off')
        term.textarea.setAttribute('autocapitalize', 'off')
        term.textarea.setAttribute('spellcheck', 'false')
      }

      termRef.current = term
      fitRef.current = fitAddon
      searchRef.current = searchAddon

      // Defer WebGL activation by 2 frames so initial prompt paints immediately with 0ms startup stall
      let cancelled = false
      let raf1 = 0
      let raf2 = 0
      raf1 = requestAnimationFrame(() => {
        try {
          fitAddon.fit()
          lastSizeRef.current = { cols: term.cols, rows: term.rows }
        } catch {
          // ignore
        }
        onReady?.({ cols: term.cols, rows: term.rows })
        term.focus()

        if ((settingsRef.current.renderer || 'webgl') === 'webgl') {
          raf2 = requestAnimationFrame(() => {
            if (cancelled || termRef.current !== term) return
            try {
              const gl = new WebglAddon()
              gl.onContextLoss(() => {
                try {
                  gl.dispose()
                } catch {
                  // ignore
                }
                if (webglRef.current === gl) webglRef.current = null
              })
              term.loadAddon(gl)
              webglRef.current = gl
            } catch {
              webglRef.current = null
            }
          })
        }
      })

      // Ultra-hot keystroke path: synchronous fire-and-forget IPC, zero React state mutation
      const dataDisp = term.onData((data) => {
        sendRaw(data)
      })

      const selDisp = term.onSelectionChange(() => {
        if (settingsRef.current.copyOnSelect && term.hasSelection()) {
          navigator.clipboard.writeText(term.getSelection()).catch(() => {})
        }
      })

      // Explicitly intercept Tab (both ev.key and ev.code for Windows IME compatibility)
      // so Tab NEVER triggers Chromium focus traversal and ALWAYS sends 0x09 (\t) to remote shell.
      term.attachCustomKeyEventHandler((ev) => {
        if (ev.type !== 'keydown') return true

        if (
          (ev.key === 'Tab' || ev.code === 'Tab' || ev.keyCode === 9) &&
          !ev.ctrlKey &&
          !ev.altKey &&
          !ev.metaKey
        ) {
          ev.preventDefault()
          ev.stopPropagation()
          sendRaw(ev.shiftKey ? '\x1b[Z' : '\t')
          return false
        }

        // Xshell Keyboard Mapping: Backspace (Ctrl+H vs ASCII 127) for Cisco/Huawei/H3C/legacy gear
        const termCfg = sessionCfgRef.current?.terminal
        if (ev.key === 'Backspace' && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
          if (termCfg?.backspaceMode === 'ctrl-h') {
            ev.preventDefault()
            sendRaw('\x08')
            return false
          }
        }
        if (ev.key === 'Delete' && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
          if (termCfg?.deleteMode === 'ascii-127') {
            ev.preventDefault()
            sendRaw('\x7f')
            return false
          }
          if (termCfg?.deleteMode === 'ctrl-h') {
            ev.preventDefault()
            sendRaw('\x08')
            return false
          }
        }
        // VT100+ F1-F4 sequences (useful for switch BootROM menus)
        if (termCfg?.functionKeyMode === 'vt100' && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
          const vtMap: Record<string, string> = {
            F1: '\x1bOP',
            F2: '\x1bOQ',
            F3: '\x1bOR',
            F4: '\x1bOS'
          }
          if (vtMap[ev.key]) {
            ev.preventDefault()
            sendRaw(vtMap[ev.key])
            return false
          }
        }

        if (ev.ctrlKey && ev.shiftKey && ev.code === 'KeyF') {
          ev.preventDefault()
          setSearchOpen(true)
          setTimeout(() => searchInputRef.current?.focus(), 20)
          return false
        }
        if (ev.ctrlKey && ev.shiftKey && ev.code === 'KeyC' && term.hasSelection()) {
          ev.preventDefault()
          navigator.clipboard.writeText(term.getSelection()).catch(() => {})
          return false
        }
        if (ev.ctrlKey && ev.shiftKey && ev.code === 'KeyV') {
          ev.preventDefault()
          navigator.clipboard
            .readText()
            .then((txt) => {
              if (txt) window.jshell.ssh.write(tabId, txt)
            })
            .catch(() => {})
          return false
        }
        return true
      })

      // Direct per-tab data channel with watermark flow-control ack & live RTT sampling
      let pendingAckBytes = 0
      const offTabData = window.jshell.ssh.onTabData(tabId, (chunk) => {
        if (pendingKeyTsRef.current > 0) {
          const now = performance.now()
          const rtt = now - pendingKeyTsRef.current
          pendingKeyTsRef.current = 0
          if (rtt >= 0 && rtt < 5000 && now - lastRttEmitTsRef.current >= 600) {
            lastRttEmitTsRef.current = now
            onRttRef.current?.(Math.max(1, Math.round(rtt)))
          }
        }

        const len = chunk.length
        if (len >= ACK_BATCH_THRESHOLD) {
          term.write(chunk, () => {
            window.jshell.ssh.ack(tabId, len)
          })
        } else {
          term.write(chunk)
          pendingAckBytes += len
          if (pendingAckBytes >= ACK_BATCH_THRESHOLD) {
            const sendBytes = pendingAckBytes
            pendingAckBytes = 0
            window.jshell.ssh.ack(tabId, sendBytes)
          }
        }
      })

      let resizeTimer: number | null = null
      const observer = new ResizeObserver(() => {
        if (resizeTimer !== null) window.clearTimeout(resizeTimer)
        resizeTimer = window.setTimeout(() => {
          resizeTimer = null
          performFit()
        }, 40)
      })
      observer.observe(container)

      const offBell = window.jshell.ssh.onBell(({ tabId: bellTabId }) => {
        if (bellTabId !== tabId) return
        const mode = sessionCfgRef.current?.bellMode || 'visual'
        if (mode === 'visual') {
          setBellFlash(true)
          window.setTimeout(() => setBellFlash(false), 180)
        } else if (mode === 'audio') {
          try {
            const ctx = new AudioContext()
            const osc = ctx.createOscillator()
            const gain = ctx.createGain()
            osc.type = 'sine'
            osc.frequency.value = 880
            gain.gain.value = 0.06
            osc.connect(gain)
            gain.connect(ctx.destination)
            osc.start()
            osc.stop(ctx.currentTime + 0.09)
          } catch {
            // ignore
          }
        }
      })

      return () => {
        cancelled = true
        if (raf1) cancelAnimationFrame(raf1)
        if (raf2) cancelAnimationFrame(raf2)
        if (resizeTimer !== null) window.clearTimeout(resizeTimer)
        observer.disconnect()
        offTabData()
        offBell()
        dataDisp.dispose()
        selDisp.dispose()
        try {
          webglRef.current?.dispose()
        } catch {
          // ignore
        }
        webglRef.current = null
        term.dispose()
        termRef.current = null
        fitRef.current = null
        searchRef.current = null
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tabId])

    // Global capture guard: while this terminal is visible and no modal/input has focus,
    // pressing Tab ALWAYS sends \t to SSH and locks focus back into xterm instead of jumping to buttons.
    useEffect(() => {
      if (!visible || status !== 'connected' || searchOpen) return
      const onWindowKeyDown = (ev: KeyboardEvent) => {
        if (
          (ev.key === 'Tab' || ev.code === 'Tab' || ev.keyCode === 9) &&
          !ev.ctrlKey &&
          !ev.altKey &&
          !ev.metaKey
        ) {
          if (document.querySelector('.modal-backdrop')) return
          if (isEditableFormControl(document.activeElement)) return
          // If focus is already on xterm's textarea, attachCustomKeyEventHandler handles it.
          if (document.activeElement === termRef.current?.textarea) return
          ev.preventDefault()
          ev.stopPropagation()
          termRef.current?.focus()
          sendRaw(ev.shiftKey ? '\x1b[Z' : '\t')
        }
      }
      window.addEventListener('keydown', onWindowKeyDown, true)
      return () => window.removeEventListener('keydown', onWindowKeyDown, true)
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [visible, status, searchOpen, tabId])

    // Switch WebGL / DOM renderer live when user toggles setting
    useEffect(() => {
      const term = termRef.current
      if (!term) return
      const wantWebgl = (settings.renderer || 'webgl') === 'webgl'
      if (wantWebgl && !webglRef.current) {
        try {
          const gl = new WebglAddon()
          gl.onContextLoss(() => {
            try {
              gl.dispose()
            } catch {
              // ignore
            }
            if (webglRef.current === gl) webglRef.current = null
          })
          term.loadAddon(gl)
          webglRef.current = gl
        } catch {
          webglRef.current = null
        }
      } else if (!wantWebgl && webglRef.current) {
        try {
          webglRef.current.dispose()
        } catch {
          // ignore
        }
        webglRef.current = null
      }
    }, [settings.renderer])

    // Live update terminal appearance only when visual settings actually change
    useEffect(() => {
      const term = termRef.current
      if (!term) return
      let changed = false
      if (term.options.fontSize !== settings.fontSize) {
        term.options.fontSize = settings.fontSize
        changed = true
      }
      if (term.options.fontFamily !== settings.fontFamily) {
        term.options.fontFamily = settings.fontFamily
        changed = true
      }
      if (term.options.lineHeight !== settings.lineHeight) {
        term.options.lineHeight = settings.lineHeight
        changed = true
      }
      if (term.options.cursorStyle !== settings.cursorStyle) {
        term.options.cursorStyle = settings.cursorStyle
      }
      if (term.options.scrollback !== settings.scrollback) {
        term.options.scrollback = settings.scrollback
      }
      if (changed) {
        requestAnimationFrame(performFit)
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [settings])

    // Auto-focus terminal when visible OR right when SSH connection becomes ready
    useEffect(() => {
      if (visible) {
        requestAnimationFrame(() => {
          performFit()
          if (status === 'connected' || status === 'connecting') {
            termRef.current?.focus()
          }
        })
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [visible, status])

    const handleContextMenu = (e: React.MouseEvent) => {
      if (!settings.rightClickPaste) return
      e.preventDefault()
      const term = termRef.current
      if (term?.hasSelection()) {
        navigator.clipboard.writeText(term.getSelection()).catch(() => {})
        term.clearSelection()
      } else {
        navigator.clipboard
          .readText()
          .then((txt) => {
            if (txt) window.jshell.ssh.write(tabId, txt)
          })
          .catch(() => {})
      }
    }

    return (
      <div
        className={`terminal-wrapper ${bellFlash ? 'bell-flash' : ''}`}
        onContextMenu={handleContextMenu}
        onClick={(e) => {
          // Clicking anywhere in terminal padding immediately focuses xterm
          if (e.target === e.currentTarget) {
            termRef.current?.focus()
          }
        }}
      >
        <div ref={containerRef} className="terminal-canvas" />

        {searchOpen && (
          <div className="terminal-search-bar">
            <input
              ref={searchInputRef}
              value={searchText}
              onChange={(e) => {
                setSearchText(e.target.value)
                if (e.target.value) searchRef.current?.findNext(e.target.value)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (e.shiftKey) searchRef.current?.findPrevious(searchText)
                  else searchRef.current?.findNext(searchText)
                }
                if (e.key === 'Escape') {
                  setSearchOpen(false)
                  termRef.current?.focus()
                }
              }}
              placeholder="在终端中搜索..."
            />
            <button
              className="icon-btn"
              tabIndex={-1}
              onClick={() => searchText && searchRef.current?.findPrevious(searchText)}
              title="上一个"
            >
              <ArrowUp size={13} />
            </button>
            <button
              className="icon-btn"
              tabIndex={-1}
              onClick={() => searchText && searchRef.current?.findNext(searchText)}
              title="下一个"
            >
              <ArrowDown size={13} />
            </button>
            <button
              className="icon-btn"
              tabIndex={-1}
              onClick={() => {
                setSearchOpen(false)
                termRef.current?.focus()
              }}
              title="关闭搜索"
            >
              <X size={13} />
            </button>
          </div>
        )}

        {(status === 'disconnected' || status === 'error') && (
          <div className={`terminal-banner ${status === 'error' ? 'error' : ''}`}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <strong style={{ fontSize: 12.5 }}>
                {status === 'error' ? 'SSH 连接失败' : 'SSH 会话已断开'}
              </strong>
              {error && (
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{error}</span>
              )}
            </div>
            <button className="btn btn-primary" tabIndex={-1} onClick={onReconnect}>
              <RefreshCw size={13} />
              重新连接
            </button>
          </div>
        )}
      </div>
    )
  }
)

TerminalViewInner.displayName = 'TerminalView'

export const TerminalView = React.memo(TerminalViewInner)
