import { describe, it, expect } from 'vitest'
import nextConfig from '../../next.config.mjs'
// @ts-expect-error Next's bundled bytes parser ships no types
import bytes from '../../node_modules/next/dist/compiled/bytes/index.js'
import { AUTH_BODY_MAX_BYTES } from '@/lib/capped-json'

// Next copies each request body into a buffer for the middleware up to this
// size (default 10 MiB) before any route runs.
describe('middleware body copy limit', () => {
  const limit = (nextConfig as { experimental?: { middlewareClientMaxBodySize?: string | number } }).experimental
    ?.middlewareClientMaxBodySize

  it('is set, and to 64 KiB', () => {
    expect(limit).toBeDefined()
    expect(bytes.parse(limit as string)).toBe(64 * 1024)
  })

  it('leaves room for the login body cap', () => {
    expect(bytes.parse(limit as string)).toBeGreaterThan(AUTH_BODY_MAX_BYTES)
  })
})
