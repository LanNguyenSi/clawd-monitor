/**
 * Session revocation through the real route handlers: logout and a password
 * change end every session that was minted before, without per-session state.
 *
 * Nothing about the session is mocked: the real auth module, the real data
 * store (in an os.tmpdir() directory) and the real route handlers. DATA_DIR is
 * a module-level const of data-store, so every test stubs the env, resets the
 * module registry and imports the routes afresh (which also gives every test
 * empty rate limiters).
 *
 * Reading order of the request token, which decides every combination below:
 * the Authorization: Bearer header wins over the cookie (extractToken).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import fs from 'fs'
import os from 'os'
import path from 'path'
import jwt from 'jsonwebtoken'
import bcrypt from 'bcryptjs'

const JWT_SECRET = 'test-secret-test-secret-test-secret'
const BCRYPT_COST = 4
const ROUTE_HASH_TIMEOUT_MS = 20_000

let tmpDir: string
let authRoute: typeof import('@/app/api/auth/route')
let changeRoute: typeof import('@/app/api/auth/change-password/route')
let tokensRoute: typeof import('@/app/api/settings/tokens/route')

const passwordFile = () => path.join(tmpDir, 'password.json')
const rawFile = () => fs.readFileSync(passwordFile(), 'utf-8')
const storedEpoch = () => (JSON.parse(rawFile()) as { epoch?: number }).epoch

async function load(): Promise<void> {
  vi.resetModules()
  authRoute = await import('@/app/api/auth/route')
  changeRoute = await import('@/app/api/auth/change-password/route')
  tokensRoute = await import('@/app/api/settings/tokens/route')
}

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-revoke-'))
  vi.stubEnv('CLAWD_MONITOR_DATA_DIR', tmpDir)
  vi.stubEnv('JWT_SECRET', JWT_SECRET)
  vi.stubEnv('ADMIN_PASSWORD_HASH', '')
  vi.stubEnv('ADMIN_PASSWORD', 'env-password')
  vi.stubEnv('TRUSTED_PROXY_HOPS', '')
  await load()
})

afterEach(() => {
  vi.doUnmock('fs')
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.resetModules()
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

// ── request helpers ───────────────────────────────────────────────────────────

type Credentials = { cookie?: string; bearer?: string }

function request(method: string, url: string, who: Credentials = {}, body?: unknown): NextRequest {
  const headers: Record<string, string> = {}
  if (who.cookie !== undefined) headers.cookie = `token=${who.cookie}`
  if (who.bearer !== undefined) headers.authorization = `Bearer ${who.bearer}`
  return new NextRequest(`http://localhost${url}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function loginAs(password: string): Promise<string> {
  const res = await authRoute.POST(request('POST', '/api/auth', {}, { password }))
  expect(res.status).toBe(200)
  const token = res.cookies.get('token')?.value
  expect(token).toBeTruthy()
  return token as string
}

const logout = (who: Credentials) => authRoute.DELETE(request('DELETE', '/api/auth', who))
const protectedStatus = async (who: Credentials) => (await tokensRoute.GET(request('GET', '/api/settings/tokens', who))).status
const sessionFlag = async (who: Credentials) =>
  (await (await authRoute.GET(request('GET', '/api/auth', who))).json()).authenticated as boolean

function expectCookieCleared(res: Response) {
  const header = res.headers.get('set-cookie') ?? ''
  expect(header).toMatch(/^token=;/)
  expect(header).toMatch(/Max-Age=0/i)
}

function tokenWith(claims: Record<string, unknown>, secret = JWT_SECRET, options: jwt.SignOptions = { expiresIn: '1h' }): string {
  return jwt.sign({ sub: 'admin', ...claims }, secret, options)
}

// ── DELETE /api/auth, input by input ──────────────────────────────────────────

describe('DELETE /api/auth', () => {
  it('a valid cookie token raises the epoch by exactly 1, clears the cookie, and the token is refused afterwards', async () => {
    fs.writeFileSync(passwordFile(), JSON.stringify({ hash: 'h', epoch: 3 }))
    const token = tokenWith({ epoch: 3 })
    expect(await protectedStatus({ cookie: token })).toBe(200)

    const res = await logout({ cookie: token })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expectCookieCleared(res)
    expect(JSON.parse(rawFile())).toEqual({ hash: 'h', epoch: 4 })
    expect(await protectedStatus({ cookie: token })).toBe(401)
    expect(await sessionFlag({ cookie: token })).toBe(false)
  })

  it('a valid Bearer token raises the epoch too', async () => {
    const token = tokenWith({ epoch: 0 })
    const res = await logout({ bearer: token })
    expect(res.status).toBe(200)
    expectCookieCleared(res)
    expect(storedEpoch()).toBe(1)
    expect(await protectedStatus({ bearer: token })).toBe(401)
  })

  it('no password.json: a valid token (epoch 0) creates it with only the epoch', async () => {
    expect(fs.existsSync(passwordFile())).toBe(false)
    await logout({ cookie: tokenWith({ epoch: 0 }) })
    expect(JSON.parse(rawFile())).toEqual({ epoch: 1 })
  })

  it('no token: the cookie is cleared and nothing is written', async () => {
    const res = await logout({})
    expect(res.status).toBe(200)
    expectCookieCleared(res)
    expect(fs.existsSync(passwordFile())).toBe(false)
  })

  it('no token with an existing file: the file is byte for byte as it was', async () => {
    fs.writeFileSync(passwordFile(), '{"hash":"h","epoch":2}')
    const res = await logout({})
    expect(res.status).toBe(200)
    expectCookieCleared(res)
    expect(rawFile()).toBe('{"hash":"h","epoch":2}')
  })

  it.each([
    ['garbage', 'not.a.jwt'],
    ['signed with another secret', tokenWith({ epoch: 2 }, 'another-secret-another-secret-12345')],
    ['without the epoch claim', tokenWith({})],
    ['with a string epoch', tokenWith({ epoch: '2' })],
    ['with a negative epoch', tokenWith({ epoch: -1 })],
    ['expired', tokenWith({ epoch: 2 }, JWT_SECRET, { expiresIn: -60 })],
  ])('an invalid token (%s): the cookie is cleared, the epoch is unchanged', async (_name, token) => {
    fs.writeFileSync(passwordFile(), '{"hash":"h","epoch":2}')
    for (const who of [{ cookie: token }, { bearer: token }]) {
      const res = await logout(who)
      expect(res.status).toBe(200)
      expectCookieCleared(res)
      expect(rawFile()).toBe('{"hash":"h","epoch":2}')
    }
  })

  it('a token of an old epoch: the cookie is cleared, the epoch is unchanged', async () => {
    fs.writeFileSync(passwordFile(), '{"hash":"h","epoch":2}')
    for (const old of [0, 1]) {
      const res = await logout({ cookie: tokenWith({ epoch: old }) })
      expect(res.status).toBe(200)
      expectCookieCleared(res)
      expect(rawFile()).toBe('{"hash":"h","epoch":2}')
    }
  })

  it('a token of a newer epoch than the stored one is not valid either: unchanged', async () => {
    fs.writeFileSync(passwordFile(), '{"hash":"h","epoch":2}')
    await logout({ cookie: tokenWith({ epoch: 3 }) })
    expect(rawFile()).toBe('{"hash":"h","epoch":2}')
  })

  it('the same token twice: the first logout raises the epoch, the second finds it ended and changes nothing', async () => {
    const token = tokenWith({ epoch: 0 })
    await logout({ cookie: token })
    await logout({ cookie: token })
    expect(storedEpoch()).toBe(1)
  })

  describe('header and cookie together: the Bearer header is the token that counts', () => {
    it('valid Bearer, invalid cookie: raises the epoch', async () => {
      const res = await logout({ bearer: tokenWith({ epoch: 0 }), cookie: 'garbage' })
      expect(res.status).toBe(200)
      expect(storedEpoch()).toBe(1)
    })

    it('invalid Bearer, valid cookie: the valid cookie is not looked at, nothing is raised', async () => {
      fs.writeFileSync(passwordFile(), '{"epoch":0}')
      const res = await logout({ bearer: 'garbage', cookie: tokenWith({ epoch: 0 }) })
      expect(res.status).toBe(200)
      expectCookieCleared(res)
      expect(rawFile()).toBe('{"epoch":0}')
    })

    it('valid Bearer of the current epoch, cookie of an old epoch: raises the epoch once', async () => {
      fs.writeFileSync(passwordFile(), '{"epoch":2}')
      await logout({ bearer: tokenWith({ epoch: 2 }), cookie: tokenWith({ epoch: 1 }) })
      expect(storedEpoch()).toBe(3)
    })
  })

  describe('a valid token and a store that cannot be used', () => {
    it('answers 500 "Password store unavailable", clears the cookie, logs, and leaves a damaged file untouched', async () => {
      const damaged = '{"hash":"$2b$12$tru'
      fs.writeFileSync(passwordFile(), damaged)
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})

      const res = await logout({ cookie: tokenWith({ epoch: 0 }) })

      expect(res.status).toBe(500)
      expect((await res.json()).error).toBe('Password store unavailable')
      expectCookieCleared(res)
      expect(String(error.mock.calls[0][0])).toContain('password.json')
      expect(rawFile()).toBe(damaged)
    })

    it('answers 500 for an epoch that is not an integer in the file, which is left untouched', async () => {
      fs.writeFileSync(passwordFile(), '{"epoch":"1"}')
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const res = await logout({ cookie: tokenWith({ epoch: 1 }) })
      expect(res.status).toBe(500)
      expectCookieCleared(res)
      expect(rawFile()).toBe('{"epoch":"1"}')
    })

    it('answers 500 when the write fails, clears the cookie, and the file is as it was', async () => {
      fs.writeFileSync(passwordFile(), '{"hash":"h","epoch":2}')
      vi.doMock('fs', async (importOriginal) => {
        const actual = await importOriginal<typeof import('fs')>()
        const wrapped = {
          ...actual,
          renameSync: ((from: string, to: string) => {
            if (String(to).endsWith('password.json')) throw Object.assign(new Error('EACCES: denied'), { code: 'EACCES' })
            return actual.renameSync(from, to)
          }) as typeof actual.renameSync,
        }
        return { ...wrapped, default: wrapped }
      })
      await load()
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})

      const res = await logout({ cookie: tokenWith({ epoch: 2 }) })

      expect(res.status).toBe(500)
      expect((await res.json()).error).toBe('Password store unavailable')
      expectCookieCleared(res)
      expect(error).toHaveBeenCalledTimes(1)
      expect(rawFile()).toBe('{"hash":"h","epoch":2}')
      expect(fs.readdirSync(tmpDir)).toEqual(['password.json']) // the temp file was removed
    })
  })

  describe('a store that cannot be used and no valid token', () => {
    it('only clears the cookie: 200, file untouched', async () => {
      fs.writeFileSync(passwordFile(), '{ not json')
      for (const who of [{}, { cookie: 'garbage' }]) {
        const res = await logout(who)
        expect(res.status).toBe(200)
        expectCookieCleared(res)
        expect(rawFile()).toBe('{ not json')
      }
    })
  })
})

// ── env-password deployment ───────────────────────────────────────────────────

describe('env-password deployment (ADMIN_PASSWORD, no password.json)', () => {
  it('logout creates password.json with only epoch 1; the env password still logs in, with an epoch-1 token; the old token is refused', async () => {
    expect(fs.existsSync(passwordFile())).toBe(false)
    const first = await loginAs('env-password')
    expect((jwt.decode(first) as { epoch: number }).epoch).toBe(0)
    expect(await protectedStatus({ cookie: first })).toBe(200)

    const res = await logout({ cookie: first })
    expect(res.status).toBe(200)

    expect(JSON.parse(rawFile())).toEqual({ epoch: 1 })
    expect(await protectedStatus({ cookie: first })).toBe(401)

    const second = await loginAs('env-password')
    expect((jwt.decode(second) as { epoch: number }).epoch).toBe(1)
    expect(await protectedStatus({ cookie: second })).toBe(200)
    expect(await protectedStatus({ cookie: first })).toBe(401)
  })

  it('the same holds for ADMIN_PASSWORD_HASH', async () => {
    vi.stubEnv('ADMIN_PASSWORD', '')
    vi.stubEnv('ADMIN_PASSWORD_HASH', await bcrypt.hash('hashed-env', BCRYPT_COST))
    await load()
    const first = await loginAs('hashed-env')
    await logout({ cookie: first })
    expect(JSON.parse(rawFile())).toEqual({ epoch: 1 })
    expect(await protectedStatus({ cookie: first })).toBe(401)
    expect(await protectedStatus({ cookie: await loginAs('hashed-env') })).toBe(200)
  })
})

// ── postcondition: the way the browser reads it ───────────────────────────────

describe('a cookie captured from POST /api/auth', () => {
  it('is accepted by protected routes, and refused by all of them after DELETE /api/auth with that cookie', async () => {
    const captured = await loginAs('env-password')
    expect(await protectedStatus({ cookie: captured })).toBe(200)
    expect(await sessionFlag({ cookie: captured })).toBe(true)

    expect((await logout({ cookie: captured })).status).toBe(200)

    expect(await protectedStatus({ cookie: captured })).toBe(401)
    expect(await sessionFlag({ cookie: captured })).toBe(false)
    // a new login after the logout works: the password is still valid
    expect(await protectedStatus({ cookie: await loginAs('env-password') })).toBe(200)
  })

  it('every browser is ended, not only the one that logged out', async () => {
    const browserA = await loginAs('env-password')
    const browserB = await loginAs('env-password')
    expect(await protectedStatus({ cookie: browserB })).toBe(200)
    await logout({ cookie: browserA })
    expect(await protectedStatus({ cookie: browserA })).toBe(401)
    expect(await protectedStatus({ cookie: browserB })).toBe(401)
    expect(await sessionFlag({ cookie: browserB })).toBe(false)
  })

  it('is refused after a password change made with that cookie; a login with the new password gets in', async () => {
    fs.writeFileSync(passwordFile(), JSON.stringify({ hash: await bcrypt.hash('ui-password', BCRYPT_COST) }))
    const captured = await loginAs('ui-password')
    const other = await loginAs('ui-password')
    expect(await protectedStatus({ cookie: captured })).toBe(200)

    const res = await changeRoute.POST(request('POST', '/api/auth/change-password', { cookie: captured }, {
      currentPassword: 'ui-password', newPassword: 'brand-new-password', confirmPassword: 'brand-new-password',
    }))
    expect(res.status).toBe(200)

    expect(await protectedStatus({ cookie: captured })).toBe(401)
    expect(await sessionFlag({ cookie: captured })).toBe(false)
    expect(await protectedStatus({ cookie: other })).toBe(401)
    expect(storedEpoch()).toBe(1)

    // what the settings page does next: a logout with the now ended cookie changes nothing
    const after = await logout({ cookie: captured })
    expect(after.status).toBe(200)
    expectCookieCleared(after)
    expect(storedEpoch()).toBe(1)

    const fresh = await loginAs('brand-new-password')
    expect(await protectedStatus({ cookie: fresh })).toBe(200)
  }, ROUTE_HASH_TIMEOUT_MS)

  it('a failed password change leaves the session valid', async () => {
    fs.writeFileSync(passwordFile(), JSON.stringify({ hash: await bcrypt.hash('ui-password', BCRYPT_COST), epoch: 4 }))
    const captured = await loginAs('ui-password')
    const res = await changeRoute.POST(request('POST', '/api/auth/change-password', { cookie: captured }, {
      currentPassword: 'wrong-password', newPassword: 'brand-new-password', confirmPassword: 'brand-new-password',
    }))
    expect(res.status).toBe(401)
    expect(storedEpoch()).toBe(4)
    expect(await protectedStatus({ cookie: captured })).toBe(200)
  })

  it('a token minted before the deploy, without the claim, is refused while the password still works', async () => {
    const legacy = tokenWith({})
    expect(await protectedStatus({ cookie: legacy })).toBe(401)
    expect(await sessionFlag({ cookie: legacy })).toBe(false)
    expect(await protectedStatus({ cookie: await loginAs('env-password') })).toBe(200)
  })
})
