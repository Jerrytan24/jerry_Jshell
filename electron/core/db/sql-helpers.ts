/**
 * Safe SQL identifier quoting, IPC value serialization, and command tokenization helpers.
 */

export function quoteMysqlId(identifier: string): string {
  return '`' + String(identifier).replace(/`/g, '``') + '`'
}

export function quotePgId(identifier: string): string {
  return '"' + String(identifier).replace(/"/g, '""') + '"'
}

export function quoteOracleId(identifier: string): string {
  return '"' + String(identifier).replace(/"/g, '""') + '"'
}

export function quoteMssqlId(identifier: string): string {
  return '[' + String(identifier).replace(/\]/g, ']]') + ']'
}

export function splitSchemaTable(qualified: string, defaultSchema = 'public'): {
  schema: string
  table: string
} {
  const idx = qualified.indexOf('.')
  if (idx > 0) {
    return {
      schema: qualified.slice(0, idx),
      table: qualified.slice(idx + 1)
    }
  }
  return { schema: defaultSchema, table: qualified }
}

/**
 * Normalize driver values (BigInt, Buffer, Date, Oracle LOBs) so Electron IPC
 * structured clone always succeeds cleanly.
 */
export function serializeCellValue(value: unknown): unknown {
  if (value === null || value === undefined) return null
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    return value.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '')
  }
  if (Buffer.isBuffer(value)) {
    if (value.length <= 256) {
      return `0x${value.toString('hex')}`
    }
    return `<BLOB ${value.length} bytes>`
  }
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }
  return value
}

export function serializeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) {
    out[k] = serializeCellValue(v)
  }
  return out
}

/**
 * Parse a single Redis CLI command line respecting single and double quotes.
 */
export function tokenizeCommandLine(line: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let escaped = false

  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (escaped) {
      current += ch
      escaped = false
      continue
    }
    if (ch === '\\' && quote !== "'") {
      escaped = true
      continue
    }
    if (quote) {
      if (ch === quote) {
        quote = null
      } else {
        current += ch
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current)
        current = ''
      }
      continue
    }
    current += ch
  }
  if (current.length > 0) {
    tokens.push(current)
  }
  return tokens
}
