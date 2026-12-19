import { SshSession, testSshConnection } from './ssh-session'
import { TelnetSession, testTelnetConnection } from './telnet-session'
import { RloginSession, testRloginConnection } from './rlogin-session'
import { SerialSession, testSerialConnection } from './serial-session'
import { RdpSession, testRdpConnection } from './rdp-session'
import type { RemoteSession, SessionCallbacks } from './session-base'
import type { SessionConfig, TestConnectionResult } from '../../src/shared/types'

export function createRemoteSession(
  tabId: string,
  config: SessionConfig,
  callbacks: SessionCallbacks
): RemoteSession {
  const proto = config.protocol || 'ssh'
  switch (proto) {
    case 'telnet':
      return new TelnetSession(tabId, config, callbacks)
    case 'rlogin':
      return new RloginSession(tabId, config, callbacks)
    case 'serial':
      return new SerialSession(tabId, config, callbacks)
    case 'rdp':
      return new RdpSession(tabId, config, callbacks)
    case 'ssh':
    default:
      return new SshSession(tabId, config, callbacks)
  }
}

export async function testRemoteConnection(config: SessionConfig): Promise<TestConnectionResult> {
  const proto = config.protocol || 'ssh'
  switch (proto) {
    case 'telnet':
      return testTelnetConnection(config)
    case 'rlogin':
      return testRloginConnection(config)
    case 'serial':
      return testSerialConnection(config)
    case 'rdp':
      return testRdpConnection(config)
    case 'ssh':
    default:
      return testSshConnection(config)
  }
}
