/**
 * The body of a request the `/api/proxy/[...path]` catch-all forwards.
 *
 * The route hands the gateway a body, so what it forwards has to be what the
 * client sent. Next keeps at most 64 KiB of a request body before any route runs
 * (`experimental.middlewareClientMaxBodySize` in `next.config.mjs`), so a longer
 * one reaches the route cut off, and reading it back out of that buffer would
 * forward something the client never sent (a truncated JSON body used to fail
 * `req.json()`, be dropped as "no body", and still be forwarded). So: a declared
 * `Content-Length` over the same cap is refused with 413 before the body is
 * read, a body that is not JSON (a cut one among them) is refused with 400, an
 * empty body stays no body, and a valid JSON body is forwarded. The gateway is a
 * stubbed global fetch, as in the other proxy suites, and no test touches the
 * network.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { isAuthenticated } from '@/lib/auth'
import nextConfig from '../../next.config.mjs'
// @ts-expect-error Next's bundled bytes parser ships no types
import bytes from '../../node_modules/next/dist/compiled/bytes/index.js'

vi.mock('@/lib/auth', () => ({ isAuthenticated: vi.fn(() => true) }))

const DEFAULT_URL = 'http://localhost:9500'
/** The cap `next.config.mjs` gives the middleware body copy, in bytes. */
const CAP = bytes.parse(
  (nextConfig as { experimental?: { middlewareClientMaxBodySize?: string | number } }).experimental
    ?.middlewareClientMaxBodySize as string,
) as number

type Handler = (
  req: NextRequest,
  ctx: { params: Promise<{ path: string[] }> },
) => Promise<Response>
let routes: Record<'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', Handler>

beforeAll(async () => {
  vi.stubEnv('NEXT_PUBLIC_DEFAULT_GATEWAY_URL', DEFAULT_URL)
  vi.stubEnv('ALLOWED_GATEWAY_HOSTS', '')
  vi.stubEnv('DEFAULT_GATEWAY_TOKEN', '')
  vi.resetModules()
  const mod = await import('@/app/api/proxy/[...path]/route')
  routes = {
    GET: mod.GET as Handler,
    POST: mod.POST as Handler,
    PUT: mod.PUT as Handler,
    PATCH: mod.PATCH as Handler,
    DELETE: mod.DELETE as Handler,
  }
})

afterAll(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules() })

const fetchMock = vi.fn()
beforeEach(() => {
  vi.mocked(isAuthenticated).mockReturnValue(true)
  fetchMock.mockReset().mockImplementation(async () => new Response('{"ok":true}', {
    status: 200,
    headers: { 'content-type': 'application/json' },
  }))
  vi.stubGlobal('fetch', fetchMock)
})

type NextInit = NonNullable<ConstructorParameters<typeof NextRequest>[1]>

interface Call {
  method?: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: string | ReadableStream<Uint8Array>
  /** Written after construction, so nothing recomputes it from the body. */
  contentLength?: number | 'many'
  headers?: Record<string, string>
}

async function call({ method = 'POST', body, contentLength, headers = {} }: Call = {}): Promise<Response> {
  const init: NextInit = { method, headers, duplex: 'half', ...(body === undefined ? {} : { body }) }
  const req = new NextRequest('http://localhost/api/proxy/anything', init)
  if (contentLength !== undefined) req.headers.set('content-length', String(contentLength))
  // The route exports no HEAD (Next answers a HEAD with the GET handler), so a
  // HEAD request is run through the GET handler to reach its method check.
  const run = method === 'HEAD' ? routes.GET : routes[method]
  return run(req, { params: Promise.resolve({ path: ['anything'] }) })
}

/** What the stubbed gateway was asked to send as its body (undefined: no body). */
const forwardedBody = () => fetchMock.mock.calls[0]?.[1]?.body

