import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { decodeSessionToken, extractToken, generateToken, isAuthenticated } from '@/lib/auth'
import { bumpSessionEpoch, readPasswordConfig, type PasswordConfig } from '@/lib/data-store'
import { getClientKeys, getTrustedProxyHops } from '@/lib/client-ip'
import { AUTH_BODY_MAX_BYTES, readCappedJson } from '@/lib/capped-json'
import { loginRateLimiter } from '@/lib/login-rate-limit'
import { safeEqual } from '@/lib/secure-compare'

export async function GET(req: NextRequest) {
  return NextResponse.json({ authenticated: isAuthenticated(req) })
}

function tooManyAttempts(retryAfterSeconds: number) {
  return NextResponse.json(
    { error: 'Too many failed login attempts. Try again later.' },
    { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } },
  )
}

export async function POST(req: NextRequest) {
  // A client that is already locked out is refused before its body is read
  // (nothing is counted here; `acquire` below still does the counting).
  const client = getClientKeys(req.headers, getTrustedProxyHops())
  const locked = loginRateLimiter.check(client.key, client.parent)
  if (!locked.allowed) return tooManyAttempts(locked.retryAfterSeconds)

  // The body is one short password: read a small, fixed amount at most.
  const read = await readCappedJson(req, AUTH_BODY_MAX_BYTES)
  if (!read.ok) {
    return NextResponse.json({ error: read.error }, { status: read.status })
  }

  // Any JSON value may arrive: only an object can carry a password (`null` has no properties).
  const password = (read.value as { password?: unknown } | null)?.password
  if (password === undefined || password === null || password === '') {
    return NextResponse.json({ error: 'Password required' }, { status: 400 })
  }
  if (typeof password !== 'string') {
    return NextResponse.json({ error: 'Password must be a string' }, { status: 400 })
  }

  // Check persisted password (UI change-password) first, then env vars, then dev default
  // An unreadable password.json must not fall through to the env password: the
  // persisted one may be a password the operator changed away from it.
  let persisted: PasswordConfig
  try {
    persisted = readPasswordConfig()
  } catch (err) {
    console.error(`[auth] Could not read the password store: ${err instanceof Error ? err.message : 'unknown error'}`)
    return NextResponse.json({ error: 'Password store unavailable' }, { status: 500 })
  }
  const envHash = process.env.ADMIN_PASSWORD_HASH
  const envPlain = process.env.ADMIN_PASSWORD

  // Pick how the password is checked first, so a store or config error answers
  // 500 without using up one of the client's attempts.
  let verify: (candidate: string) => Promise<boolean>
  if (persisted.hash) {
    const hash = persisted.hash
    verify = (candidate) => bcrypt.compare(candidate, hash)
  } else if (envHash) {
    verify = (candidate) => bcrypt.compare(candidate, envHash)
  } else if (envPlain) {
    verify = async (candidate) => safeEqual(candidate, envPlain)
  } else if (process.env.NODE_ENV === 'production') {
    return NextResponse.json({ error: 'No admin password configured' }, { status: 500 })
  } else {
    // Dev default — no password configured
    verify = async (candidate) => {
      console.warn('[auth] No password configured — using insecure dev default. Do NOT use in production.')
      return safeEqual(candidate, 'admin')
    }
  }

  // Limit guessing per client. Over the limit the password is not looked at at
  // all, so the right password does not get through either until the window ends.
  const gate = loginRateLimiter.acquire(client.key, client.parent)
  if (!gate.allowed) return tooManyAttempts(gate.retryAfterSeconds)

  if (!(await verify(password))) {
    return NextResponse.json({ error: 'Invalid password' }, { status: 401 })
  }
  loginRateLimiter.reset(client.key, client.parent)
  // Only here, after the password was verified: this key keeps a way in while a flood fills the limiter.
  loginRateLimiter.recordSuccess(client.key, client.parent)

  // The epoch read before the password check: a logout or password change
  // that lands during it leaves this token on an older epoch, so it is refused.
  const token = generateToken({ sub: 'admin' }, persisted.epoch ?? 0)

  const response = NextResponse.json({ ok: true })
  response.cookies.set('token', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 60 * 60 * 24,
    path: '/',
  })

  return response
}

function clearSessionCookie(response: NextResponse): NextResponse {
  response.cookies.set('token', '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 0,
    path: '/',
  })
  return response
}

// Logout ends every session, in every browser, not only this one. Only a token
// that is valid (signature, expiry, epoch claim) and still on the current epoch
// raises it: a request without a token, with an invalid or an ended one only
// clears the cookie, so nobody else can log the admin out of every browser.
export async function DELETE(req: NextRequest) {
  const token = extractToken(req)
  const session = token ? decodeSessionToken(token) : null
  if (session) {
    try {
      bumpSessionEpoch(session.epoch)
    } catch (err) {
      console.error(`[auth] Could not end the sessions in the password store: ${err instanceof Error ? err.message : 'unknown error'}`)
      return clearSessionCookie(NextResponse.json({ error: 'Password store unavailable' }, { status: 500 }))
    }
  }
  return clearSessionCookie(NextResponse.json({ ok: true }))
}
