/**
 * Unit tests for src/lib/agent-registry.ts
 *
 * The exported `registry` is a globalThis singleton. We clear registry.agents
 * before each test to get a clean slate without module reloading.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { MockInstance } from 'vitest'
import { registry, parseAgentTtlMs, DEFAULT_AGENT_TTL_MS, AGENT_REGISTRY_MAX_ENTRIES } from '@/lib/agent-registry'
import type { AgentSnapshot } from '@/lib/agent-registry'
import type WebSocket from 'ws'

// ── helpers ───────────────────────────────────────────────────────────────────

function makeMockWs() {
  return {
    send: vi.fn(),
    close: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    removeAllListeners: vi.fn(),
  } as unknown as WebSocket
}

function makeMeta(agentId: string) {
  return {
    agentId,
    name: `Agent ${agentId}`,
    version: '1.0.0',
    token: `token-${agentId}`,
    gatewayUrl: 'https://gw.example.com',
    gatewayToken: 'gw-secret',
  }
}

function makeSnapshot(agentId: string): AgentSnapshot {
  return {
    agentId,
    name: `Agent ${agentId}`,
    timestamp: Date.now(),
    version: '1.0.0',
    sessions: [],
    cronJobs: [],
    metrics: { cpuPercent: 5, memUsedBytes: 100, memTotalBytes: 1000, uptimeSeconds: 60 },
    memoryFiles: { memory: 'some memory' },
    containers: [],
  }
}

beforeEach(() => {
  registry.agents.clear()
})

// ── register ──────────────────────────────────────────────────────────────────

describe('register', () => {
  it('creates a new entry with online=true', () => {
    const ws = makeMockWs()
    registry.register(ws, makeMeta('agent-1'))

    expect(registry.agents.has('agent-1')).toBe(true)
    const entry = registry.agents.get('agent-1')!
    expect(entry.online).toBe(true)
    expect(entry.ws).toBe(ws)
    expect(entry.agentId).toBe('agent-1')
    expect(entry.name).toBe('Agent agent-1')
    expect(entry.token).toBe('token-agent-1')
    expect(entry.gatewayToken).toBe('gw-secret')
  })

  it('sets connectedAt to approximately now', () => {
    const before = Date.now()
    registry.register(makeMockWs(), makeMeta('agent-2'))
    const after = Date.now()
    const entry = registry.agents.get('agent-2')!
    expect(entry.connectedAt).toBeGreaterThanOrEqual(before)
    expect(entry.connectedAt).toBeLessThanOrEqual(after)
  })

  it('initialises lastSnapshotAt to 0 and lastSnapshot to null for a new agent', () => {
    registry.register(makeMockWs(), makeMeta('agent-new'))
    const entry = registry.agents.get('agent-new')!
    expect(entry.lastSnapshotAt).toBe(0)
    expect(entry.lastSnapshot).toBeNull()
  })

  it('preserves lastSnapshot / lastSnapshotAt on reconnect', () => {
    const ws1 = makeMockWs()
    registry.register(ws1, makeMeta('agent-r'))
    const snap = makeSnapshot('agent-r')
    registry.update(ws1, 'agent-r', snap)

    const ws2 = makeMockWs()
    registry.register(ws2, makeMeta('agent-r'))

    const entry = registry.agents.get('agent-r')!
    expect(entry.lastSnapshot).toBe(snap)
    expect(entry.lastSnapshotAt).toBeGreaterThan(0)
    expect(entry.online).toBe(true)
    expect(entry.ws).toBe(ws2)
  })

  it('sets entry.ws to the NEW ws BEFORE the old ws can disconnect', () => {
    const ws1 = makeMockWs()
    registry.register(ws1, makeMeta('agent-recon'))

    const ws2 = makeMockWs()
    registry.register(ws2, makeMeta('agent-recon'))

    // Simulate old ws closing AFTER the new one registered — must NOT mark offline
    registry.disconnect('agent-recon', ws1)

    expect(registry.agents.get('agent-recon')!.online).toBe(true)
  })
})

// ── update ────────────────────────────────────────────────────────────────────

describe('update', () => {
  it('stores the snapshot and sets online=true', () => {
    const ws = makeMockWs()
    registry.register(ws, makeMeta('agent-u'))
    const snap = makeSnapshot('agent-u')
    expect(registry.update(ws, 'agent-u', snap)).toBe(true)

    const entry = registry.agents.get('agent-u')!
    expect(entry.lastSnapshot).toBe(snap)
    expect(entry.online).toBe(true)
    expect(entry.lastSnapshotAt).toBeGreaterThan(0)
  })

  it('is a no-op for an unknown agentId', () => {
    // Should not throw, and reports that nothing was stored
    const ws = makeMockWs()
    expect(() => registry.update(ws, 'ghost-agent', makeSnapshot('ghost-agent'))).not.toThrow()
    expect(registry.update(ws, 'ghost-agent', makeSnapshot('ghost-agent'))).toBe(false)
    expect(registry.agents.has('ghost-agent')).toBe(false)
  })

  it('ignores a snapshot from a replaced ws and keeps the current data', () => {
    const wsOld = makeMockWs()
    registry.register(wsOld, makeMeta('agent-replaced'))
    const wsNew = makeMockWs()
    registry.register(wsNew, makeMeta('agent-replaced'))

    const fresh = makeSnapshot('agent-replaced')
    expect(registry.update(wsNew, 'agent-replaced', fresh)).toBe(true)
    const stampedAt = registry.agents.get('agent-replaced')!.lastSnapshotAt

    const injected = { ...makeSnapshot('agent-replaced'), name: 'injected' }
    expect(registry.update(wsOld, 'agent-replaced', injected)).toBe(false)

    const entry = registry.agents.get('agent-replaced')!
    expect(entry.lastSnapshot).toBe(fresh)
    expect(entry.lastSnapshotAt).toBe(stampedAt)
    expect(entry.online).toBe(true)
    expect(entry.ws).toBe(wsNew)
  })

  it('does not bring an offline agent back online from a replaced ws', () => {
    const wsOld = makeMockWs()
    registry.register(wsOld, makeMeta('agent-replaced-offline'))
    const wsNew = makeMockWs()
    registry.register(wsNew, makeMeta('agent-replaced-offline'))
    registry.disconnect('agent-replaced-offline', wsNew)

    expect(registry.update(wsOld, 'agent-replaced-offline', makeSnapshot('agent-replaced-offline'))).toBe(false)

    const entry = registry.agents.get('agent-replaced-offline')!
    expect(entry.online).toBe(false)
    expect(entry.lastSnapshot).toBeNull()
  })

  it('keeps working across a reconnect: the old ws closing leaves the new one online and writable', () => {
    const wsOld = makeMockWs()
    registry.register(wsOld, makeMeta('agent-reconnect'))
    const wsNew = makeMockWs()
    registry.register(wsNew, makeMeta('agent-reconnect'))

    registry.disconnect('agent-reconnect', wsOld)
    expect(registry.agents.get('agent-reconnect')!.online).toBe(true)

    const snap = makeSnapshot('agent-reconnect')
    expect(registry.update(wsNew, 'agent-reconnect', snap)).toBe(true)
    expect(registry.agents.get('agent-reconnect')!.lastSnapshot).toBe(snap)
    expect(registry.agents.get('agent-reconnect')!.online).toBe(true)
  })

  it('does not close the replaced ws itself', () => {
    const wsOld = makeMockWs()
    registry.register(wsOld, makeMeta('agent-no-close'))
    registry.register(makeMockWs(), makeMeta('agent-no-close'))
    registry.update(wsOld, 'agent-no-close', makeSnapshot('agent-no-close'))

    expect(wsOld.close).not.toHaveBeenCalled()
  })
})

// ── AgentSnapshot memoryFiles ─────────────────────────────────────────────────

describe('AgentSnapshot memoryFiles', () => {
  it('stores memoryFiles.yesterday on the snapshot', () => {
    const ws = makeMockWs()
    registry.register(ws, makeMeta('agent-mem'))

    const snap: AgentSnapshot = {
      agentId: 'agent-mem',
      name: 'Agent agent-mem',
      timestamp: Date.now(),
      version: '1.0.0',
      sessions: [],
      cronJobs: [],
      metrics: { cpuPercent: 5, memUsedBytes: 100, memTotalBytes: 1000, uptimeSeconds: 60 },
      memoryFiles: { memory: 'm', today: 't', yesterday: 'y' },
      containers: [],
    }
    registry.update(ws, 'agent-mem', snap)

    const entry = registry.agents.get('agent-mem')!
    expect(entry.lastSnapshot?.memoryFiles.yesterday).toBe('y')
  })
})

// ── disconnect ────────────────────────────────────────────────────────────────

describe('disconnect', () => {
  it('marks the agent offline when called with the current ws', () => {
    const ws = makeMockWs()
    registry.register(ws, makeMeta('agent-d'))
    registry.disconnect('agent-d', ws)

    expect(registry.agents.get('agent-d')!.online).toBe(false)
  })

  it('does NOT mark the agent offline when called with a stale (replaced) ws', () => {
    const ws1 = makeMockWs()
    registry.register(ws1, makeMeta('agent-stale'))

    const ws2 = makeMockWs()
    registry.register(ws2, makeMeta('agent-stale'))

    registry.disconnect('agent-stale', ws1) // stale ws

    expect(registry.agents.get('agent-stale')!.online).toBe(true)
  })

  it('requires the closing socket at compile time', () => {
    const ws = makeMockWs()
    registry.register(ws, makeMeta('agent-no-ws'))
    // @ts-expect-error ws is required: a caller that is not the current socket cannot disconnect
    registry.disconnect('agent-no-ws')

    expect(registry.agents.get('agent-no-ws')!.online).toBe(true)
  })

  it('is a no-op for an unknown agentId', () => {
    expect(() => registry.disconnect('nobody', makeMockWs())).not.toThrow()
  })
})

// ── cleanup ───────────────────────────────────────────────────────────────────

describe('cleanup', () => {
  it('evicts offline agents whose lastSnapshotAt is past the TTL', () => {
    const ws = makeMockWs()
    registry.register(ws, makeMeta('agent-evict'))
    registry.disconnect('agent-evict', ws)

    // Back-date the snapshot timestamp so it is well past the TTL
    registry.agents.get('agent-evict')!.lastSnapshotAt = Date.now() - 999_999

    registry.cleanup()

    expect(registry.agents.has('agent-evict')).toBe(false)
  })

  it('keeps online agents regardless of their lastSnapshotAt age', () => {
    const ws = makeMockWs()
    registry.register(ws, makeMeta('agent-keep-online'))
    registry.agents.get('agent-keep-online')!.lastSnapshotAt = Date.now() - 999_999
    // online = true (not disconnected)

    registry.cleanup()

    expect(registry.agents.has('agent-keep-online')).toBe(true)
  })

  it('keeps offline agents that are within the TTL window', () => {
    const ws = makeMockWs()
    registry.register(ws, makeMeta('agent-keep-recent'))
    registry.disconnect('agent-keep-recent', ws)
    // lastSnapshotAt defaults to 0, but set it to now so it is recent
    registry.agents.get('agent-keep-recent')!.lastSnapshotAt = Date.now()

    registry.cleanup()

    expect(registry.agents.has('agent-keep-recent')).toBe(true)
  })
})

// ── getAll / getAgent ─────────────────────────────────────────────────────────

describe('getAll', () => {
  it('returns public entries for all registered agents', () => {
    registry.register(makeMockWs(), makeMeta('ga-1'))
    registry.register(makeMockWs(), makeMeta('ga-2'))

    const all = registry.getAll()
    expect(all).toHaveLength(2)
    expect(all.map((e) => e.agentId).sort()).toEqual(['ga-1', 'ga-2'])
  })

  it('triggers cleanup and removes expired offline entries', () => {
    const ws = makeMockWs()
    registry.register(ws, makeMeta('ga-stale'))
    registry.disconnect('ga-stale', ws)
    registry.agents.get('ga-stale')!.lastSnapshotAt = Date.now() - 999_999

    const all = registry.getAll()
    expect(all.find((e) => e.agentId === 'ga-stale')).toBeUndefined()
  })
})

describe('getAgent', () => {
  it('returns the public entry for a known agentId', () => {
    registry.register(makeMockWs(), makeMeta('gg-1'))
    const pub = registry.getAgent('gg-1')
    expect(pub).not.toBeNull()
    expect(pub!.agentId).toBe('gg-1')
  })

  it('returns null for an unknown agentId', () => {
    expect(registry.getAgent('nobody')).toBeNull()
  })
})

// ── toPublicEntry (verified via getAll / getAgent) ────────────────────────────

describe('toPublicEntry – field stripping', () => {
  it('strips the ws field from public entries', () => {
    registry.register(makeMockWs(), makeMeta('strip-1'))
    const pub = registry.getAgent('strip-1')!
    expect(pub).not.toHaveProperty('ws')
  })

  it('strips the token field from public entries', () => {
    registry.register(makeMockWs(), makeMeta('strip-2'))
    const pub = registry.getAgent('strip-2')!
    expect(pub).not.toHaveProperty('token')
  })

  it('strips the gatewayToken field from public entries', () => {
    registry.register(makeMockWs(), makeMeta('strip-3'))
    const pub = registry.getAgent('strip-3')!
    expect(pub).not.toHaveProperty('gatewayToken')
  })

  it('exposes gatewayUrl (not a secret) in public entries', () => {
    registry.register(makeMockWs(), makeMeta('strip-4'))
    const pub = registry.getAgent('strip-4')!
    expect(pub.gatewayUrl).toBe('https://gw.example.com')
  })
})

// ── AGENT_TTL_MS parsing ──────────────────────────────────────────────────────
// Precedence: a plain positive integer (digits only, after trim) wins;
// anything else (absent keeps the silent default; empty, whitespace,
// non-digits, units, zero, negative, fractional) falls back to
// DEFAULT_AGENT_TTL_MS with one console.warn.

describe('parseAgentTtlMs', () => {
  let warn: MockInstance

  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('uses the default without warning when the variable is absent', () => {
    expect(parseAgentTtlMs(undefined)).toBe(DEFAULT_AGENT_TTL_MS)
    expect(warn).not.toHaveBeenCalled()
  })

  it.each([
    ['', 'empty'],
    ['   ', 'whitespace'],
    ['abc', 'non-numeric'],
    ['5min', 'minute-unit'],
    ['300s', 'second-unit'],
    ['0', 'zero'],
    ['-5', 'negative'],
    ['1.5', 'fractional'],
  ])('falls back to the default and warns once for %s', (raw, label) => {
    expect(parseAgentTtlMs(raw), label).toBe(DEFAULT_AGENT_TTL_MS)
    expect(warn).toHaveBeenCalledTimes(1)
    const msg = String(warn.mock.calls[0][0])
    expect(msg).toContain('AGENT_TTL_MS')
    expect(msg).toContain(String(DEFAULT_AGENT_TTL_MS))
    expect(msg).toContain(JSON.stringify(raw))
  })

  it('accepts a plain positive integer with no warning', () => {
    expect(parseAgentTtlMs('45000')).toBe(45000)
    expect(warn).not.toHaveBeenCalled()
  })

  it('accepts a valid value with surrounding spaces', () => {
    expect(parseAgentTtlMs('  60000  ')).toBe(60000)
    expect(warn).not.toHaveBeenCalled()
  })

  it('prunes an offline agent once the parsed TTL has elapsed', () => {
    const ttl = parseAgentTtlMs(undefined)
    expect(Number.isFinite(ttl)).toBe(true)

    const ws = makeMockWs()
    registry.register(ws, makeMeta('agent-ttl-prune'))
    registry.disconnect('agent-ttl-prune', ws)
    registry.agents.get('agent-ttl-prune')!.lastSnapshotAt = Date.now() - ttl - 1000

    registry.cleanup()

    expect(registry.agents.has('agent-ttl-prune')).toBe(false)
  })

  it('a valid env value wins over the default and drives pruning', async () => {
    const savedEnv = process.env.AGENT_TTL_MS
    const g = globalThis as unknown as { agentRegistry?: unknown }
    const savedRegistry = g.agentRegistry
    process.env.AGENT_TTL_MS = '1500'
    delete g.agentRegistry
    vi.resetModules()
    try {
      const mod = await import('@/lib/agent-registry')
      expect(mod.parseAgentTtlMs(process.env.AGENT_TTL_MS)).toBe(1500)

      const ws = makeMockWs()
      mod.registry.register(ws, makeMeta('agent-env-ttl'))
      mod.registry.disconnect('agent-env-ttl', ws)
      mod.registry.agents.get('agent-env-ttl')!.lastSnapshotAt = Date.now() - 2000

      mod.registry.cleanup()

      expect(mod.registry.agents.has('agent-env-ttl')).toBe(false)
    } finally {
      if (savedEnv === undefined) delete process.env.AGENT_TTL_MS
      else process.env.AGENT_TTL_MS = savedEnv
      g.agentRegistry = savedRegistry
      vi.resetModules()
    }
  })
})

describe('registry.remove', () => {
  beforeEach(() => { registry.agents.clear() })

  it('removes an offline agent', () => {
    const ws = makeMockWs()
    registry.register(ws, makeMeta('rm-off'))
    registry.disconnect('rm-off', ws)
    expect(registry.remove('rm-off')).toBe('removed')
    expect(registry.getAgent('rm-off')).toBeNull()
  })

  it('refuses to remove an online agent', () => {
    registry.register(makeMockWs(), makeMeta('rm-on'))
    expect(registry.remove('rm-on')).toBe('online')
    expect(registry.getAgent('rm-on')).not.toBeNull()
  })

  it('reports not_found for an unknown agent', () => {
    expect(registry.remove('nope')).toBe('not_found')
  })
})

describe('registry.register cap and registry.owns', () => {
  beforeEach(() => { registry.agents.clear() })

  it('returns true and owns() is true only for the socket that registered last', () => {
    const wsOld = makeMockWs()
    const wsNew = makeMockWs()
    expect(registry.register(wsOld, makeMeta('own-1'))).toBe(true)
    expect(registry.owns(wsOld, 'own-1')).toBe(true)
    expect(registry.register(wsNew, makeMeta('own-1'))).toBe(true)
    expect(registry.owns(wsOld, 'own-1')).toBe(false)
    expect(registry.owns(wsNew, 'own-1')).toBe(true)
    expect(registry.owns(wsNew, 'unknown')).toBe(false)
  })

  it('refuses a new agentId at AGENT_REGISTRY_MAX_ENTRIES and changes nothing, but replaces an existing one', () => {
    for (let i = 0; i < AGENT_REGISTRY_MAX_ENTRIES; i++) registry.register(makeMockWs(), makeMeta(`cap-${i}`))
    expect(registry.agents.size).toBe(AGENT_REGISTRY_MAX_ENTRIES)

    expect(registry.register(makeMockWs(), makeMeta('cap-new'))).toBe(false)
    expect(registry.agents.has('cap-new')).toBe(false)
    expect(registry.agents.size).toBe(AGENT_REGISTRY_MAX_ENTRIES)

    const wsRe = makeMockWs()
    expect(registry.register(wsRe, makeMeta('cap-3'))).toBe(true)
    expect(registry.owns(wsRe, 'cap-3')).toBe(true)
    expect(registry.agents.size).toBe(AGENT_REGISTRY_MAX_ENTRIES)
  })

  it('one below the cap still admits a new agentId', () => {
    for (let i = 0; i < AGENT_REGISTRY_MAX_ENTRIES - 1; i++) registry.register(makeMockWs(), makeMeta(`cap-${i}`))
    expect(registry.register(makeMockWs(), makeMeta('cap-last'))).toBe(true)
    expect(registry.agents.size).toBe(AGENT_REGISTRY_MAX_ENTRIES)
  })
})
