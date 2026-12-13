import type { JshellApi } from '@shared/types'

declare global {
  interface Window {
    jshell: JshellApi
  }
}

export {}
