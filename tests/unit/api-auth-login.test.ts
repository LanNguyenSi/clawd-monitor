/**
 * Unit tests for POST /api/auth (src/app/api/auth/route.ts): password
 * precedence, the per-client login limiter and the client key it uses.
 *
 * The password store is mocked. The limiter is a module-level singleton, so the
 * route is re-imported per test (vi.resetModules) to start every test with an
 * empty limiter; the mock factories are not re-run by resetModules, so the
 * statically imported spies stay valid.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'

vi.mock('@/lib/data-store', () => ({ readPasswordConfig: vi.fn(() => ({})) }))
vi.mock('@/lib/secure-compare', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/secure-compare')>()
  return { safeEqual: vi.fn(actual.safeEqual) }
})
vi.mock('bcryptjs', async (importOriginal) => {
  const actual = await importOriginal<{ default: typeof import('bcryptjs') }>()
  return { default: { ...actual.default, compare: vi.fn(actual.default.compare) } }
})

import { readPasswordConfig } from '@/lib/data-store'
import { safeEqual } from '@/lib/secure-compare'
import { PEER_ADDR_HEADER } from '@/lib/client-ip'

const storeMock = vi.mocked(readPasswordConfig)
const safeEqualMock = vi.mocked(safeEqual)
const compareMock = vi.mocked(bcrypt.compare)

const WINDOW_MS = 15 * 60 * 1000
const BCRYPT_COST = 4 // see api-change-password.test.ts: the cost does not matter here

let POST: typeof import('@/app/api/auth/route').POST

function login(
  password: unknown,
  opts: { peer?: string | null; xff?: string; body?: string } = {},
): NextRequest {
  const headers: Record<string, string> = {}
  const peer = opts.peer === undefined ? '10.0.0.1' : opts.peer
  if (peer !== null) headers[PEER_ADDR_HEADER] = peer
  if (opts.xff !== undefined) headers['x-forwarded-for'] = opts.xff
  return new NextRequest('http://localhost/api/auth', {
    method: 'POST',
    headers,
    body: opts.body ?? JSON.stringify({ password }),
  })
}

async function statusOf(req: NextRequest): Promise<number> {
  return (await POST(req)).status
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
  vi.stubEnv('ADMIN_PASSWORD_HASH', '')
  vi.stubEnv('ADMIN_PASSWORD', 'correct-horse')
  vi.stubEnv('JWT_SECRET', 'test-secret-test-secret-test-secret')
  vi.stubEnv('TRUSTED_PROXY_HOPS', '')
  storeMock.mockReset().mockReturnValue({})
  // reset (not just clear) so a per-test implementation does not leak on; vitest
  // restores the implementation the mock was created with
  safeEqualMock.mockReset()
  compareMock.mockReset()
  vi.resetModules()
  POST = (await import('@/app/api/auth/route')).POST
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('limit and lockout', () => {
  it('answers 401 for the first five wrong passwords and 429 for the sixth', async () => {
    for (let i = 0; i < 5; i++) expect(await statusOf(login('wrong'))).toBe(401)
    const res = await POST(login('wrong'))
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe(String(WINDOW_MS / 1000))
    expect(await res.json()).toEqual({ error: 'Too many failed login attempts. Try again later.' })
  })

  it('does not check the password once the limit is reached, so the right one gets no answer either', async () => {
    for (let i = 0; i < 5; i++) await POST(login('wrong'))
    expect(safeEqualMock).toHaveBeenCalledTimes(5)
    const res = await POST(login('correct-horse'))
    expect(res.status).toBe(429)
    expect(safeEqualMock).toHaveBeenCalledTimes(5)
    expect(res.cookies.get('token')).toBeUndefined()
  })

  it('does not call bcrypt either when the limit is reached (hash from the store)', async () => {
    storeMock.mockReturnValue({ hash: await bcrypt.hash('stored-pass', BCRYPT_COST) })
    compareMock.mockClear()
    for (let i = 0; i < 5; i++) expect(await statusOf(login('wrong'))).toBe(401)
    expect(compareMock).toHaveBeenCalledTimes(5)
    expect(await statusOf(login('stored-pass'))).toBe(429)
    expect(compareMock).toHaveBeenCalledTimes(5)
  })

  it('counts down Retry-After as the window runs', async () => {
    for (let i = 0; i < 5; i++) await POST(login('wrong'))
    vi.advanceTimersByTime(10 * 60 * 1000)
    const res = await POST(login('wrong'))
    expect(res.headers.get('Retry-After')).toBe('300')
  })

  it('lets the client try again when the window has passed', async () => {
    for (let i = 0; i < 5; i++) await POST(login('wrong'))
    expect(await statusOf(login('correct-horse'))).toBe(429)
    vi.advanceTimersByTime(WINDOW_MS - 1)
    expect(await statusOf(login('correct-horse'))).toBe(429)
    vi.advanceTimersByTime(1)
    expect(await statusOf(login('correct-horse'))).toBe(200)
  })

  it('starts a fresh budget after the window, with five more failures', async () => {
    for (let i = 0; i < 5; i++) await POST(login('wrong'))
    vi.advanceTimersByTime(WINDOW_MS)
    for (let i = 0; i < 5; i++) expect(await statusOf(login('wrong'))).toBe(401)
    expect(await statusOf(login('wrong'))).toBe(429)
  })

  it('keeps clients apart: one locked-out client does not lock another', async () => {
    for (let i = 0; i < 5; i++) await POST(login('wrong', { peer: '10.0.0.1' }))
    expect(await statusOf(login('wrong', { peer: '10.0.0.1' }))).toBe(429)
    expect(await statusOf(login('correct-horse', { peer: '10.0.0.2' }))).toBe(200)
  })

  it('does not let parallel requests get past the limit before the first one has failed', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    storeMock.mockReturnValue({ hash: await bcrypt.hash('stored-pass', BCRYPT_COST) })
    compareMock.mockImplementation(async () => {
      await gate
      return false
    })
    const pending = Array.from({ length: 12 }, () => POST(login('guess')))
    // admission is decided synchronously, before any of the checks has finished
    await vi.advanceTimersByTimeAsync(0)
    release()
    const statuses = (await Promise.all(pending)).map((r) => r.status)
    expect(statuses.filter((s) => s === 401)).toHaveLength(5)
    expect(statuses.filter((s) => s === 429)).toHaveLength(7)
    expect(compareMock).toHaveBeenCalledTimes(5)
  })
})

describe('the session epoch the token is minted with', () => {
  // The password store is mocked here, so these pin which stored value reaches
  // the claim: the epoch read from the store, 0 when the key is absent.
  const epochOf = async (res: Response) => {
    const token = (res as unknown as { cookies: { get(k: string): { value: string } | undefined } }).cookies.get('token')?.value
    return (jwt.decode(token!) as { epoch?: unknown }).epoch
  }

  it.each([
    ['an empty store', {}, 0],
    ['epoch 0', { epoch: 0 }, 0],
    ['epoch 4 and no hash (env password in effect)', { epoch: 4 }, 4],
  ])('env password, %s: the claim is %i', async (_name, stored, expected) => {
    // a hash in the store would take precedence over the env password: this case has none
    storeMock.mockReturnValue(stored)
    const res = await POST(login('correct-horse'))
    expect(res.status).toBe(200)
    expect(await epochOf(res)).toBe(expected)
  })

  it('stored hash with epoch 7: the claim is 7', async () => {
    storeMock.mockReturnValue({ hash: await bcrypt.hash('stored-pass', BCRYPT_COST), epoch: 7 })
    const res = await POST(login('stored-pass'))
    expect(res.status).toBe(200)
    expect(await epochOf(res)).toBe(7)
  })

  it('stored hash without epoch: the claim is 0', async () => {
    storeMock.mockReturnValue({ hash: await bcrypt.hash('stored-pass', BCRYPT_COST) })
    expect(await epochOf(await POST(login('stored-pass')))).toBe(0)
  })

  it('takes the epoch read before the password check, not one that changed during it', async () => {
    storeMock.mockReturnValue({ hash: await bcrypt.hash('stored-pass', BCRYPT_COST), epoch: 2 })
    compareMock.mockImplementation(async () => {
      storeMock.mockReturnValue({ hash: 'x', epoch: 3 }) // a logout lands while bcrypt runs
      return true
    })
    expect(await epochOf(await POST(login('stored-pass')))).toBe(2)
  })
})

describe('success', () => {
  it('resets the client: four failures, a login, then a full budget again', async () => {
    for (let i = 0; i < 4; i++) expect(await statusOf(login('wrong'))).toBe(401)
    const ok = await POST(login('correct-horse'))
    expect(ok.status).toBe(200)
    expect(ok.cookies.get('token')?.value).toBeTruthy()
    for (let i = 0; i < 5; i++) expect(await statusOf(login('wrong'))).toBe(401)
    expect(await statusOf(login('wrong'))).toBe(429)
  })

  it('resets only the client that logged in', async () => {
    for (let i = 0; i < 4; i++) await POST(login('wrong', { peer: '10.0.0.1' }))
    for (let i = 0; i < 4; i++) await POST(login('wrong', { peer: '10.0.0.2' }))
    expect(await statusOf(login('correct-horse', { peer: '10.0.0.1' }))).toBe(200)
    // 10.0.0.2 has one attempt left
    expect(await statusOf(login('wrong', { peer: '10.0.0.2' }))).toBe(401)
    expect(await statusOf(login('wrong', { peer: '10.0.0.2' }))).toBe(429)
  })
})

describe('which requests use up an attempt', () => {
  it('invalid JSON and a missing password do not', async () => {
    for (let i = 0; i < 8; i++) {
      expect(await statusOf(login(undefined, { body: '{not json' }))).toBe(400)
      expect(await statusOf(login(''))).toBe(400)
    }
    for (let i = 0; i < 5; i++) expect(await statusOf(login('wrong'))).toBe(401)
    expect(await statusOf(login('wrong'))).toBe(429)
  })

  it('an unreadable password store (500) does not', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    storeMock.mockImplementation(() => {
      throw new Error('boom')
    })
    for (let i = 0; i < 8; i++) expect(await statusOf(login('wrong'))).toBe(500)
    storeMock.mockReturnValue({})
    expect(await statusOf(login('correct-horse'))).toBe(200)
  })

  it('production without any configured password (500) does not', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('ADMIN_PASSWORD', '')
    for (let i = 0; i < 8; i++) expect(await statusOf(login('wrong'))).toBe(500)
    vi.stubEnv('ADMIN_PASSWORD', 'correct-horse')
    expect(await statusOf(login('correct-horse'))).toBe(200)
  })
})

describe('password sources', () => {
  it('compares ADMIN_PASSWORD through the timing-safe compare', async () => {
    expect(await statusOf(login('wrong'))).toBe(401)
    expect(safeEqualMock).toHaveBeenLastCalledWith('wrong', 'correct-horse')
    expect(await statusOf(login('correct-horse'))).toBe(200)
    expect(safeEqualMock).toHaveBeenLastCalledWith('correct-horse', 'correct-horse')
    expect(compareMock).not.toHaveBeenCalled()
  })

  it('a password of another length is rejected, not an error', async () => {
    expect(await statusOf(login('x'))).toBe(401)
    expect(await statusOf(login('correct-horse-and-more'))).toBe(401)
  })

  it('ADMIN_PASSWORD_HASH wins over ADMIN_PASSWORD and goes through bcrypt', async () => {
    vi.stubEnv('ADMIN_PASSWORD_HASH', await bcrypt.hash('hash-pass', BCRYPT_COST))
    compareMock.mockClear()
    expect(await statusOf(login('correct-horse'))).toBe(401)
    expect(await statusOf(login('hash-pass'))).toBe(200)
    expect(safeEqualMock).not.toHaveBeenCalled()
  })

  it('the stored hash wins over both environment variables', async () => {
    vi.stubEnv('ADMIN_PASSWORD_HASH', await bcrypt.hash('hash-pass', BCRYPT_COST))
    storeMock.mockReturnValue({ hash: await bcrypt.hash('stored-pass', BCRYPT_COST) })
    expect(await statusOf(login('hash-pass'))).toBe(401)
    expect(await statusOf(login('correct-horse'))).toBe(401)
    expect(await statusOf(login('stored-pass'))).toBe(200)
  })

  it('outside production, without any password, the dev default is checked timing-safe', async () => {
    vi.stubEnv('ADMIN_PASSWORD', '')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await statusOf(login('nope'))).toBe(401)
    expect(safeEqualMock).toHaveBeenLastCalledWith('nope', 'admin')
    expect(await statusOf(login('admin'))).toBe(200)
  })

  it('does not log the dev-default warning for a refused (429) request', async () => {
    vi.stubEnv('ADMIN_PASSWORD', '')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (let i = 0; i < 5; i++) await POST(login('nope'))
    expect(warn).toHaveBeenCalledTimes(5)
    await POST(login('nope'))
    expect(warn).toHaveBeenCalledTimes(5)
  })
})

describe('client key: TRUSTED_PROXY_HOPS and X-Forwarded-For', () => {
  // Six wrong attempts from one peer, X-Forwarded-For per attempt from `xff(i)`.
  // Returns whether the sixth was refused, i.e. all six landed in one bucket.
  async function sameBucket(xff: (i: number) => string | undefined, peer: string | null = '10.0.0.1') {
    for (let i = 0; i < 5; i++) await POST(login('wrong', { peer, xff: xff(i) }))
    return (await statusOf(login('wrong', { peer, xff: xff(5) }))) === 429
  }

  describe.each([
    ['absent', undefined],
    ['empty', ''],
    ['0', '0'],
    ['invalid text', 'many'],
    ['negative', '-1'],
    ['fractional', '1.5'],
  ])('TRUSTED_PROXY_HOPS %s -> the header is ignored', (_name, value) => {
    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      if (value === undefined) vi.stubEnv('TRUSTED_PROXY_HOPS', undefined as unknown as string)
      else vi.stubEnv('TRUSTED_PROXY_HOPS', value)
    })

    it('rotating forged X-Forwarded-For values does not escape the bucket', async () => {
      expect(await sameBucket((i) => `203.0.113.${i + 1}`)).toBe(true)
    })

    it('a request without the header lands in the same bucket as one with it', async () => {
      expect(await sameBucket((i) => (i % 2 ? undefined : '203.0.113.9'))).toBe(true)
    })
  })

  it('an invalid value is logged once, however many logins follow', async () => {
    vi.stubEnv('TRUSTED_PROXY_HOPS', 'many')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (let i = 0; i < 3; i++) await POST(login('wrong'))
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('TRUSTED_PROXY_HOPS'))).toHaveLength(1)
  })

  describe('TRUSTED_PROXY_HOPS 1', () => {
    beforeEach(() => vi.stubEnv('TRUSTED_PROXY_HOPS', '1'))

    it('a spoofed leftmost entry does not change the key', async () => {
      expect(await sameBucket((i) => `203.0.113.${i + 1}, 198.51.100.50`)).toBe(true)
    })

    it('different rightmost entries are different clients', async () => {
      for (let i = 0; i < 5; i++) await POST(login('wrong', { xff: '198.51.100.50' }))
      expect(await statusOf(login('wrong', { xff: '198.51.100.50' }))).toBe(429)
      expect(await statusOf(login('correct-horse', { xff: '198.51.100.51' }))).toBe(200)
    })

    it('a request without the header is keyed by the peer', async () => {
      expect(await sameBucket(() => undefined)).toBe(true)
      expect(await statusOf(login('correct-horse', { peer: '10.0.0.2', xff: '203.0.113.1' }))).toBe(200)
    })
  })

  describe('TRUSTED_PROXY_HOPS 2', () => {
    beforeEach(() => vi.stubEnv('TRUSTED_PROXY_HOPS', '2'))

    it('keys on the second entry from the right', async () => {
      expect(await sameBucket((i) => `9.9.9.9, 203.0.113.${i + 1}, 192.0.2.1`)).toBe(false)
      expect(await sameBucket((i) => `7.7.7.${i}, 198.51.100.77, 192.0.2.1`, '10.0.0.3')).toBe(true)
    })

    it('fewer entries than hops falls back to the peer, however the header is forged', async () => {
      expect(await sameBucket((i) => `203.0.113.${i + 1}`)).toBe(true)
    })
  })

  it('without a peer address all clients share one bucket, whatever they send', async () => {
    expect(await sameBucket((i) => `203.0.113.${i + 1}`, null)).toBe(true)
    // even a client with a distinct peer-less request is refused: the shared bucket is used up
    expect(await statusOf(login('correct-horse', { peer: null, xff: '198.51.100.9' }))).toBe(429)
  })

  it('without a peer address and hops 1 the trusted entry is still used', async () => {
    vi.stubEnv('TRUSTED_PROXY_HOPS', '1')
    for (let i = 0; i < 5; i++) await POST(login('wrong', { peer: null, xff: '198.51.100.50' }))
    expect(await statusOf(login('wrong', { peer: null, xff: '198.51.100.50' }))).toBe(429)
    expect(await statusOf(login('correct-horse', { peer: null, xff: '198.51.100.51' }))).toBe(200)
  })
})

describe('IPv6 clients', () => {
  it('addresses of one /64 share an attempt budget', async () => {
    for (let i = 1; i <= 5; i++) expect(await statusOf(login('wrong', { peer: `2001:db8:1:2::${i}` }))).toBe(401)
    expect(await statusOf(login('wrong', { peer: '2001:db8:1:2:aaaa:bbbb:cccc:dddd' }))).toBe(429)
    expect(await statusOf(login('correct-horse', { peer: '2001:db8:1:3::1' }))).toBe(200)
  })

  it('the /64s of one /48 share a larger budget of 50, so rotating through them does not get unlimited guesses', async () => {
    for (let i = 0; i < 50; i++) {
      expect(await statusOf(login('wrong', { peer: `2001:db8:1:${i.toString(16)}::1` }))).toBe(401)
    }
    expect(await statusOf(login('wrong', { peer: '2001:db8:1:ffff::1' }))).toBe(429)
    expect(await statusOf(login('correct-horse', { peer: '2001:db8:1:fffe::1' }))).toBe(429)
    // another /48 and an IPv4 client are not affected
    expect(await statusOf(login('correct-horse', { peer: '2001:db8:2::1' }))).toBe(200)
    expect(await statusOf(login('correct-horse', { peer: '203.0.113.5' }))).toBe(200)
  })

  it('a success resets the /48 as well', async () => {
    for (let i = 0; i < 49; i++) await POST(login('wrong', { peer: `2001:db8:1:${i.toString(16)}::1` }))
    expect(await statusOf(login('correct-horse', { peer: '2001:db8:1:ff::1' }))).toBe(200)
    for (let i = 0; i < 49; i++) expect(await statusOf(login('wrong', { peer: `2001:db8:1:${(i + 100).toString(16)}::1` }))).toBe(401)
  })
})


describe('known-good clients while the limiter is saturated by a flood', () => {
  // Fill the (singleton) limiter with 10,000 locked-out clients, as a flood of many
  // addresses would, through the same module instance the route uses.
  async function flood(): Promise<void> {
    const { loginRateLimiter, LOGIN_MAX_TRACKED_KEYS, LOGIN_MAX_ATTEMPTS } = await import('@/lib/login-rate-limit')
    for (let i = 0; i < LOGIN_MAX_TRACKED_KEYS; i++) {
      for (let j = 0; j < LOGIN_MAX_ATTEMPTS; j++) loginRateLimiter.acquire(`flood-${i}`)
    }
    expect(loginRateLimiter.size).toBe(LOGIN_MAX_TRACKED_KEYS)
  }

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('a key that logged in before the flood gets in with the right password', async () => {
    expect(await statusOf(login('correct-horse', { peer: '10.0.0.1' }))).toBe(200)
    await flood()
    expect(await statusOf(login('wrong', { peer: '10.0.0.77' }))).toBe(401) // a stranger takes the shared token
    expect(await statusOf(login('correct-horse', { peer: '10.0.0.78' }))).toBe(429) // so strangers are out
    expect(await statusOf(login('correct-horse', { peer: '10.0.0.1' }))).toBe(200)
  })

  it('a wrong password from a known key is 401, and the next attempt within 10 s is 429 with Retry-After', async () => {
    await POST(login('correct-horse', { peer: '10.0.0.1' }))
    await flood()
    expect(await statusOf(login('wrong', { peer: '10.0.0.1' }))).toBe(401)
    const refused = await POST(login('correct-horse', { peer: '10.0.0.1' }))
    expect(refused.status).toBe(429)
    expect(refused.headers.get('Retry-After')).toBe('10')
    vi.advanceTimersByTime(10_000)
    expect(await statusOf(login('correct-horse', { peer: '10.0.0.1' }))).toBe(200)
  })

  it('an unknown key stays on the shared overflow bucket: one attempt, then 429', async () => {
    await POST(login('correct-horse', { peer: '10.0.0.1' }))
    await flood()
    expect(await statusOf(login('wrong', { peer: '10.0.0.2' }))).toBe(401) // the shared token
    const refused = await POST(login('correct-horse', { peer: '10.0.0.3' }))
    expect(refused.status).toBe(429)
    expect(refused.headers.get('Retry-After')).toBe('1')
  })

  it('a failed login never makes a key known', async () => {
    await flood()
    expect(await statusOf(login('wrong', { peer: '10.0.0.9' }))).toBe(401) // takes the shared token
    expect(await statusOf(login('correct-horse', { peer: '10.0.0.9' }))).toBe(429)
  })

  it('two different known keys within 2 s: the second is refused, then admitted', async () => {
    await POST(login('correct-horse', { peer: '10.0.0.1' }))
    await POST(login('correct-horse', { peer: '10.0.0.2' }))
    await flood()
    expect(await statusOf(login('wrong', { peer: '10.0.0.1' }))).toBe(401)
    const refused = await POST(login('correct-horse', { peer: '10.0.0.2' }))
    expect(refused.status).toBe(429)
    expect(refused.headers.get('Retry-After')).toBe('2')
    vi.advanceTimersByTime(2000)
    expect(await statusOf(login('correct-horse', { peer: '10.0.0.2' }))).toBe(200)
  })

  it('an IPv6 client that logged in covers its /48: another /64 of it gets in, another /48 does not', async () => {
    expect(await statusOf(login('correct-horse', { peer: '2001:db8:1:2::1' }))).toBe(200)
    await flood()
    expect(await statusOf(login('wrong', { peer: '2001:db8:2::1' }))).toBe(401) // the shared token
    expect(await statusOf(login('correct-horse', { peer: '2001:db8:2:5::1' }))).toBe(429)
    expect(await statusOf(login('correct-horse', { peer: '2001:db8:1:7::1' }))).toBe(200)
  })
})

describe('body size cap and lockout before the body is read', () => {
  // A stream body needs `duplex: 'half'`, which NextRequest's init type does not list.
  type NextInit = NonNullable<ConstructorParameters<typeof NextRequest>[1]>
  const CAP = 8 * 1024
  const encoder = new TextEncoder()

  // A request whose body is a stream that counts how many bytes were pulled from
  // it (highWaterMark 0: nothing is produced before the reader asks for it).
  function streamed(opts: {
    chunks: Uint8Array[] | (() => Uint8Array | undefined)
    contentLength?: number
    peer?: string
  }) {
    const state = { pulled: 0, pulls: 0, cancelled: false }
    let i = 0
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          state.pulls += 1
          const chunk = typeof opts.chunks === 'function' ? opts.chunks() : opts.chunks[i++]
          if (chunk === undefined) return controller.close()
          state.pulled += chunk.byteLength
          controller.enqueue(chunk)
        },
        cancel() {
          state.cancelled = true
        },
      },
      { highWaterMark: 0 },
    )
    const headers: Record<string, string> = { [PEER_ADDR_HEADER]: opts.peer ?? '10.0.0.1' }
    if (opts.contentLength !== undefined) headers['content-length'] = String(opts.contentLength)
    const req = new NextRequest('http://localhost/api/auth', {
      method: 'POST',
      headers,
      body: stream,
      duplex: 'half',
    } as NextInit)
    return { req, state }
  }

  // Bytes of 'a', one per chunk, 4 x the cap in all: finite, so a reader that
  // never stops at the cap ends with the stream instead of running on.
  const oneByteChunks = () => {
    let left = 4 * CAP
    return () => (left-- > 0 ? encoder.encode('a') : undefined)
  }
  const json = (password: unknown) => encoder.encode(JSON.stringify({ password }))
  async function lockOut(peer = '10.0.0.1') {
    for (let i = 0; i < 5; i++) expect(await statusOf(login('wrong', { peer }))).toBe(401)
  }
  async function stillHasFiveAttempts() {
    for (let i = 0; i < 5; i++) expect(await statusOf(login('wrong'))).toBe(401)
    expect(await statusOf(login('wrong'))).toBe(429)
  }

  describe('declared Content-Length over the cap', () => {
    it('is 413 and the body stream is never read', async () => {
      const { req, state } = streamed({ chunks: [json('correct-horse')], contentLength: CAP + 1 })
      const res = await POST(req)
      expect(res.status).toBe(413)
      expect(await res.json()).toEqual({ error: 'Request body too large' })
      expect(state.pulls).toBe(0)
      expect(state.pulled).toBe(0)
    })

    it('uses up no attempt', async () => {
      for (let i = 0; i < 8; i++) {
        const { req } = streamed({ chunks: [json('wrong')], contentLength: CAP + 1 })
        expect((await POST(req)).status).toBe(413)
      }
      await stillHasFiveAttempts()
    })

    it('a Content-Length of exactly the cap is read', async () => {
      const { req, state } = streamed({ chunks: [json('correct-horse')], contentLength: CAP })
      expect((await POST(req)).status).toBe(200)
      expect(state.pulls).toBeGreaterThan(0)
    })

    it('a Content-Length that is not a number is ignored and the stream counter decides', async () => {
      const { req, state } = streamed({ chunks: oneByteChunks(), contentLength: undefined })
      req.headers.set('content-length', 'many')
      expect((await POST(req)).status).toBe(413)
      expect(state.pulled).toBe(CAP + 1)
    })
  })

  describe('chunked body over the cap, no Content-Length', () => {
    it('is 413 and at most cap + 1 bytes are read before the stream is cancelled', async () => {
      const { req, state } = streamed({ chunks: oneByteChunks() })
      const res = await POST(req)
      expect(res.status).toBe(413)
      expect(state.pulled).toBe(CAP + 1)
      expect(state.cancelled).toBe(true)
    })

    it('with larger chunks the read stops at the chunk that crosses the cap', async () => {
      const chunk = new Uint8Array(3000).fill(97)
      let left = 20
      const { req, state } = streamed({ chunks: () => (left-- > 0 ? chunk : undefined) })
      expect((await POST(req)).status).toBe(413)
      // 3 chunks = 9000 bytes cross the cap of 8192; a fourth is never pulled
      expect(state.pulled).toBe(9000)
    })

    it('uses up no attempt', async () => {
      for (let i = 0; i < 8; i++) {
        const { req } = streamed({ chunks: oneByteChunks() })
        expect((await POST(req)).status).toBe(413)
      }
      await stillHasFiveAttempts()
    })
  })

  describe('under or at the cap', () => {
    it('a body of exactly the cap that is valid JSON works', async () => {
      vi.stubEnv('ADMIN_PASSWORD', 'p'.repeat(CAP - '{"password":""}'.length))
      const body = JSON.stringify({ password: 'p'.repeat(CAP - '{"password":""}'.length) })
      expect(Buffer.byteLength(body)).toBe(CAP)
      expect(await statusOf(login(undefined, { body }))).toBe(200)
    })

    it('one byte over the cap is 413 even for valid JSON', async () => {
      const body = JSON.stringify({ password: 'p'.repeat(CAP - '{"password":""}'.length + 1) })
      expect(Buffer.byteLength(body)).toBe(CAP + 1)
      expect(await statusOf(login(undefined, { body }))).toBe(413)
    })

    it('a chunked body under the cap is joined and parsed', async () => {
      const text = JSON.stringify({ password: 'correct-horse' })
      const mid = 7
      const { req } = streamed({ chunks: [encoder.encode(text.slice(0, mid)), encoder.encode(text.slice(mid))] })
      expect((await POST(req)).status).toBe(200)
    })

    it('a multi-byte password is counted in bytes, not characters', async () => {
      const body = JSON.stringify({ password: 'ü'.repeat(CAP / 2) })
      expect(await statusOf(login(undefined, { body }))).toBe(413)
    })

    it('text that is not JSON is 400 "Invalid JSON", no attempt used', async () => {
      for (let i = 0; i < 8; i++) {
        const res = await POST(login(undefined, { body: '{not json' }))
        expect(res.status).toBe(400)
        expect(await res.json()).toEqual({ error: 'Invalid JSON' })
      }
      await stillHasFiveAttempts()
    })

    it('a body without bytes is invalid JSON (400), no attempt used', async () => {
      const req = new NextRequest('http://localhost/api/auth', { method: 'POST', headers: { [PEER_ADDR_HEADER]: '10.0.0.1' } })
      const res = await POST(req)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'Invalid JSON' })
      await stillHasFiveAttempts()
    })

    it('a body stream that fails is 400, no attempt used', async () => {
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.error(new Error('client went away'))
        },
      })
      const req = new NextRequest('http://localhost/api/auth', {
        method: 'POST',
        headers: { [PEER_ADDR_HEADER]: '10.0.0.1' },
        body: stream,
        duplex: 'half',
      } as NextInit)
      const res = await POST(req)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'Invalid JSON' })
      await stillHasFiveAttempts()
    })
  })

  describe('the password field', () => {
    it.each([
      ['a number', 12345],
      ['a boolean', true],
      ['an object', { a: 1 }],
      ['an array', ['correct-horse']],
    ])('%s is 400 and uses up no attempt', async (_name, value) => {
      for (let i = 0; i < 8; i++) {
        const res = await POST(login(value))
        expect(res.status).toBe(400)
        expect(await res.json()).toEqual({ error: 'Password must be a string' })
      }
      await stillHasFiveAttempts()
    })

    it.each([
      ['null', 'null'],
      ['an array', '["correct-horse"]'],
      ['a string', '"correct-horse"'],
      ['a number', '5'],
      ['an object without password', '{"pw":"correct-horse"}'],
      ['an object with a null password', '{"password":null}'],
    ])('a JSON body that is %s is 400 "Password required", no attempt used', async (_name, body) => {
      for (let i = 0; i < 8; i++) {
        const res = await POST(login(undefined, { body }))
        expect(res.status).toBe(400)
        expect(await res.json()).toEqual({ error: 'Password required' })
      }
      await stillHasFiveAttempts()
    })

    it('a string password that is wrong is still 401 and counted', async () => {
      expect(await statusOf(login('wrong'))).toBe(401)
    })
  })

  describe('a locked-out client is refused before the body is read', () => {
    it('429 with Retry-After and the body stream is never read, whatever its size', async () => {
      await lockOut()
      for (const contentLength of [undefined, 10, CAP, CAP + 1, 50 * 1024 * 1024]) {
        const { req, state } = streamed({ chunks: oneByteChunks(), contentLength })
        const res = await POST(req)
        expect(res.status).toBe(429)
        expect(res.headers.get('Retry-After')).toBe(String(WINDOW_MS / 1000))
        expect(state.pulls).toBe(0)
      }
    })

    it('still answers 429 when the body is not JSON or has no password', async () => {
      await lockOut()
      expect(await statusOf(login(undefined, { body: '{not json' }))).toBe(429)
      expect(await statusOf(login(''))).toBe(429)
      expect(await statusOf(login(12345))).toBe(429)
    })

    it('a lockout does not hide behind a password store that cannot be read (500)', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      await lockOut()
      storeMock.mockImplementation(() => {
        throw new Error('boom')
      })
      expect(await statusOf(login('wrong'))).toBe(429)
    })

    it('another client is still read normally', async () => {
      await lockOut('10.0.0.1')
      const { req, state } = streamed({ chunks: [json('correct-horse')], peer: '10.0.0.2' })
      expect((await POST(req)).status).toBe(200)
      expect(state.pulls).toBeGreaterThan(0)
    })

    it('a client that is not locked out has its oversized body refused with 413, not 429', async () => {
      await POST(login('wrong'))
      const { req } = streamed({ chunks: oneByteChunks() })
      expect((await POST(req)).status).toBe(413)
    })

    it('after the window the client is read again', async () => {
      await lockOut()
      vi.advanceTimersByTime(WINDOW_MS)
      const { req, state } = streamed({ chunks: [json('correct-horse')] })
      expect((await POST(req)).status).toBe(200)
      expect(state.pulls).toBeGreaterThan(0)
    })

    it('413 and 400 answers for a client with one attempt left do not count, the check itself uses none', async () => {
      // four failures: still one attempt left, so the read-only check lets it through
      for (let i = 0; i < 4; i++) expect(await statusOf(login('wrong'))).toBe(401)
      for (let i = 0; i < 4; i++) {
        const { req } = streamed({ chunks: oneByteChunks() })
        expect((await POST(req)).status).toBe(413)
        expect(await statusOf(login(undefined, { body: '{not json' }))).toBe(400)
      }
      expect(await statusOf(login('wrong'))).toBe(401) // the one attempt left
      expect(await statusOf(login('wrong'))).toBe(429)
    })
  })

  describe('the 500 paths with a lock', () => {
    it('production without a configured password: a locked-out client gets 429, not 500', async () => {
      await lockOut()
      vi.stubEnv('NODE_ENV', 'production')
      vi.stubEnv('ADMIN_PASSWORD', '')
      expect(await statusOf(login('wrong'))).toBe(429)
    })

    it('production without a configured password: a client that is not locked out still gets 500', async () => {
      await lockOut('10.0.0.1')
      vi.stubEnv('NODE_ENV', 'production')
      vi.stubEnv('ADMIN_PASSWORD', '')
      expect(await statusOf(login('wrong', { peer: '10.0.0.2' }))).toBe(500)
    })
  })
})
