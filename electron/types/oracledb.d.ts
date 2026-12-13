declare module 'oracledb' {
  namespace oracledb {
    export interface ConnectionAttributes {
      user?: string
      password?: string
      connectString?: string
      connectTimeout?: number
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
      oracleServerVersionString?: string
      execute<T = Record<string, unknown>>(
        sql: string,
        bindParams?: Record<string, unknown> | unknown[]
      ): Promise<Result<T>>
      close(): Promise<void>
    }

    export const OUT_FORMAT_OBJECT: number
    export const CLOB: number
    export let outFormat: number
    export let autoCommit: boolean
    export let fetchAsString: number[]
    export function getConnection(attrs: ConnectionAttributes): Promise<Connection>
  }

  export = oracledb
}
