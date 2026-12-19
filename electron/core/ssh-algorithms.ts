/**
 * SSH2 algorithm compatibility & one-shot network/security device negotiation layer.
 * Adapted from electerm/src/app/server/ssh2-alg.js & ssh2-supported.js (MIT License).
 *
 * Performance optimization for <100ms connect latency:
 *   - Network/security device profiles (Cisco IOS, Huawei VRP, H3C Comware, Ruijie,
 *     Juniper, Fortinet, Sangfor, Hillstone, PaloAlto) use a unified one-shot modern+legacy
 *     KEXINIT proposal so legacy gear succeeds on the FIRST handshake (no wasted 2nd TCP/SSH retry).
 *   - In-memory host algorithm cache remembers legacy hosts automatically after first negotiation.
 */
import nodeCrypto from 'node:crypto'
import type { NetworkDeviceProfile, SessionConfig } from '../../src/shared/types'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const browserDH = require('diffie-hellman/browser')

;(nodeCrypto as unknown as Record<string, unknown>).createDiffieHellmanGroup =
  browserDH.createDiffieHellmanGroup
;(nodeCrypto as unknown as Record<string, unknown>).createDiffieHellman =
  browserDH.createDiffieHellman

// Must stay below the crypto patch above because ssh2 captures DH constructors on load.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const {
  SUPPORTED_KEX,
  SUPPORTED_SERVER_HOST_KEY,
  SUPPORTED_CIPHER,
  SUPPORTED_MAC,
  SUPPORTED_COMPRESSION
} = require('@electerm/ssh2/lib/protocol/constants.js') as {
  SUPPORTED_KEX: string[]
  SUPPORTED_SERVER_HOST_KEY: string[]
  SUPPORTED_CIPHER: string[]
  SUPPORTED_MAC: string[]
  SUPPORTED_COMPRESSION: string[]
}

const onlySupported = (list: string[], available: string[]): string[] =>
  list.filter((name) => available.includes(name))

export interface SshAlgorithms {
  kex?: string[]
  cipher?: string[]
  serverHostKey?: string[]
  hmac?: string[]
  compress?: string[]
}

export function getSupportedAlgorithmCatalog(): Required<SshAlgorithms> {
  return {
    kex: [...SUPPORTED_KEX],
    cipher: [...SUPPORTED_CIPHER],
    serverHostKey: [...SUPPORTED_SERVER_HOST_KEY],
    hmac: [...SUPPORTED_MAC],
    compress: [...SUPPORTED_COMPRESSION]
  }
}

export function getDefaultAlgorithms(compression = false): SshAlgorithms {
  return {
    kex: onlySupported(
      [
        'curve25519-sha256',
        'curve25519-sha256@libssh.org',
        'diffie-hellman-group14-sha256',
        'diffie-hellman-group15-sha512',
        'diffie-hellman-group16-sha512',
        'diffie-hellman-group17-sha512',
        'diffie-hellman-group18-sha512',
        'ecdh-sha2-nistp256',
        'ecdh-sha2-nistp384',
        'ecdh-sha2-nistp521',
        'diffie-hellman-group-exchange-sha256',
        'diffie-hellman-group14-sha1',
        'diffie-hellman-group-exchange-sha1',
        'diffie-hellman-group1-sha1'
      ],
      SUPPORTED_KEX
    ),
    hmac: onlySupported(
      [
        'hmac-sha2-256-etm@openssh.com',
        'hmac-sha2-512-etm@openssh.com',
        'hmac-sha2-256',
        'hmac-sha2-512',
        'hmac-sha1-etm@openssh.com',
        'hmac-sha1',
        'hmac-md5',
        'hmac-sha2-256-96',
        'hmac-sha2-512-96',
        'hmac-ripemd160',
        'hmac-sha1-96',
        'hmac-md5-96'
      ],
      SUPPORTED_MAC
    ),
    compress: onlySupported(
      compression ? ['zlib@openssh.com', 'zlib', 'none'] : ['none', 'zlib@openssh.com', 'zlib'],
      SUPPORTED_COMPRESSION
    )
  }
}

export function getLegacyAlgorithms(compression = false): SshAlgorithms {
  return {
    ...getDefaultAlgorithms(compression),
    cipher: onlySupported(
      [
        'aes128-ctr',
        'aes192-ctr',
        'aes256-ctr',
        'aes128-gcm',
        'aes128-gcm@openssh.com',
        'aes256-gcm',
        'aes256-gcm@openssh.com',
        'aes256-cbc',
        'aes192-cbc',
        'aes128-cbc',
        'blowfish-cbc',
        '3des-cbc',
        'arcfour256',
        'arcfour128',
        'arcfour'
      ],
      SUPPORTED_CIPHER
    ),
    serverHostKey: onlySupported(
      [
        'ssh-ed25519',
        'rsa-sha2-512',
        'rsa-sha2-256',
        'ecdsa-sha2-nistp256',
        'ecdsa-sha2-nistp384',
        'ecdsa-sha2-nistp521',
        'ssh-rsa',
        'ssh-dss'
      ],
      SUPPORTED_SERVER_HOST_KEY
    )
  }
}

const NETWORK_PROFILES = new Set<NetworkDeviceProfile>([
  'cisco-ios',
  'huawei-vrp',
  'h3c-comware',
  'ruijie-rgos',
  'juniper-junos',
  'fortinet',
  'sangfor',
  'hillstone',
  'paloalto'
])

// In-memory host algorithm cache so legacy network/security devices connect in 1 shot (<100ms)
const legacyHostCache = new Set<string>()

export function markHostNeedsLegacy(host: string, port: number): void {
  legacyHostCache.add(`${host.toLowerCase()}:${port}`)
}

export function shouldStartWithLegacy(config: SessionConfig): boolean {
  if (config.sshSecurity?.mode === 'network-legacy') return true
  if (config.deviceProfile && NETWORK_PROFILES.has(config.deviceProfile)) return true
  return legacyHostCache.has(`${config.host.toLowerCase()}:${config.port || 22}`)
}

export function resolveAlgorithmsForSession(
  config: SessionConfig,
  forceLegacy = false
): SshAlgorithms {
  const compression = Boolean(config.sshSecurity?.compression)
  if (config.sshSecurity?.mode === 'custom') {
    const base = getLegacyAlgorithms(compression)
    return {
      kex: config.sshSecurity.kex?.length
        ? onlySupported(config.sshSecurity.kex, SUPPORTED_KEX)
        : base.kex,
      cipher: config.sshSecurity.cipher?.length
        ? onlySupported(config.sshSecurity.cipher, SUPPORTED_CIPHER)
        : base.cipher,
      hmac: config.sshSecurity.hmac?.length
        ? onlySupported(config.sshSecurity.hmac, SUPPORTED_MAC)
        : base.hmac,
      serverHostKey: config.sshSecurity.serverHostKey?.length
        ? onlySupported(config.sshSecurity.serverHostKey, SUPPORTED_SERVER_HOST_KEY)
        : base.serverHostKey,
      compress: base.compress
    }
  }
  if (forceLegacy || shouldStartWithLegacy(config)) {
    return getLegacyAlgorithms(compression)
  }
  return getDefaultAlgorithms(compression)
}

const NEGOTIATION_ERRORS = [
  'no matching C->S cipher',
  'no matching S->C cipher',
  'no matching C->S MAC',
  'no matching S->C MAC',
  'no matching host key format',
  'no matching key exchange'
]

export function canRetryWithLegacyAlgorithms(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '')
  return NEGOTIATION_ERRORS.some((fragment) => msg.includes(fragment))
}
