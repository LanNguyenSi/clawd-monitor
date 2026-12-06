/**
 * Unit tests for src/lib/auth.ts
 *
 * The module caches JWT_SECRET on first use (_jwtSecret module-level var).
 * We reload the module via vi.resetModules() once in beforeAll so the
 * test-controlled JWT_SECRET is picked up cleanly.
 */

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import jwt from 'jsonwebtoken'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { NextRequest } from 'next/server'

const JWT_SECRET = 'test-jwt-secret-for-auth-unit-tests'

// ── helpers ───────────────────────────────────────────────────────────────────

/** Minimal NextRequest stand-in — avoids Next.js runtime dependency in tests. */
function mockReq(opts: { authHeader?: string; cookieToken?: string }): NextRequest {
  return {
    headers: {
      get(key: string): string | null {
        if (key.toLowerCase() === 'authorization') return opts.authHeader ?? null
        return null
      },
    },
    cookies: {
      get(key: string): { value: string } | undefined {
        if (key === 'token' && opts.cookieToken != null) return { value: opts.cookieToken }
        return undefined
      },
    },
  } as unknown as NextRequest
}

// ── module-under-test (loaded with controlled JWT_SECRET) ─────────────────────

let generateToken: (payload: { sub: string }, epoch?: number) => string
let verifyToken: (token: string) => { sub: string; epoch: number; iat?: number; exp?: number } | null
let extractToken: (req: NextRequest) => string | null
let isAuthenticated: (req: NextRequest) => boolean
let decodeSessionToken: (token: string) => { sub: string; epoch: number } | null

// The session epoch lives in password.json of the data directory. DATA_DIR is a
// module-level const of data-store, so it is stubbed before every fresh import.
let dataDir: string
const passwordFile = () => path.join(dataDir, 'password.json')
const writePasswordFile = (body: unknown) =>
  fs.writeFileSync(passwordFile(), typeof body === 'string' ? body : JSON.stringify(body))

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-auth-'))
  vi.stubEnv('CLAWD_MONITOR_DATA_DIR', dataDir)
  vi.stubEnv('JWT_SECRET', JWT_SECRET)
  vi.resetModules()
  const mod = await import('@/lib/auth')
  generateToken = mod.generateToken
  verifyToken = mod.verifyToken
  extractToken = mod.extractToken
  isAuthenticated = mod.isAuthenticated
  decodeSessionToken = mod.decodeSessionToken
})

afterEach(() => {
  fs.rmSync(passwordFile(), { force: true })
})

afterAll(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
  fs.rmSync(dataDir, { recursive: true, force: true })
})

// ── generateToken / verifyToken ───────────────────────────────────────────────

describe('generateToken + verifyToken', () => {
  it('round-trips a token with the correct sub', () => {
    const token = generateToken({ sub: 'user-abc' })
    expect(typeof token).toBe('string')

    const payload = verifyToken(token)
    expect(payload).not.toBeNull()
    expect(payload!.sub).toBe('user-abc')
  })

  it('includes iat and exp claims', () => {
    const token = generateToken({ sub: 'user-abc' })
    const payload = verifyToken(token)
    expect(typeof payload!.iat).toBe('number')
    expect(typeof payload!.exp).toBe('number')
    expect(payload!.exp!).toBeGreaterThan(payload!.iat!)
  })

  it('returns null for a token signed with a different secret (tampered)', () => {
    const tampered = jwt.sign({ sub: 'user-abc' }, 'wrong-secret')
    expect(verifyToken(tampered)).toBeNull()
  })

  it('returns null when the signature is mutated', () => {
    const token = generateToken({ sub: 'user-xyz' })
    const parts = token.split('.')
    // Flip the last character of the signature
    parts[2] = parts[2].slice(0, -1) + (parts[2].endsWith('A') ? 'B' : 'A')
    expect(verifyToken(parts.join('.'))).toBeNull()
  })

  it('returns null for an expired token', () => {
    // Build a token with exp set 60 s in the past using the same secret
    const expiredToken = jwt.sign(
      { sub: 'user-expired', exp: Math.floor(Date.now() / 1000) - 60 },
      JWT_SECRET
    )
    expect(verifyToken(expiredToken)).toBeNull()
  })

  it('returns null for a completely garbage string', () => {
    expect(verifyToken('not.a.jwt')).toBeNull()
  })
})

// ── extractToken ──────────────────────────────────────────────────────────────

