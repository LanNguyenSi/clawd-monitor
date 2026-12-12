/**
 * GET /api/health is the route the unauthenticated probes use: the healthcheck
 * command of both compose files, the CI `docker-image` start smoke, and the
 * agent-relay deploy check that `.relay.yml` names under `health`. None of them
 * has a session cookie, so the route must answer 200 to a bare request and the
 * middleware must pass it through instead of turning it into a redirect (the
 * dashboard root does redirect, which is why `.relay.yml` does not use `/`).
 * The answer carries the status only, and the route's registry cleanup call is
 * the only background trigger for the eviction of expired offline agents.
 */
import { describe, it, expect } from 'vitest'
import { createRequire } from 'module'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import type WebSocket from 'ws'
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/health/route'
import { registry } from '@/lib/agent-registry'
import { middleware } from '@/middleware'

const ROOT = resolve(__dirname, '../..')
const yaml = createRequire(import.meta.url)('js-yaml') as { load: (s: string) => unknown }

const HEALTH_PATH = '/api/health'

describe('GET /api/health with no session', () => {
  it('answers 200 with exactly { status: "ok" } for a request that carries no credential', async () => {
    // The handler takes no request at all: there is nothing that could read a
    // cookie or an Authorization header, so no probe needs a session.
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ status: 'ok' })
    expect(body).not.toHaveProperty('uptime')
    expect(body).not.toHaveProperty('agents')
  })

  it('reads no credential at all, so no probe needs a session (src/app/api/health/route.ts)', () => {
    const src = readFileSync(resolve(ROOT, 'src/app/api/health/route.ts'), 'utf8')
    expect(src).not.toMatch(/isAuthenticated|lib\/auth|cookies\(|headers\(|authorization/i)
  })

  it('evicts an expired offline agent as a side effect, through the route and the public registry API', async () => {
    // The 30 s healthcheck is the only background trigger for the eviction, so
    // the route must keep triggering it even though it no longer reads agents.
    const ws = {} as unknown as WebSocket
    registry.register(ws, { agentId: 'health-evicts', name: 'evict me', version: '1.0.0', token: 't' })
    registry.disconnect('health-evicts', ws)
    // Never snapshotted, so lastSnapshotAt is 0 and the entry is expired the
    // moment it goes offline; getAgent() reads the map without cleaning it.
    expect(registry.getAgent('health-evicts')).not.toBeNull()
    await GET()
    expect(registry.getAgent('health-evicts')).toBeNull()
  })

  it('is passed straight through by the middleware, which only sets the CSP (src/middleware.ts)', async () => {
    const res = await middleware(new NextRequest(`http://127.0.0.1:3000${HEALTH_PATH}`))
    expect(res.status).toBe(200)
    expect(res.headers.get('location')).toBeNull()
    expect(res.headers.get('Content-Security-Policy')).toContain("script-src 'self'")
  })
})

describe('the health path the probes use', () => {
  it('.relay.yml names /api/health, not a path that redirects', () => {
    const relay = yaml.load(readFileSync(resolve(ROOT, '.relay.yml'), 'utf8')) as { health: string }
    expect(relay.health).toBe(HEALTH_PATH)
  })

  it('is the same path both compose healthchecks probe from inside the container', () => {
    const relay = yaml.load(readFileSync(resolve(ROOT, '.relay.yml'), 'utf8')) as { health: string }
    for (const file of ['docker-compose.yml', 'docker-compose.traefik.yml']) {
      const doc = yaml.load(readFileSync(resolve(ROOT, file), 'utf8')) as {
        services: { app: { healthcheck: { test: string[] } } }
      }
      expect(doc.services.app.healthcheck.test[3]).toContain(relay.health)
    }
  })
})
