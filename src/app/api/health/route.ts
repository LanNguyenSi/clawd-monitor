import { NextResponse } from 'next/server'
import { registry } from '@/lib/agent-registry'

export const dynamic = 'force-dynamic'

// The 30 s container healthcheck is the only background trigger for the
// registry eviction, so the route still calls the cleanup; the answer itself
// stays status-only so the unauthenticated endpoint discloses nothing.
export function GET() {
  registry.cleanup()
  return NextResponse.json({ status: 'ok' })
}
