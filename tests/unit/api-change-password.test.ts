/**
 * Unit tests for src/app/api/auth/change-password/route.ts
 *
 * Auth is mocked (@/lib/auth) and toggled per test. Data-store is REAL, but
 * DATA_DIR is a module-level const captured at import time (see
 * tests/unit/data-store.test.ts), so the route module (which transitively
 * imports data-store) must be reloaded per test via vi.resetModules() +
 * dynamic import AFTER vi.stubEnv, mirroring tests/unit/agent-ws-handler.test.ts.
 * The vi.mock('@/lib/auth', ...) factory is NOT re-invoked by resetModules,
 * so the statically-imported `isAuthenticated` mock reference stays valid.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import fs from 'fs'
import path from 'path'
import os from 'os'
import bcrypt from 'bcryptjs'

vi.mock('@/lib/auth', () => ({
  isAuthenticated: vi.fn(),
}))

import { isAuthenticated } from '@/lib/auth'

const authMock = vi.mocked(isAuthenticated)

// Fixture hashes use the minimum practical bcrypt cost: bcryptjs is pure
// JavaScript, and cost 12 fixtures (4096 rounds each) made these tests time
// out under the full coverage run. The cost is encoded in the hash, so
// bcrypt.compare in the route verifies a cost-4 hash exactly like a cost-12
// one; the behaviour under test does not depend on the cost.
const TEST_BCRYPT_COST = 4

// Successful password changes run the route's own cost-12 bcrypt.hash for
// the new password, which is slow under coverage instrumentation; give
// those tests an explicit budget instead of vitest's 5 s default.
const ROUTE_HASH_TIMEOUT_MS = 20_000

function makeRequest(body: unknown | string): NextRequest {
  return new NextRequest('http://localhost/api/auth/change-password', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

let tmpDir: string
let POST: typeof import('@/app/api/auth/change-password/route').POST
let writePasswordConfig: typeof import('@/lib/data-store').writePasswordConfig
let readPasswordConfig: typeof import('@/lib/data-store').readPasswordConfig

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-routes-'))
  vi.stubEnv('CLAWD_MONITOR_DATA_DIR', tmpDir)
  vi.stubEnv('ADMIN_PASSWORD_HASH', '')
  vi.stubEnv('ADMIN_PASSWORD', '')
  vi.resetModules()
  authMock.mockReset()

  const dataStoreMod = await import('@/lib/data-store')
  writePasswordConfig = dataStoreMod.writePasswordConfig
  readPasswordConfig = dataStoreMod.readPasswordConfig

  const routeMod = await import('@/app/api/auth/change-password/route')
  POST = routeMod.POST
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.resetModules()
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('POST /api/auth/change-password', () => {
  it('returns 401 when not authenticated', async () => {
    authMock.mockReturnValue(false)
    const res = await POST(makeRequest({ currentPassword: 'a', newPassword: 'newpassword', confirmPassword: 'newpassword' }))
    expect(res.status).toBe(401)
    const json = await res.json()
    expect(json.error).toBe('Unauthorized')
  })

  it('returns 400 on invalid JSON body', async () => {
    authMock.mockReturnValue(true)
    const res = await POST(makeRequest('not json'))
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toBe('Invalid JSON')
  })

  it('returns 400 when currentPassword is missing', async () => {
    authMock.mockReturnValue(true)
    const res = await POST(makeRequest({ newPassword: 'newpassword', confirmPassword: 'newpassword' }))
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toBe('All fields required')
  })

  it('returns 400 when newPassword is missing', async () => {
    authMock.mockReturnValue(true)
    const res = await POST(makeRequest({ currentPassword: 'admin', confirmPassword: 'newpassword' }))
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toBe('All fields required')
  })

  it('returns 400 when confirmPassword is missing', async () => {
    authMock.mockReturnValue(true)
    const res = await POST(makeRequest({ currentPassword: 'admin', newPassword: 'newpassword' }))
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toBe('All fields required')
  })

  it('returns 400 when newPassword is shorter than 8 characters', async () => {
    authMock.mockReturnValue(true)
    const res = await POST(makeRequest({ currentPassword: 'admin', newPassword: 'short', confirmPassword: 'short' }))
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toBe('Password must be at least 8 characters')
  })

  it('returns 400 when newPassword is not a string', async () => {
    authMock.mockReturnValue(true)
    for (const bad of [12345678, ['abcdefgh'], { length: 20 }, true]) {
      const res = await POST(makeRequest({ currentPassword: 'admin', newPassword: bad, confirmPassword: bad }))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('Password must be at least 8 characters')
    }
    expect(readPasswordConfig().hash).toBeUndefined()
  })

  describe('72-byte limit (bcrypt only uses the first 72 bytes)', () => {
    const post = (newPassword: string) =>
      POST(makeRequest({ currentPassword: 'oldpass', newPassword, confirmPassword: newPassword }))

    beforeEach(async () => {
      authMock.mockReturnValue(true)
      writePasswordConfig({ hash: await bcrypt.hash('oldpass', TEST_BCRYPT_COST) })
    })

    it('accepts 72 ASCII bytes and the stored hash verifies it', async () => {
      const pw = 'a'.repeat(72)
      const res = await post(pw)
      expect(res.status).toBe(200)
      await expect(bcrypt.compare(pw, readPasswordConfig().hash!)).resolves.toBe(true)
    }, ROUTE_HASH_TIMEOUT_MS)

    it('refuses 73 ASCII bytes with a message naming the byte limit, and keeps the old password', async () => {
      const before = readPasswordConfig().hash
      const res = await post('a'.repeat(73))
      expect(res.status).toBe(400)
      const { error } = await res.json()
      expect(error).toContain('72 bytes')
      expect(error).toContain('2 to 4 bytes')
      expect(readPasswordConfig().hash).toBe(before)
    })

    it('counts bytes, not characters: 24 three-byte characters (72 bytes) are accepted and verify', async () => {
      const pw = '\u20ac'.repeat(24)
      expect(pw.length).toBe(24)
      expect(Buffer.byteLength(pw, 'utf8')).toBe(72)
      const res = await post(pw)
      expect(res.status).toBe(200)
      await expect(bcrypt.compare(pw, readPasswordConfig().hash!)).resolves.toBe(true)
    }, ROUTE_HASH_TIMEOUT_MS)

    it('refuses 25 three-byte characters (75 bytes, only 25 characters)', async () => {
      const pw = '\u20ac'.repeat(25)
      expect(pw.length).toBe(25)
      const res = await post(pw)
      expect(res.status).toBe(400)
      expect((await res.json()).error).toContain('72 bytes')
    })

    it('counts a surrogate pair (4 bytes, 2 UTF-16 units) as 4 bytes: 18 emoji are 72 bytes, 19 are not', async () => {
      const ok = await post('\u{1F600}'.repeat(18))
      expect(ok.status).toBe(200)
      const tooLong = await post('\u{1F600}'.repeat(19))
      expect(tooLong.status).toBe(400)
    }, ROUTE_HASH_TIMEOUT_MS)

    it('checks the length of 8 characters before the byte limit: 7 characters stay a short-password error', async () => {
      const res = await post('abcdefg')
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('Password must be at least 8 characters')
    })
  })

  it('returns 400 when newPassword and confirmPassword do not match', async () => {
    authMock.mockReturnValue(true)
    const res = await POST(makeRequest({ currentPassword: 'admin', newPassword: 'newpassword', confirmPassword: 'different' }))
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toBe('Passwords do not match')
  })

  it('returns 401 when currentPassword does not match the stored bcrypt hash', async () => {
    authMock.mockReturnValue(true)
    writePasswordConfig({ hash: await bcrypt.hash('oldpass', TEST_BCRYPT_COST) })
    const res = await POST(makeRequest({ currentPassword: 'wrongpass', newPassword: 'newpassword', confirmPassword: 'newpassword' }))
    expect(res.status).toBe(401)
    const json = await res.json()
    expect(json.error).toBe('Current password is incorrect')
  })

  it('returns 200 and persists a new bcrypt hash when currentPassword matches the stored hash', async () => {
    authMock.mockReturnValue(true)
    writePasswordConfig({ hash: await bcrypt.hash('oldpass', TEST_BCRYPT_COST) })
    const res = await POST(makeRequest({ currentPassword: 'oldpass', newPassword: 'newpassword', confirmPassword: 'newpassword' }))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toEqual({ ok: true })

    const config = readPasswordConfig()
    expect(config.hash).toBeTruthy()
    expect(config.hash).not.toBe('newpassword')
    await expect(bcrypt.compare('newpassword', config.hash!)).resolves.toBe(true)
    await expect(bcrypt.compare('oldpass', config.hash!)).resolves.toBe(false)
    // The route, unlike the fixtures above, must persist a full-cost hash.
    expect(bcrypt.getRounds(config.hash!)).toBe(12)
  }, ROUTE_HASH_TIMEOUT_MS)

  it('verifies currentPassword against ADMIN_PASSWORD_HASH env when no stored config hash exists', async () => {
    authMock.mockReturnValue(true)
    vi.stubEnv('ADMIN_PASSWORD_HASH', await bcrypt.hash('envhashpass', TEST_BCRYPT_COST))
    vi.resetModules()
    const routeMod = await import('@/app/api/auth/change-password/route')
    const res = await routeMod.POST(makeRequest({ currentPassword: 'envhashpass', newPassword: 'newpassword', confirmPassword: 'newpassword' }))
    expect(res.status).toBe(200)
  }, ROUTE_HASH_TIMEOUT_MS)

  it('rejects a wrong currentPassword when only ADMIN_PASSWORD_HASH env is set', async () => {
    authMock.mockReturnValue(true)
    vi.stubEnv('ADMIN_PASSWORD_HASH', await bcrypt.hash('envhashpass', TEST_BCRYPT_COST))
    vi.resetModules()
    const routeMod = await import('@/app/api/auth/change-password/route')
    const res = await routeMod.POST(makeRequest({ currentPassword: 'wrong', newPassword: 'newpassword', confirmPassword: 'newpassword' }))
    expect(res.status).toBe(401)
  })

  it('verifies currentPassword against plaintext ADMIN_PASSWORD env when no config hash or ADMIN_PASSWORD_HASH exists', async () => {
    authMock.mockReturnValue(true)
    vi.stubEnv('ADMIN_PASSWORD', 'plainenvpass')
    vi.resetModules()
    const routeMod = await import('@/app/api/auth/change-password/route')
    const res = await routeMod.POST(makeRequest({ currentPassword: 'plainenvpass', newPassword: 'newpassword', confirmPassword: 'newpassword' }))
    expect(res.status).toBe(200)
  }, ROUTE_HASH_TIMEOUT_MS)

  it('rejects a wrong currentPassword when only plaintext ADMIN_PASSWORD env is set', async () => {
    authMock.mockReturnValue(true)
    vi.stubEnv('ADMIN_PASSWORD', 'plainenvpass')
    vi.resetModules()
    const routeMod = await import('@/app/api/auth/change-password/route')
    const res = await routeMod.POST(makeRequest({ currentPassword: 'wrong', newPassword: 'newpassword', confirmPassword: 'newpassword' }))
    expect(res.status).toBe(401)
  })

  it('falls back to the dev default "admin" when no config hash and no env vars are set', async () => {
    authMock.mockReturnValue(true)
    const res = await POST(makeRequest({ currentPassword: 'admin', newPassword: 'newpassword', confirmPassword: 'newpassword' }))
    expect(res.status).toBe(200)
  }, ROUTE_HASH_TIMEOUT_MS)

  it('rejects a wrong currentPassword against the dev default when nothing is configured', async () => {
    authMock.mockReturnValue(true)
    const res = await POST(makeRequest({ currentPassword: 'notadmin', newPassword: 'newpassword', confirmPassword: 'newpassword' }))
    expect(res.status).toBe(401)
  })
})

type HashFn = (s: string, salt: string | number, cb?: (err: Error | null, hash: string) => void) => Promise<string>

/**
 * A bcrypt.hash replacement for the route's own cost-12 call: it runs `inBetween`
 * first (something that lands in the file while the route is still hashing),
 * then hashes at the test cost. bcryptjs calls bcrypt.hash again from inside
 * (with a ready salt and a callback), and that call must reach the real one.
 */
