import type { ITheme } from '@xterm/xterm'
import type {
  AppearanceProfileConfig,
  LoginScriptRule,
  NetworkDeviceProfile,
  SessionProtocol
} from '@shared/types'

export interface ProtocolMeta {
  protocol: SessionProtocol
  label: string
  short: string
  defaultPort: number
  color: string
  bg: string
  description: string
}

export const PROTOCOL_LIST: ProtocolMeta[] = [
  {
    protocol: 'ssh',
    label: 'SSH',
    short: 'SSH',
    defaultPort: 22,
    color: '#60a5fa',
    bg: 'rgba(59,130,246,0.16)',
    description: '加密终端 + SFTP + 端口隧道 (-L/-R/-D)'
  },
  {
    protocol: 'telnet',
    label: 'TELNET',
    short: 'TEL',
    defaultPort: 23,
    color: '#fbbf24',
    bg: 'rgba(245,158,11,0.16)',
    description: '交换机 / 路由器 / 防火墙经典管理协议'
  },
  {
    protocol: 'rlogin',
    label: 'RLOGIN',
    short: 'RLG',
    defaultPort: 513,
    color: '#c084fc',
    bg: 'rgba(168,85,247,0.16)',
    description: 'RFC 1282 传统 Unix / 网络主机远程登录'
  },
  {
    protocol: 'serial',
    label: '串口 Console',
    short: 'COM',
    defaultPort: 0,
    color: '#34d399',
    bg: 'rgba(16,185,129,0.16)',
    description: 'RS-232 / USB-RJ45 Console 调试与刷机'
  },
  {
    protocol: 'rdp',
    label: 'RDP 远程桌面',
    short: 'RDP',
    defaultPort: 3389,
    color: '#38bdf8',
    bg: 'rgba(14,165,233,0.16)',
    description: 'Windows 原生硬件加速远程桌面'
  }
]

export function getProtocolMeta(protocol?: SessionProtocol): ProtocolMeta {
  return PROTOCOL_LIST.find((p) => p.protocol === (protocol || 'ssh')) || PROTOCOL_LIST[0]
}

export interface DeviceProfilePreset {
  id: NetworkDeviceProfile
  label: string
  vendor: string
  legacySsh: boolean
  backspace: 'ascii-127' | 'ctrl-h'
  termType: 'xterm-256color' | 'vt100' | 'vt220' | 'ansi'
  highlightPreset: 'none' | 'network-security' | 'linux-ops'
  sampleScripts: Omit<LoginScriptRule, 'id'>[]
  hint: string
}

