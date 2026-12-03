/** Most body bytes POST /api/auth reads; a login body is one short password. */
export const AUTH_BODY_MAX_BYTES = 8 * 1024

export type CappedJson =
  | { ok: true; value: unknown }
  | { ok: false; status: 400 | 413; error: string }

/**
 * Read a request body as JSON, holding at most `maxBytes` of it.
 *
 * A declared `Content-Length` over the cap is refused (413) without touching
 * the body. Without one (chunked) the stream is read with a byte counter and
 * cancelled as soon as the count passes the cap, so what is held is the cap
 * plus the one chunk that crossed it, however much the client keeps sending.
 * A body that is not JSON, or whose stream fails, is a 400.
 */
export async function readCappedJson(req: Request, maxBytes: number): Promise<CappedJson> {
  // Absent or not a number (NaN) is never over the cap; the stream counter below decides then.
  if (Number(req.headers.get('content-length')) > maxBytes) return tooLarge()

  const chunks: Uint8Array[] = []
  let total = 0
  if (req.body) {
    const reader = req.body.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > maxBytes) {
          await reader.cancel().catch(() => {})
          return tooLarge()
        }
        chunks.push(value)
      }
    } catch {
      return { ok: false, status: 400, error: 'Invalid JSON' }
    }
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder().decode(bytes)) }
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON' }
  }
}

function tooLarge(): CappedJson {
  return { ok: false, status: 413, error: 'Request body too large' }
}