function duringHash(realHash: HashFn, inBetween: () => Promise<void>) {
  return async (s: string, salt: string | number, cb?: (err: Error | null, hash: string) => void) => {
    if (typeof cb === 'function' || typeof salt === 'string') return realHash(s, salt, cb) as Promise<string>
    await inBetween()
    return realHash(s, bcrypt.genSaltSync(TEST_BCRYPT_COST))
  }
}

describe('session epoch on a password change', () => {
  const body = { currentPassword: 'oldpass', newPassword: 'newpassword', confirmPassword: 'newpassword' }
  const passwordFile = () => path.join(tmpDir, 'password.json')
  const rawFile = () => fs.readFileSync(passwordFile(), 'utf-8')
  const storedJson = () => JSON.parse(rawFile()) as Record<string, unknown>

  beforeEach(() => {
    authMock.mockReturnValue(true)
  })

  it('writes the new hash and epoch + 1 in one file, and nothing else', async () => {
    writePasswordConfig({ hash: await bcrypt.hash('oldpass', TEST_BCRYPT_COST) })
    const res = await POST(makeRequest(body))
    expect(res.status).toBe(200)
    expect(Object.keys(storedJson()).sort()).toEqual(['epoch', 'hash'])
    expect(storedJson().epoch).toBe(1)
    await expect(bcrypt.compare('newpassword', storedJson().hash as string)).resolves.toBe(true)
  }, ROUTE_HASH_TIMEOUT_MS)

  it('keeps the increment of an existing epoch: 3 becomes 4, not 1', async () => {
    writePasswordConfig({ hash: await bcrypt.hash('oldpass', TEST_BCRYPT_COST), epoch: 3 })
    expect((await POST(makeRequest(body))).status).toBe(200)
    expect(readPasswordConfig().epoch).toBe(4)
  }, ROUTE_HASH_TIMEOUT_MS)

  it('with the env password and no password.json, creates the file with hash and epoch 1', async () => {
    vi.stubEnv('ADMIN_PASSWORD', 'oldpass')
    vi.resetModules()
    const routeMod = await import('@/app/api/auth/change-password/route')
    const res = await routeMod.POST(makeRequest(body))
    expect(res.status).toBe(200)
    expect(Object.keys(storedJson()).sort()).toEqual(['epoch', 'hash'])
    expect(storedJson().epoch).toBe(1)
  }, ROUTE_HASH_TIMEOUT_MS)

  it('ends the sessions: a token captured before is refused, one minted after is accepted', async () => {
    vi.stubEnv('JWT_SECRET', 'test-secret-test-secret-test-secret')
    writePasswordConfig({ hash: await bcrypt.hash('oldpass', TEST_BCRYPT_COST), epoch: 2 })
    const real = await vi.importActual<typeof import('@/lib/auth')>('@/lib/auth')
    const captured = real.generateToken({ sub: 'admin' })
    expect(real.verifyToken(captured)).not.toBeNull()

    expect((await POST(makeRequest(body))).status).toBe(200)

    expect(real.verifyToken(captured)).toBeNull()
    const fresh = real.generateToken({ sub: 'admin' })
    expect(real.verifyToken(fresh)?.epoch).toBe(3)
  }, ROUTE_HASH_TIMEOUT_MS)

  it('leaves the file as it was on a wrong current password', async () => {
    writePasswordConfig({ hash: await bcrypt.hash('oldpass', TEST_BCRYPT_COST), epoch: 5 })
    const before = rawFile()
    const res = await POST(makeRequest({ ...body, currentPassword: 'wrongpass' }))
    expect(res.status).toBe(401)
    expect(rawFile()).toBe(before)
  })

  it('leaves the file as it was on every validation error', async () => {
    writePasswordConfig({ hash: await bcrypt.hash('oldpass', TEST_BCRYPT_COST), epoch: 5 })
    const before = rawFile()
    for (const bad of [
      { ...body, newPassword: undefined },
      { ...body, currentPassword: undefined },
      { ...body, confirmPassword: undefined },
      { ...body, newPassword: 'short', confirmPassword: 'short' },
      { ...body, newPassword: 'a'.repeat(73), confirmPassword: 'a'.repeat(73) },
      { ...body, confirmPassword: 'different' },
      'not json',
    ]) {
      const res = await POST(makeRequest(bad))
      expect(res.status).toBe(400)
      expect(rawFile()).toBe(before)
    }
  })

  it('answers 401 and leaves the file as it was when the session is not valid', async () => {
    writePasswordConfig({ hash: await bcrypt.hash('oldpass', TEST_BCRYPT_COST), epoch: 5 })
    const before = rawFile()
    authMock.mockReturnValue(false)
    expect((await POST(makeRequest(body))).status).toBe(401)
    expect(rawFile()).toBe(before)
  })

  it('leaves the file as it was when the attempt limit answers 429, even with the right password', async () => {
    writePasswordConfig({ hash: await bcrypt.hash('oldpass', TEST_BCRYPT_COST), epoch: 5 })
    const before = rawFile()
    for (let i = 0; i < 5; i++) {
      expect((await POST(makeRequest({ ...body, currentPassword: 'wrongpass' }))).status).toBe(401)
    }
    expect((await POST(makeRequest(body))).status).toBe(429)
    expect(rawFile()).toBe(before)
  })

  it('raises the epoch from the file as it is after the hash, not from the read before it', async () => {
    writePasswordConfig({ hash: await bcrypt.hash('oldpass', TEST_BCRYPT_COST), epoch: 1 })
    const realHash = bcrypt.hash.bind(bcrypt) as unknown as HashFn
    // another change lands while this one is still hashing
    let landed = 0
    vi.spyOn(bcrypt, 'hash').mockImplementation(duringHash(realHash, async () => {
      landed++
      writePasswordConfig({ hash: await realHash('interleaved', bcrypt.genSaltSync(TEST_BCRYPT_COST)), epoch: 8 })
    }) as unknown as typeof bcrypt.hash)
    const res = await POST(makeRequest(body))
    expect(landed).toBe(1)
    expect(res.status).toBe(200)
    expect(readPasswordConfig().epoch).toBe(9)
    await expect(bcrypt.compare('newpassword', readPasswordConfig().hash!)).resolves.toBe(true)
  }, ROUTE_HASH_TIMEOUT_MS)

  it('answers 500 and leaves the file untouched when it became unusable while hashing', async () => {
    writePasswordConfig({ hash: await bcrypt.hash('oldpass', TEST_BCRYPT_COST) })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const realHash = bcrypt.hash.bind(bcrypt) as unknown as HashFn
    const damaged = '{"hash":"$2b$12$tru'
    let landed = 0
    vi.spyOn(bcrypt, 'hash').mockImplementation(duringHash(realHash, async () => {
      landed++
      fs.writeFileSync(passwordFile(), damaged)
    }) as unknown as typeof bcrypt.hash)
    const res = await POST(makeRequest(body))
    expect(landed).toBe(1)
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('Password store unavailable')
    expect(String(error.mock.calls[0][0])).toContain('password.json')
    expect(rawFile()).toBe(damaged)
    error.mockRestore()
  }, ROUTE_HASH_TIMEOUT_MS)

  describe('a write that fails', () => {
    // the rename of the new password.json fails; whatever is thrown, the answer
    // is 500, the old file stays, and no temp file is left behind
    it.each([
      ['an Error', () => Object.assign(new Error('EACCES: denied'), { code: 'EACCES' }), 'EACCES'],
      ['something that is not an Error', () => 'boom', 'unknown error'],
    ])('answers 500 and keeps the old file when the rename throws %s', async (_name, thrown, logged) => {
      const before = JSON.stringify({ hash: await bcrypt.hash('oldpass', TEST_BCRYPT_COST), epoch: 2 })
      fs.writeFileSync(passwordFile(), before)
      vi.doMock('fs', async (importOriginal) => {
        const actual = await importOriginal<typeof import('fs')>()
        const wrapped = {
          ...actual,
          renameSync: ((from: string, to: string) => {
            if (String(to).endsWith('password.json')) throw thrown()
            return actual.renameSync(from, to)
          }) as typeof actual.renameSync,
        }
        return { ...wrapped, default: wrapped }
      })
      vi.resetModules()
      const routeMod = await import('@/app/api/auth/change-password/route')
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})

      const res = await routeMod.POST(makeRequest(body))

      vi.doUnmock('fs')
      expect(res.status).toBe(500)
      expect((await res.json()).error).toBe('Password store unavailable')
      expect(String(error.mock.calls[0][0])).toContain(logged)
      expect(rawFile()).toBe(before)
      expect(fs.readdirSync(tmpDir)).toEqual(['password.json'])
    }, ROUTE_HASH_TIMEOUT_MS)
  })
})