export const DEVICE_PROFILE_PRESETS: DeviceProfilePreset[] = [
  {
    id: 'auto',
    label: '自动识别（通用）',
    vendor: '通用',
    legacySsh: false,
    backspace: 'ascii-127',
    termType: 'xterm-256color',
    highlightPreset: 'none',
    sampleScripts: [],
    hint: '现代算法优先，遇老旧设备自动回退并缓存加速'
  },
  {
    id: 'linux',
    label: 'Linux / Unix 服务器',
    vendor: 'Linux',
    legacySsh: false,
    backspace: 'ascii-127',
    termType: 'xterm-256color',
    highlightPreset: 'linux-ops',
    sampleScripts: [],
    hint: '现代高强度加密 + Linux 运维关键词高亮'
  },
  {
    id: 'cisco-ios',
    label: '思科 Cisco IOS / NX-OS',
    vendor: 'Cisco',
    legacySsh: true,
    backspace: 'ctrl-h',
    termType: 'vt100',
    highlightPreset: 'network-security',
    sampleScripts: [
      { expect: '[>#]\\s*$', send: 'terminal length 0', isRegex: true, delayMs: 60, enabled: true }
    ],
    hint: '一步兼容 DH-group1/14-sha1 + aes-cbc + ssh-rsa，免分页脚本'
  },
  {
    id: 'huawei-vrp',
    label: '华为 Huawei VRP 交换机/防火墙',
    vendor: 'Huawei',
    legacySsh: true,
    backspace: 'ctrl-h',
    termType: 'vt100',
    highlightPreset: 'network-security',
    sampleScripts: [
      { expect: '<[^>]+>\\s*$', send: 'screen-length 0 temporary', isRegex: true, delayMs: 60, enabled: true }
    ],
    hint: '华为 VRP/USG 一步握手，自动关闭翻页提示'
  },
  {
    id: 'h3c-comware',
    label: '新华三 H3C Comware',
    vendor: 'H3C',
    legacySsh: true,
    backspace: 'ctrl-h',
    termType: 'vt100',
    highlightPreset: 'network-security',
    sampleScripts: [
      { expect: '<[^>]+>\\s*$', send: 'screen-length disable', isRegex: true, delayMs: 60, enabled: true }
    ],
    hint: 'H3C Comware V5/V7 兼容加密套件 + 禁用分页'
  },
  {
    id: 'ruijie-rgos',
    label: '锐捷 Ruijie RGOS',
    vendor: 'Ruijie',
    legacySsh: true,
    backspace: 'ctrl-h',
    termType: 'vt100',
    highlightPreset: 'network-security',
    sampleScripts: [
      { expect: '[>#]\\s*$', send: 'terminal length 0', isRegex: true, delayMs: 60, enabled: true }
    ],
    hint: '锐捷交换机/网关全兼容算法与控制台适配'
  },
  {
    id: 'juniper-junos',
    label: 'Juniper JunOS',
    vendor: 'Juniper',
    legacySsh: true,
    backspace: 'ascii-127',
    termType: 'xterm-256color',
    highlightPreset: 'network-security',
    sampleScripts: [
      { expect: '[>#]\\s*$', send: 'set cli screen-length 0', isRegex: true, delayMs: 60, enabled: true }
    ],
    hint: 'Juniper EX/QFX/SRX 兼容算法与 CLI 禁用分页'
  },
  {
    id: 'fortinet',
    label: '飞塔 Fortinet FortiGate',
    vendor: 'Fortinet',
    legacySsh: true,
    backspace: 'ascii-127',
    termType: 'vt100',
    highlightPreset: 'network-security',
    sampleScripts: [],
    hint: 'FortiGate 防火墙低延迟直连 + 安全告警高亮'
  },
  {
    id: 'sangfor',
    label: '深信服 Sangfor AF / AC',
    vendor: 'Sangfor',
    legacySsh: true,
    backspace: 'ctrl-h',
    termType: 'vt100',
    highlightPreset: 'network-security',
    sampleScripts: [],
    hint: '深信服下一代防火墙 / 上网行为管理兼容算法'
  },
  {
    id: 'hillstone',
    label: '山石网科 Hillstone StoneOS',
    vendor: 'Hillstone',
    legacySsh: true,
    backspace: 'ctrl-h',
    termType: 'vt100',
    highlightPreset: 'network-security',
    sampleScripts: [
      { expect: '#\\s*$', send: 'terminal length 0', isRegex: true, delayMs: 60, enabled: true }
    ],
    hint: '山石防火墙一步兼容握手 + 免翻页'
  },
  {
    id: 'paloalto',
    label: 'Palo Alto PAN-OS',
    vendor: 'PaloAlto',
    legacySsh: true,
    backspace: 'ascii-127',
    termType: 'xterm-256color',
    highlightPreset: 'network-security',
    sampleScripts: [
      { expect: '>\\s*$', send: 'set cli pager off', isRegex: true, delayMs: 60, enabled: true }
    ],
    hint: 'Palo Alto 防火墙安全套件与关闭 pager'
  }
]

export function getDeviceProfilePreset(id?: NetworkDeviceProfile): DeviceProfilePreset {
  return DEVICE_PROFILE_PRESETS.find((d) => d.id === (id || 'auto')) || DEVICE_PROFILE_PRESETS[0]
}

export const TERMINAL_THEMES: Record<
  NonNullable<AppearanceProfileConfig['colorScheme']>,
  { label: string; theme: ITheme }