describe('extractToken', () => {
  it('extracts the token from the Authorization: Bearer header', () => {
    const req = mockReq({ authHeader: 'Bearer my-header-token' })
    expect(extractToken(req)).toBe('my-header-token')
  })

  it('extracts the token from the cookie when no Authorization header', () => {
    const req = mockReq({ cookieToken: 'my-cookie-token' })
    expect(extractToken(req)).toBe('my-cookie-token')
  })

  it('prefers the Authorization header over the cookie', () => {
    const req = mockReq({ authHeader: 'Bearer header-wins', cookieToken: 'cookie-loses' })
    expect(extractToken(req)).toBe('header-wins')
  })

  it('returns null when neither header nor cookie is present', () => {
    expect(extractToken(mockReq({}))).toBeNull()
  })

  it('returns null when Authorization header has wrong prefix', () => {
    const req = mockReq({ authHeader: 'Token my-token' })
    // 'Token ' does not match 'Bearer ' prefix
    expect(extractToken(req)).toBeNull()
  })
})

// ── isAuthenticated ───────────────────────────────────────────────────────────

describe('isAuthenticated', () => {
  it('returns true for a request carrying a valid token', () => {
    const token = generateToken({ sub: 'user-auth' })
    const req = mockReq({ authHeader: `Bearer ${token}` })
    expect(isAuthenticated(req)).toBe(true)
  })

  it('returns false for a request with no token', () => {
    expect(isAuthenticated(mockReq({}))).toBe(false)
  })

  it('returns false for a request with an expired token', () => {
    const expired = jwt.sign(
      { sub: 'user-expired', exp: Math.floor(Date.now() / 1000) - 60 },
      JWT_SECRET
    )
    expect(isAuthenticated(mockReq({ authHeader: `Bearer ${expired}` }))).toBe(false)
  })

  it('returns false for a tampered token', () => {
    const token = generateToken({ sub: 'user-tampered' })
    const parts = token.split('.')
    parts[2] = parts[2].slice(0, -1) + (parts[2].endsWith('A') ? 'B' : 'A')
    expect(isAuthenticated(mockReq({ authHeader: `Bearer ${parts.join('.')}` }))).toBe(false)
  })
})

// ── session epoch ─────────────────────────────────────────────────────────────
//
// A token carries the epoch it was minted under and is accepted only while it
// equals the epoch stored in password.json (absent file or key means 0). One
// case per input; the store is read on every call.

