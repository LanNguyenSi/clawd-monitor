/**
 * Unit tests for src/lib/log-text.ts
 *
 * The rendering of client-supplied text in server log lines: every character
 * that could forge a line or hide text in a terminal comes out as a visible
 * escape, and an over-long value is cut. Each character class gets its own case
 * because the classes are what the `auth` schema refuses as well.
 */

import { describe, it, expect } from 'vitest'
import { containsUnsafeText, logSafe, LOG_TEXT_MAX_LENGTH } from '@/lib/log-text'

/** The classes a log line must never receive raw, with their escape. */
const UNSAFE: ReadonlyArray<readonly [string, string, string]> = [
  ['NUL (Cc)', '\u0000', '\\u0000'],
  ['line feed (Cc)', '\n', '\\u000a'],
  ['carriage return (Cc)', '\r', '\\u000d'],
  ['tab (Cc)', '\t', '\\u0009'],
  ['escape (Cc)', '\u001b', '\\u001b'],
  ['delete (Cc)', '\u007f', '\\u007f'],
  ['next line (C1, Cc)', '\u0085', '\\u0085'],
  ['zero width space (Cf)', '\u200b', '\\u200b'],
  ['zero width joiner (Cf)', '\u200d', '\\u200d'],
  ['right-to-left override (Cf)', '\u202e', '\\u202e'],
  ['left-to-right isolate (Cf)', '\u2066', '\\u2066'],
  ['word joiner (Cf)', '\u2060', '\\u2060'],
  ['byte order mark (Cf)', '\ufeff', '\\ufeff'],
  ['musical onset (Cf, outside the BMP)', '\u{1d173}', '\\u1d173'],
  ['line separator', '\u2028', '\\u2028'],
  ['paragraph separator', '\u2029', '\\u2029'],
]

/** Ordinary text, including what a legitimate agent identity contains. */
const SAFE = [
  'agent-1',
  '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
  'My OpenClaw Host',
  'host-ä-ö-ü.internal',
  '0.4.1',
  'agent (rack 3) #2',
  '😀',
  '',
]

describe('logSafe: unsafe characters', () => {
  for (const [label, raw, escaped] of UNSAFE) {
    it(`renders ${label} as ${escaped}`, () => {
      expect(logSafe(`a${raw}b`)).toBe(`a${escaped}b`)
    })

    it(`flags ${label} as unsafe`, () => {
      expect(containsUnsafeText(`a${raw}b`)).toBe(true)
    })
  }

  it('renders every class of one value at once', () => {
    expect(logSafe('a\u001b[31mb\u202ec\u000ad')).toBe('a\\u001b[31mb\\u202ec\\u000ad')
  })

  it('never leaves a character of any class in its own output', () => {
    const rendered = logSafe(UNSAFE.map(([, raw]) => raw).join('x'))
    expect(containsUnsafeText(rendered)).toBe(false)
  })
})

describe('logSafe: safe text', () => {
  for (const value of SAFE) {
    it(`returns ${JSON.stringify(value)} unchanged`, () => {
      expect(logSafe(value)).toBe(value)
      expect(containsUnsafeText(value)).toBe(false)
    })
  }
})

describe('logSafe: length bound', () => {
  it(`keeps a value of exactly the bound (${LOG_TEXT_MAX_LENGTH}) and marks no cut`, () => {
    const atBound = 'a'.repeat(LOG_TEXT_MAX_LENGTH)
    expect(logSafe(atBound)).toBe(atBound)
  })

  it('cuts a longer value at the bound and marks the cut', () => {
    const out = logSafe('a'.repeat(LOG_TEXT_MAX_LENGTH + 1))
    expect(out).toBe(`${'a'.repeat(LOG_TEXT_MAX_LENGTH)}...`)
    // The cap counts UTF-16 code units, the same measure the schema uses.
    expect(out).toHaveLength(LOG_TEXT_MAX_LENGTH + 3)
  })

  it('cuts before it escapes, so the bound is on the input', () => {
    expect(logSafe('a\n'.repeat(70))).toBe(`${'a\\u000a'.repeat(64)}...`)
  })

  it('takes the bound as an argument', () => {
    expect(logSafe('abcdef', 3)).toBe('abc...')
    expect(logSafe('abc', 3)).toBe('abc')
  })
})
