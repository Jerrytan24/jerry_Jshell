declare module 'dmdb' {
  namespace dmdb {
    export interface ConnectionAttributes {
      connectString?: string
      user?: string
      password?: string
      loginTimeout?: number
      autoCommit?: boolean
      schema?: string
      ssl?: boolean
    }

    export interface ExecuteOptions {
      outFormat?: number
      autoCommit?: boolean
      maxRows?: number
    }

    export interface Metadata {
      name: string
    }

    export interface Result<T = Record<string, unknown>> {
      rows?: T[]
      metaData?: Metadata[]
      rowsAffected?: number
    }

    export interface Connection {
      execute<T = Record<string, unknown>>(
        sql: string,
        bindParams?: unknown[],
        options?: ExecuteOptions
      ): Promise<Result<T>>
      close(): Promise<void>
    }

    export const OUT_FORMAT_OBJECT: number
    export const CLOB: number
    export let outFormat: number
    export let fetchAsString: number[]
    export function getConnection(attrs: ConnectionAttributes): Promise<Connection>
  }

  export = dmdb
}