describe('session epoch', () => {
  const sign = (claims: Record<string, unknown>, secret = JWT_SECRET) =>
    jwt.sign({ sub: 'admin', ...claims }, secret, { expiresIn: '1h' })
  const bearer = (token: string) => mockReq({ authHeader: `Bearer ${token}` })

  it('accepts a token with the current epoch', () => {
    writePasswordFile({ epoch: 2 })
    const token = sign({ epoch: 2 })
    expect(verifyToken(token)?.epoch).toBe(2)
    expect(isAuthenticated(bearer(token))).toBe(true)
  })

  it('refuses a token with an older epoch', () => {
    writePasswordFile({ epoch: 3 })
    const token = sign({ epoch: 2 })
    expect(verifyToken(token)).toBeNull()
    expect(isAuthenticated(bearer(token))).toBe(false)
  })

  it('refuses a token with a newer epoch than the stored one (equality, not ordering)', () => {
    writePasswordFile({ epoch: 3 })
    expect(verifyToken(sign({ epoch: 4 }))).toBeNull()
  })

  it('refuses a token minted before the epoch was raised, accepts one minted after', () => {
    writePasswordFile({ hash: 'h', epoch: 0 })
    const before = generateToken({ sub: 'admin' })
    expect(verifyToken(before)).not.toBeNull()
    writePasswordFile({ hash: 'h', epoch: 1 })
    expect(verifyToken(before)).toBeNull()
    const after = generateToken({ sub: 'admin' })
    expect(verifyToken(after)?.epoch).toBe(1)
  })

  it('refuses a token without the epoch claim, although it is signed with the right secret', () => {
    const token = sign({})
    expect(verifyToken(token)).toBeNull()
    expect(decodeSessionToken(token)).toBeNull()
    expect(isAuthenticated(bearer(token))).toBe(false)
  })

  it.each([
    ['a string', '0'],
    ['a float', 0.5],
    ['negative', -1],
    ['null', null],
    ['a boolean', true],
    ['an object', {}],
    ['beyond the safe integers', 1e300],
  ])('refuses a token whose epoch claim is %s', (_name, claim) => {
    // the stored epoch is 0, so only the type of the claim can be what refuses it
    const token = sign({ epoch: claim })
    expect(verifyToken(token)).toBeNull()
    expect(decodeSessionToken(token)).toBeNull()
  })

  it('refuses an expired token that carries the right epoch', () => {
    const token = jwt.sign({ sub: 'admin', epoch: 0, exp: Math.floor(Date.now() / 1000) - 60 }, JWT_SECRET)
    expect(verifyToken(token)).toBeNull()
    expect(isAuthenticated(bearer(token))).toBe(false)
  })

  it('refuses a token with the right epoch and a tampered signature', () => {
    const parts = sign({ epoch: 0 }).split('.')
    parts[2] = parts[2].slice(0, -1) + (parts[2].endsWith('A') ? 'B' : 'A')
    expect(verifyToken(parts.join('.'))).toBeNull()
  })

  it('refuses a token with the right epoch that is signed with another secret', () => {
    expect(verifyToken(sign({ epoch: 0 }, 'some-other-secret'))).toBeNull()
  })

  it('takes no password.json as epoch 0: a fresh token is accepted', () => {
    expect(fs.existsSync(passwordFile())).toBe(false)
    const token = generateToken({ sub: 'admin' })
    expect(jwt.decode(token)).toMatchObject({ epoch: 0 })
    expect(verifyToken(token)).not.toBeNull()
  })

  it('takes a password.json without epoch as epoch 0', () => {
    writePasswordFile({ hash: 'h' })
    const token = generateToken({ sub: 'admin' })
    expect(jwt.decode(token)).toMatchObject({ epoch: 0 })
    expect(verifyToken(token)).not.toBeNull()
    expect(verifyToken(sign({ epoch: 1 }))).toBeNull()
  })

  it('reads the store on every call: an edited file is seen at once', () => {
    const token = sign({ epoch: 0 })
    expect(verifyToken(token)).not.toBeNull()
    writePasswordFile({ epoch: 1 })
    expect(verifyToken(token)).toBeNull()
    fs.rmSync(passwordFile())
    expect(verifyToken(token)).not.toBeNull()
  })

  it('decodeSessionToken does not look at the store', () => {
    writePasswordFile({ epoch: 9 })
    expect(decodeSessionToken(sign({ epoch: 0 }))?.epoch).toBe(0)
    writePasswordFile('{ not json')
    expect(decodeSessionToken(sign({ epoch: 0 }))?.epoch).toBe(0)
  })

  it('mints with an explicit epoch when one is given, without reading the store', () => {
    writePasswordFile('{ not json')
    expect(jwt.decode(generateToken({ sub: 'admin' }, 7))).toMatchObject({ epoch: 7 })
  })

  it('does not mint without an explicit epoch when the store is unusable (the error is not hidden)', () => {
    writePasswordFile('{ not json')
    expect(() => generateToken({ sub: 'admin' })).toThrow(/password\.json/)
  })

  describe('an unusable password.json refuses every token and does not throw', () => {
    it.each([
      ['bad JSON', '{ not json', [0]],
      ['a string epoch', '{"epoch":"1"}', [0, 1]],
      ['a negative epoch', '{"epoch":-1}', [0]],
      ['a float epoch', '{"epoch":1.5}', [0, 1]],
      ['a null epoch', '{"epoch":null}', [0]],
      ['an empty hash', '{"hash":"","epoch":0}', [0]],
      ['a JSON array', '[]', [0]],
    ])('%s', (_name, body, epochs) => {
      writePasswordFile(body)
      for (const epoch of epochs) {
        const token = sign({ epoch })
        expect(() => verifyToken(token)).not.toThrow()
        expect(verifyToken(token)).toBeNull()
        expect(() => isAuthenticated(bearer(token))).not.toThrow()
        expect(isAuthenticated(bearer(token))).toBe(false)
      }
    })

    it('accepts the same token again once the file is repaired', () => {
      const token = sign({ epoch: 0 })
      writePasswordFile('{ not json')
      expect(verifyToken(token)).toBeNull()
      writePasswordFile({ epoch: 0 })
      expect(verifyToken(token)).not.toBeNull()
    })
  })
})

// ── getJwtSecret – production guard (the JWT_SECRET rule of auth.ts) ─────────
//
// In production getJwtSecret uses jwtSecretProblem(): absent, empty,
// whitespace-only or shorter than 32 characters throws; 32 and 64 work.
// _jwtSecret is memoised, so a vi.resetModules() + fresh import is required
// per input.

