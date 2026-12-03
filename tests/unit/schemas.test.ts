/**
 * Unit tests for src/lib/schemas.ts
 *
 * Direct schema validation — no ws handler involved.
 * Tests both success and failure (edge/rejection) branches.
 */

import { describe, it, expect } from 'vitest'
import {
  agentSnapshotSchema,
  wsMessageSchema,
} from '@/lib/schemas'

// ── shared fixtures ────────────────────────────────────────────────────────────

const VALID_AUTH = {
  type: 'auth' as const,
  token: 'my-token',
  agentId: 'agent-1',
  name: 'My Agent',
  version: '1.0.0',
}

const VALID_METRICS = {
  cpuPercent: 10.5,
  memUsedBytes: 1024,
  memTotalBytes: 4096,
  uptimeSeconds: 3600,
}

const VALID_SNAPSHOT_DATA = {
  agentId: 'agent-1',
  name: 'My Agent',
  timestamp: Date.now(),
  version: '1.0.0',
  metrics: VALID_METRICS,
}

// ── wsMessageSchema – success paths ───────────────────────────────────────────

describe('wsMessageSchema – success paths', () => {
  it('accepts a valid auth message', () => {
    const result = wsMessageSchema.safeParse(VALID_AUTH)
    expect(result.success).toBe(true)
  })

  it('accepts a valid auth message with optional gatewayUrl and gatewayToken', () => {
    const result = wsMessageSchema.safeParse({
      ...VALID_AUTH,
      gatewayUrl: 'https://gw.example.com',
      gatewayToken: 'gw-tok',
    })
    expect(result.success).toBe(true)
  })

  it('accepts a valid snapshot message', () => {
    const result = wsMessageSchema.safeParse({
      type: 'snapshot',
      data: VALID_SNAPSHOT_DATA,
    })
    expect(result.success).toBe(true)
  })

  it('accepts a valid ping message', () => {
    const result = wsMessageSchema.safeParse({ type: 'ping' })
    expect(result.success).toBe(true)
  })
})

// ── wsMessageSchema – rejection paths ─────────────────────────────────────────

describe('wsMessageSchema – rejection paths', () => {
  it('rejects auth with an empty token (min(1))', () => {
    const result = wsMessageSchema.safeParse({ ...VALID_AUTH, token: '' })
    expect(result.success).toBe(false)
  })

  it('rejects auth with a missing agentId', () => {
    const { agentId: _drop, ...noAgentId } = VALID_AUTH
    const result = wsMessageSchema.safeParse(noAgentId)
    expect(result.success).toBe(false)
  })

  it('rejects an unknown type discriminant', () => {
    const result = wsMessageSchema.safeParse({ type: 'bogus' })
    expect(result.success).toBe(false)
  })

  it('rejects snapshot with a non-number cpuPercent in metrics', () => {
    const result = wsMessageSchema.safeParse({
      type: 'snapshot',
      data: {
        ...VALID_SNAPSHOT_DATA,
        metrics: { cpuPercent: 'not-a-number', memUsedBytes: 0, memTotalBytes: 0, uptimeSeconds: 0 },
      },
    })
    expect(result.success).toBe(false)
  })

  it('rejects snapshot with missing required metrics', () => {
    const result = wsMessageSchema.safeParse({
      type: 'snapshot',
      data: { ...VALID_SNAPSHOT_DATA, metrics: undefined },
    })
    expect(result.success).toBe(false)
  })
})

// ── wsAuthMessageSchema – identity field bounds ───────────────────────────────
//
// agentId, name and version are stored, shown in the UI and written to the
// server log, so they are bounded (128, 128 and 64 characters) and keep out the
// characters that could forge a log line or hide text in a terminal: the Cc and
// Cf general categories (C0, DEL, C1, the bidi controls, the zero-width marks)
// and U+2028 / U+2029. agentId and version also keep out whitespace. One case
// per field and per rule, plus both bounds of each length.

const IDENTITY_FIELDS = ['agentId', 'name', 'version'] as const
type IdentityField = (typeof IDENTITY_FIELDS)[number]

const MAX_LENGTH: Record<IdentityField, number> = { agentId: 128, name: 128, version: 64 }

const parseAuth = (field: IdentityField, value: string) =>
  wsMessageSchema.safeParse({ ...VALID_AUTH, [field]: value })

/** The rejected reason of a field, for the cases that refuse a whole class. */
function rejectReason(field: IdentityField, value: string): string {
  const result = parseAuth(field, value)
  if (result.success) throw new Error(`expected ${field}=${JSON.stringify(value)} to be rejected`)
  return result.error.issues.map((i) => `${String(i.path[0])}: ${i.code} ${i.message ?? ''}`).join('; ')
}

