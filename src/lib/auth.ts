import jwt from 'jsonwebtoken'
import type { NextRequest } from 'next/server'
// No `@/` alias and no `.js` suffix: server.ts (run by tsx and compiled by tsc)
// and the Next.js bundle both load this module, and only this form resolves in both.
import { readPasswordConfig } from './data-store'

const JWT_EXPIRES = '24h'

// One rule for JWT_SECRET, shared by the production startup check in
// server.ts and getJwtSecret() below. The minimum counts the raw value
// (no trimming); a value that is empty or only whitespace counts as absent.
export const JWT_SECRET_MIN_LENGTH = 32

// Returns a message naming the variable and the minimum, never the value,
// or undefined when the secret satisfies the rule.
export function jwtSecretProblem(secret: string | undefined): string | undefined {
  if (secret === undefined || secret.trim() === '') {
    return 'JWT_SECRET environment variable is required in production'
  }
  if (secret.length < JWT_SECRET_MIN_LENGTH) {
    return `JWT_SECRET must be at least ${JWT_SECRET_MIN_LENGTH} characters in production (current length ${secret.length})`
  }
  return undefined
}

let _jwtSecret: string | undefined
function getJwtSecret(): string {
  if (_jwtSecret) return _jwtSecret
  const secret = process.env.JWT_SECRET
  const problem = jwtSecretProblem(secret)
  if (problem) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(`${problem}. Generate one with: openssl rand -hex 32`)
    }
    if (secret && secret.trim() !== '') {
      console.warn(`[auth] ${problem}; accepted in development, refused in production`)
      _jwtSecret = secret
      return _jwtSecret
    }
    console.warn('[auth] JWT_SECRET not set — using insecure dev default. Do NOT use in production.')
    _jwtSecret = 'dev-secret-change-in-production' // pragma: allowlist secret
    return _jwtSecret
  }
  // jwtSecretProblem() returned undefined, so secret is a non-empty string here.
  _jwtSecret = secret as string
  return _jwtSecret
}

export interface TokenPayload {
  sub: string
  /** Session epoch the token was minted under (see PasswordConfig.epoch). */
  epoch: number
  iat?: number
  exp?: number
}

// The epoch is part of the signed payload. Without `epoch` the current one is
// read from password.json (throws DataFileError when the store is unusable).
export function generateToken(
  payload: Omit<TokenPayload, 'iat' | 'exp' | 'epoch'>,
  epoch: number = readPasswordConfig().epoch ?? 0,
): string {
  return jwt.sign({ ...payload, epoch }, getJwtSecret(), { expiresIn: JWT_EXPIRES })
}

// Signature, expiry and the shape of the epoch claim; the store is not
// consulted. A token without the claim, or with one that is not a
// non-negative integer, is refused here.
export function decodeSessionToken(token: string): TokenPayload | null {
  try {
    const payload = jwt.verify(token, getJwtSecret())
    if (payload === null || typeof payload !== 'object') return null
    const epoch = (payload as { epoch?: unknown }).epoch
    if (typeof epoch !== 'number' || !Number.isSafeInteger(epoch) || epoch < 0) return null
    return payload as TokenPayload
  } catch {
    return null
  }
}

// A token is accepted only while its epoch equals the stored one. The store is
// read on every call (the file is tiny, one process serves it, and an edit or
// a restore is seen at once). An unusable store refuses every token.
export function verifyToken(token: string): TokenPayload | null {
  const payload = decodeSessionToken(token)
  if (payload === null) return null
  try {
    if (payload.epoch !== (readPasswordConfig().epoch ?? 0)) return null
  } catch {
    return null
  }
  return payload
}

export function extractToken(req: NextRequest): string | null {
  // Check Authorization header first
  const authHeader = req.headers.get('authorization')
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7)
  }

  // Check cookie
  const cookie = req.cookies.get('token')
  if (cookie) return cookie.value

  return null
}

export function isAuthenticated(req: NextRequest): boolean {
  const token = extractToken(req)
  if (!token) return false
  return verifyToken(token) !== null
}