const LEAK_SECRET_31 = 'x'.repeat(31) // exactly one below the minimum
const OK_SECRET_32 = 'y'.repeat(32)
const OK_SECRET_64 = 'z'.repeat(64)

describe('getJwtSecret – production: the JWT_SECRET rule, input by input', () => {
  async function loadProduction(jwtSecret: string | undefined) {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('JWT_SECRET', jwtSecret)
    vi.stubEnv('CLAWD_MONITOR_DATA_DIR', dataDir)
    vi.resetModules()
    const mod = await import('@/lib/auth')
    return mod.generateToken as (payload: { sub: string }) => string
  }

  afterAll(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it.each([
    ['absent', undefined],
    ['empty', ''],
    ['whitespace-only', '   '],
  ])('throws with the required message when the secret is %s', async (_name, value) => {
    const gen = await loadProduction(value)
    expect(() => gen({ sub: 'u' })).toThrow(/JWT_SECRET environment variable is required in production/)
  })

  it('throws a message naming the minimum for a 31-character secret, without the value', async () => {
    const gen = await loadProduction(LEAK_SECRET_31)
    let message = ''
    try {
      gen({ sub: 'u' })
    } catch (e) {
      message = (e as Error).message
    }
    expect(message).toContain('JWT_SECRET')
    expect(message).toContain('at least 32')
    expect(message).not.toContain(LEAK_SECRET_31)
    expect(message).not.toContain('x'.repeat(8))
  })

  it.each([
    ['32 characters', OK_SECRET_32],
    ['64 characters', OK_SECRET_64],
  ])('works in production with a %s secret', async (_name, value) => {
    const gen = await loadProduction(value)
    const token = gen({ sub: 'ok' })
    expect(jwt.verify(token, value)).toMatchObject({ sub: 'ok' })
  })
})

// ── getJwtSecret – development: warnings, never a throw ──────────────────────
//
// Outside production the dev default keeps working when the secret is absent,
// empty or whitespace-only, and a present-but-too-short secret is accepted
// with a warning (it is the one actually used for signing).

describe('getJwtSecret – development: accepts everything, warns when below the rule', () => {
  async function loadDev(jwtSecret: string | undefined) {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('JWT_SECRET', jwtSecret)
    vi.stubEnv('CLAWD_MONITOR_DATA_DIR', dataDir)
    vi.resetModules()
    const mod = await import('@/lib/auth')
    return {
      generateToken: mod.generateToken as (payload: { sub: string }) => string,
      verifyToken: mod.verifyToken as (token: string) => { sub: string } | null,
    }
  }

  let warn: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.mocked(warn).mockRestore()
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it.each([
    ['absent', undefined],
    ['empty', ''],
    ['whitespace-only', '   '],
  ])('uses the dev default without throwing when the secret is %s', async (_name, value) => {
    const { generateToken, verifyToken } = await loadDev(value)
    const token = generateToken({ sub: 'dev' })
    expect(verifyToken(token)?.sub).toBe('dev')
    expect(jwt.verify(token, 'dev-secret-change-in-production')).toMatchObject({ sub: 'dev' })
    expect(console.warn).toHaveBeenCalled()
  })

  it('accepts and uses a 31-character secret, warning with the minimum but not the value', async () => {
    const { generateToken } = await loadDev(LEAK_SECRET_31)
    const token = generateToken({ sub: 'dev' })
    expect(jwt.verify(token, LEAK_SECRET_31)).toMatchObject({ sub: 'dev' })
    const warnings = vi.mocked(console.warn).mock.calls.flat().join('\n')
    expect(warnings).toContain('JWT_SECRET')
    expect(warnings).toContain('32')
    expect(warnings).not.toContain(LEAK_SECRET_31)
  })

  it('accepts a 32-character secret without a JWT warning', async () => {
    const { generateToken } = await loadDev(OK_SECRET_32)
    const token = generateToken({ sub: 'dev' })
    expect(jwt.verify(token, OK_SECRET_32)).toMatchObject({ sub: 'dev' })
    const warnings = vi.mocked(console.warn).mock.calls.flat().join('\n')
    expect(warnings).not.toContain('JWT_SECRET')
  })

  it('accepts a 64-character secret without a JWT warning', async () => {
    const { generateToken } = await loadDev(OK_SECRET_64)
    const token = generateToken({ sub: 'dev' })
    expect(jwt.verify(token, OK_SECRET_64)).toMatchObject({ sub: 'dev' })
    const warnings = vi.mocked(console.warn).mock.calls.flat().join('\n')
    expect(warnings).not.toContain('JWT_SECRET')
  })
})