describe('wsAuthMessageSchema – identity fields: accepted', () => {
  it('accepts a UUID agentId', () => {
    expect(parseAuth('agentId', '3f2504e0-4f89-41d3-9a0c-0305e82c3301').success).toBe(true)
  })

  it('accepts a dashed agentId', () => {
    expect(parseAuth('agentId', 'agent-id-abc').success).toBe(true)
  })

  it('accepts a non-ASCII hostname as agentId', () => {
    expect(parseAuth('agentId', 'srv-ä-ö-ü.internal').success).toBe(true)
  })

  it('accepts a version that is just digits and dots', () => {
    expect(parseAuth('version', '0.4.1').success).toBe(true)
  })

  it('accepts a name with spaces, letters of any script, digits and punctuation', () => {
    expect(parseAuth('name', 'My OpenClaw Host').success).toBe(true)
    expect(parseAuth('name', 'Máy chủ ô #3 (rack 12)').success).toBe(true)
  })

  for (const field of IDENTITY_FIELDS) {
    it(`accepts exactly ${MAX_LENGTH[field]} characters as ${field}`, () => {
      expect(parseAuth(field, 'a'.repeat(MAX_LENGTH[field])).success).toBe(true)
    })

    it(`accepts a single character ${field}`, () => {
      expect(parseAuth(field, 'a').success).toBe(true)
    })
  }
})

describe('wsAuthMessageSchema – identity fields: refused', () => {
  for (const field of IDENTITY_FIELDS) {
    it(`rejects an empty ${field}`, () => {
      expect(parseAuth(field, '').success).toBe(false)
    })

    it(`rejects more than ${MAX_LENGTH[field]} characters as ${field}`, () => {
      expect(rejectReason(field, 'a'.repeat(MAX_LENGTH[field] + 1))).toContain('too_big')
    })

    const BANNED: ReadonlyArray<readonly [string, string]> = [
      ['a line feed', '\n'],
      ['a carriage return', '\r'],
      ['an escape', '\u001b'],
      ['a right-to-left override', '\u202e'],
      ['a left-to-right isolate', '\u2066'],
      ['a zero width space', '\u200b'],
      ['a line separator', '\u2028'],
    ]
    for (const [label, char] of BANNED) {
      it(`rejects ${field} containing ${label}`, () => {
        expect(parseAuth(field, `good${char}value`).success).toBe(false)
      })
    }

    it(`rejects ${field} whose only character is a line feed`, () => {
      expect(parseAuth(field, '\n').success).toBe(false)
    })
  }

  for (const field of ['agentId', 'version'] as const) {
    it(`rejects ${field} containing a space`, () => {
      expect(parseAuth(field, 'a b').success).toBe(false)
    })

    it(`rejects ${field} containing a tab (the whitespace and the control rule both refuse it)`, () => {
      expect(parseAuth(field, 'a\tb').success).toBe(false)
    })

    it(`rejects ${field} containing a no-break space`, () => {
      expect(parseAuth(field, 'a\u00a0b').success).toBe(false)
    })
  }

  it('lets a name keep a space, a no-break space and other letters', () => {
    expect(parseAuth('name', 'My Agent').success).toBe(true)
    expect(parseAuth('name', 'My\u00a0Agent').success).toBe(true)
  })

  it('names the field of the rejection', () => {
    const result = parseAuth('name', 'x'.repeat(129))
    expect(result.success).toBe(false)
    if (!result.success) expect(result.error.issues[0].path[0]).toBe('name')
  })
})

// ── agentSnapshotSchema – default values ──────────────────────────────────────

describe('agentSnapshotSchema – defaults applied when optional fields are omitted', () => {
  it('applies default empty array for sessions', () => {
    const result = agentSnapshotSchema.safeParse(VALID_SNAPSHOT_DATA)
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.sessions).toEqual([])
  })

  it('applies default empty array for cronJobs', () => {
    const result = agentSnapshotSchema.safeParse(VALID_SNAPSHOT_DATA)
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.cronJobs).toEqual([])
  })

  it('applies default empty array for containers', () => {
    const result = agentSnapshotSchema.safeParse(VALID_SNAPSHOT_DATA)
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.containers).toEqual([])
  })

  it('applies default empty object for memoryFiles', () => {
    const result = agentSnapshotSchema.safeParse(VALID_SNAPSHOT_DATA)
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.memoryFiles).toEqual({})
  })

  it('keeps memoryFiles.yesterday instead of stripping it', () => {
    const result = agentSnapshotSchema.safeParse({
      ...VALID_SNAPSHOT_DATA,
      memoryFiles: { today: 't', yesterday: 'y-log' },
    })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.memoryFiles.yesterday).toBe('y-log')
  })

  it('preserves explicitly provided optional fields', () => {
    const result = agentSnapshotSchema.safeParse({
      ...VALID_SNAPSHOT_DATA,
      sessions: [{ id: 's1' }],
      memoryFiles: { memory: 'some-content' },
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.sessions).toEqual([{ id: 's1' }])
      expect(result.data.memoryFiles.memory).toBe('some-content')
    }
  })
})