> = {
  'jshell-dark': {
    label: 'JShell 深空暗黑（默认）',
    theme: {
      background: '#0d1117',
      foreground: '#e2e8f0',
      cursor: '#3b82f6',
      cursorAccent: '#0d1117',
      selectionBackground: 'rgba(59, 130, 246, 0.34)',
      black: '#0f172a',
      red: '#f87171',
      green: '#4ade80',
      yellow: '#facc15',
      blue: '#60a5fa',
      magenta: '#c084fc',
      cyan: '#22d3ee',
      white: '#e2e8f0',
      brightBlack: '#64748b',
      brightRed: '#fca5a5',
      brightGreen: '#86efac',
      brightYellow: '#fde047',
      brightBlue: '#93c5fd',
      brightMagenta: '#d8b4fe',
      brightCyan: '#67e8f9',
      brightWhite: '#f8fafc'
    }
  },
  'cisco-classic': {
    label: '经典网络终端（黑底翠绿）',
    theme: {
      background: '#050806',
      foreground: '#33ff66',
      cursor: '#33ff66',
      cursorAccent: '#050806',
      selectionBackground: 'rgba(51, 255, 102, 0.28)',
      black: '#000000',
      red: '#ff5555',
      green: '#33ff66',
      yellow: '#ffcc33',
      blue: '#55aaff',
      magenta: '#dd77ff',
      cyan: '#33eeff',
      white: '#d9ffe2',
      brightBlack: '#4d7a58',
      brightRed: '#ff7777',
      brightGreen: '#66ff88',
      brightYellow: '#ffe066',
      brightBlue: '#88ccff',
      brightMagenta: '#ee99ff',
      brightCyan: '#77f5ff',
      brightWhite: '#ffffff'
    }
  },
  'solarized-dark': {
    label: 'Solarized Dark',
    theme: {
      background: '#002b36',
      foreground: '#839496',
      cursor: '#93a1a1',
      cursorAccent: '#002b36',
      selectionBackground: 'rgba(38, 139, 210, 0.35)',
      black: '#073642',
      red: '#dc322f',
      green: '#859900',
      yellow: '#b58900',
      blue: '#268bd2',
      magenta: '#d33682',
      cyan: '#2aa198',
      white: '#eee8d5',
      brightBlack: '#586e75',
      brightRed: '#cb4b16',
      brightGreen: '#586e75',
      brightYellow: '#657b83',
      brightBlue: '#839496',
      brightMagenta: '#6c71c4',
      brightCyan: '#93a1a1',
      brightWhite: '#fdf6e3'
    }
  },
  dracula: {
    label: 'Dracula 炫彩暗色',
    theme: {
      background: '#191a21',
      foreground: '#f8f8f2',
      cursor: '#bd93f9',
      cursorAccent: '#191a21',
      selectionBackground: 'rgba(189, 147, 249, 0.3)',
      black: '#21222c',
      red: '#ff5555',
      green: '#50fa7b',
      yellow: '#f1fa8c',
      blue: '#bd93f9',
      magenta: '#ff79c6',
      cyan: '#8be9fd',
      white: '#f8f8f2',
      brightBlack: '#6272a4',
      brightRed: '#ff6e6e',
      brightGreen: '#69ff94',
      brightYellow: '#ffffa5',
      brightBlue: '#d6acff',
      brightMagenta: '#ff92df',
      brightCyan: '#a4ffff',
      brightWhite: '#ffffff'
    }
  },
  'high-contrast': {
    label: '高对比度审计模式',
    theme: {
      background: '#000000',
      foreground: '#ffffff',
      cursor: '#00e5ff',
      cursorAccent: '#000000',
      selectionBackground: 'rgba(0, 229, 255, 0.35)',
      black: '#000000',
      red: '#ff4444',
      green: '#00e676',
      yellow: '#ffea00',
      blue: '#448aff',
      magenta: '#e040fb',
      cyan: '#18ffff',
      white: '#ffffff',
      brightBlack: '#808080',
      brightRed: '#ff6e6e',
      brightGreen: '#69f0ae',
      brightYellow: '#ffff8d',
      brightBlue: '#82b1ff',
      brightMagenta: '#ea80fc',
      brightCyan: '#84ffff',
      brightWhite: '#ffffff'
    }
  }
}