describe('the cap is the one next.config.mjs gives Next', () => {
  it('is 64 KiB in the config, so a declared length over it is refused', () => {
    expect(CAP).toBe(64 * 1024)
  })

  it('refuses a declared Content-Length one byte over the config cap, before reading', async () => {
    const res = await call({ body: '{}', contentLength: CAP + 1 })
    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: 'Request body too large' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('forwards a declared Content-Length of exactly the config cap', async () => {
    const res = await call({ body: '{}', contentLength: CAP })
    expect(res.status).toBe(200)
    expect(forwardedBody()).toBe('{}')
  })

  it('refuses the same 413 with a body it never reads (the stream is left alone)', async () => {
    const encoder = new TextEncoder()
    let pulls = 0
    const stream = new ReadableStream<Uint8Array>(
      { pull(c) { pulls += 1; c.enqueue(encoder.encode('x')); c.close() } },
      { highWaterMark: 0 },
    )
    const res = await call({ body: stream, contentLength: CAP + 1 })
    expect(res.status).toBe(413)
    expect(pulls).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('a body over the cap, every method that carries one', () => {
  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('%s is 413 with no gateway call', async (method) => {
    const res = await call({ method: method as Call['method'], body: '{}', contentLength: 65_537 })
    expect(res.status).toBe(413)
    expect(res.headers.get('content-type')).toMatch(/^application\/json/)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('a body that is not JSON is refused, not forwarded', () => {
  it.each([
    ['plain text', 'hello'],
    ['a JSON body cut off mid-value', '{"a": 1'],
    ['a short stand-in for a chunked 100 KiB array cut at the cap', `[${'1,'.repeat(200)}2`],
    ['whitespace only', '   '],
  ])('%s is 400 with no gateway call', async (_label, body) => {
    const res = await call({ body })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid JSON' })
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('is 400 for a non-JSON body whatever the declared length says, as long as it is within the cap', async () => {
    const res = await call({ body: 'hello', contentLength: CAP })
    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a declared length over the cap wins over the unparsable body (nothing is read)', async () => {
    const res = await call({ body: 'hello', contentLength: CAP + 1 })
    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: 'Request body too large' })
  })

  it('a declared length that is not a number is ignored, so the body decides', async () => {
    const res = await call({ body: 'hello', contentLength: 'many' })
    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('a body that cannot be read at all is refused, not forwarded', () => {
  it('a POST whose body stream errors on read is 400 with no gateway call', async () => {
    const stream = new ReadableStream<Uint8Array>({
      pull(c) { c.error(new Error('aborted')) },
    })
    const res = await call({ body: stream })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Could not read the request body' })
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('a body that is JSON is forwarded as the client sent it', () => {
  // The route hands the gateway the parsed value re-serialised, as it always
  // did: the value is forwarded, its bytes are normalised JSON.
  it.each([
    ['an object', '{"a":1}', '{"a":1}'],
    ['an array', '[1,2,3]', '[1,2,3]'],
    ['a string', '"hi"', '"hi"'],
    ['with the whitespace a client sends around it', ' {"a": 1} ', '{"a":1}'],
  ])('forwards %s', async (_label, body, expected) => {
    const res = await call({ body })
    expect(res.status).toBe(200)
    expect(forwardedBody()).toBe(expected)
  })

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('%s forwards the body', async (method) => {
    await call({ method: method as Call['method'], body: '{"a":1}' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method, body: '{"a":1}' })
  })

  it('sends no body at all for an empty body', async () => {
    const res = await call({ body: '' })
    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(forwardedBody()).toBeUndefined()
  })

  it('sends no body at all when the request carries no body', async () => {
    const res = await call()
    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(forwardedBody()).toBeUndefined()
  })
})

describe('GET and HEAD are untouched', () => {
  it.each(['GET', 'HEAD'])('%s forwards a declared length over the cap untouched', async (method) => {
    const res = await call({ method: method as Call['method'], contentLength: 65_537 })
    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method, body: undefined })
  })

  it('GET answers with the gateway body as before', async () => {
    const res = await call({ method: 'GET' })
    expect(await res.json()).toEqual({ ok: true })
  })
})

describe('authentication comes before any body check', () => {
  it.each([
    ['a declared length over the cap', { body: '{}', contentLength: 65_537 }],
    ['a body that is not JSON', { body: 'hello' }],
    ['both at once', { body: 'hello', contentLength: 65_537 }],
  ])('an unauthenticated request with %s is 401', async (_label, opts) => {
    vi.mocked(isAuthenticated).mockReturnValue(false)
    const res = await call(opts)
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
