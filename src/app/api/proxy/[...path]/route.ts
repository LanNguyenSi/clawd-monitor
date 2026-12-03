import { NextRequest, NextResponse } from 'next/server'
import { isAuthenticated } from '@/lib/auth'
import { gatewayFetch, GatewayUrlError } from '@/lib/gateway'

interface Props {
  params: Promise<{ path: string[] }>
}

/**
 * Largest request body this route forwards, in bytes: the same 64 KiB as
 * `experimental.middlewareClientMaxBodySize` in `next.config.mjs`
 * (`tests/unit/api-proxy-catch-all-body.test.ts` pins the two equal at the
 * boundary). Next copies at most this much of a body before any route runs, so
 * a larger body reaches the route cut off. Reading the value back out of the
 * buffer and forwarding it would send the gateway something other than what the
 * client sent, so a declared `Content-Length` over this cap is refused outright,
 * and a body that came in cut (chunked, so no length to check) is refused too:
 * a cut object, array or string does not parse.
 */
const PROXY_BODY_MAX_BYTES = 64 * 1024

function jsonError(error: string, status: number): NextResponse {
  return NextResponse.json({ error }, { status, headers: { 'X-Content-Type-Options': 'nosniff' } })
}

// The catch-all runs on the dashboard origin, so an upstream-chosen content
// type must never reach the response (a served HTML or SVG document would run
// on this origin). JSON answers stay JSON; every other type (or none) becomes
// inert text the browser downloads instead of rendering.
function proxiedHeaders(upstreamType: string | null): Headers {
  const subtype = (upstreamType ?? '').split(';')[0].trim().toLowerCase()
  const isJson = /^application\/(json|[\w.+-]+\+json)$/.test(subtype)
  const headers = new Headers()
  if (isJson) {
    headers.set('Content-Type', 'application/json; charset=utf-8')
  } else {
    headers.set('Content-Type', 'text/plain; charset=utf-8')
    headers.set('Content-Disposition', 'attachment')
  }
  headers.set('X-Content-Type-Options', 'nosniff')
  return headers
}

async function handler(req: NextRequest, { params }: Props) {
  if (!isAuthenticated(req)) return jsonError('Unauthorized', 401)

  const { path } = await params
  const gatewayPath = '/' + path.join('/')

  // Forward query params
  const url = new URL(req.url)
  const fullPath = url.search ? `${gatewayPath}${url.search}` : gatewayPath

  // Get instance config from request header (set by client)
  const gatewayUrl = req.headers.get('x-gateway-url') ?? undefined
  const token = req.headers.get('x-gateway-token') ?? undefined

  let body: unknown = undefined
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    // A declared length over the cap is refused before the body is read; the
    // buffer Next holds would have been cut there anyway.
    if (Number(req.headers.get('content-length')) > PROXY_BODY_MAX_BYTES) {
      return jsonError('Request body too large', 413)
    }
    // Read as text, not with `req.json()`: a body that is not JSON (typically
    // one that arrived cut off at the cap above) used to be swallowed by the
    // `catch` around that call and the request was forwarded without a body,
    // which asked the gateway to act on a request whose body the client never
    // sent. An absent body is still no body; anything else has to parse.
    let text: string
    try {
      text = await req.text()
    } catch {
      return jsonError('Could not read the request body', 400)
    }
    if (text !== '') {
      try {
        body = JSON.parse(text)
      } catch {
        return jsonError('Invalid JSON', 400)
      }
    }
  }

  try {
    const res = await gatewayFetch(fullPath, {
      gatewayUrl,
      urlSource: 'operator',
      token,
      method: req.method,
      body,
    })

    const data = await res.text()
    return new NextResponse(data, {
      status: res.status,
      headers: proxiedHeaders(res.headers.get('content-type')),
    })
  } catch (err) {
    if (err instanceof GatewayUrlError) return jsonError(err.message, 400)
    return jsonError(err instanceof Error ? err.message : 'Gateway error', 502)
  }
}

export const GET = handler
export const POST = handler
export const PUT = handler
export const DELETE = handler
export const PATCH = handler
