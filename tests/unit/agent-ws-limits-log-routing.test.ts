/**
 * The heartbeat warning of src/lib/agent-ws-limits.ts that names an agent
 * renders its `agentId` through logSafe(), like every other site that writes a
 * client-supplied value to the log.
 *
 * The value comes from an `auth` message, so the schema already refuses a
 * control character in it; what is pinned here is the routing: logSafe() is
 * mocked to wrap its output in `@@` markers, and the case asserts the markers
 * in the line the heartbeat logs for a replaced socket. The rendering itself is
 * pinned in tests/unit/log-text.test.ts.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { MockInstance } from 'vitest'
import { EventEmitter } from 'events'
import type WebSocket from 'ws'
import type { WebSocketServer } from 'ws'
import type { IncomingMessage } from 'http'

vi.mock('@/lib/log-text', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/log-text')>()
  return {
    ...real,
    logSafe: (value: string, max?: number) => `@@${real.logSafe(value, max)}@@`,
  }
})

vi.mock('@/lib/data-store', () => ({
  readTokens: vi.fn(() => []),
  writeTokens: vi.fn(),
}))

const STATIC_TOKEN = 'limits-log-static-token'
const AGENT_ID = 'limits-marker-agent'

class MockWs extends EventEmitter {
  send = vi.fn()
  ping = vi.fn()
  close = vi.fn(() => {
    queueMicrotask(() => this.emit('close'))
  })
  terminate = vi.fn(() => {
    queueMicrotask(() => this.emit('close'))
  })
}

const asWs = (ws: MockWs) => ws as unknown as WebSocket
const reqFrom = (peer: string) => ({ socket: { remoteAddress: peer }, headers: {} }) as unknown as IncomingMessage

type Limits = typeof import('@/lib/agent-ws-limits')
let limits: Limits
let handle: (ws: WebSocket, req: IncomingMessage) => void
let wss: WebSocketServer
let warnSpy: MockInstance

async function connect(): Promise<MockWs> {
  const ws = new MockWs()
  handle(asWs(ws), reqFrom('10.9.9.9'))
  ws.emit(
    'message',
    Buffer.from(JSON.stringify({ type: 'auth', token: STATIC_TOKEN, agentId: AGENT_ID, name: 'Limits Agent', version: '1.0.0' })),
  )
  await vi.advanceTimersByTimeAsync(0)
  expect(ws.send.mock.calls.map((c) => JSON.parse(c[0] as string).type)).toContain('auth_ok')
  return ws
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubEnv('AGENT_TOKENS', STATIC_TOKEN)
  vi.stubEnv('TRUSTED_PROXY_HOPS', '')
  vi.resetModules()
  limits = await import('@/lib/agent-ws-limits')
  const { registry } = await import('@/lib/agent-registry')
  registry.agents.clear()
  handle = (await import('@/lib/agent-ws-handler')).handleAgentConnection
  wss = limits.createAgentWebSocketServer()
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(async () => {
  warnSpy.mockRestore()
  wss.close()
  await vi.advanceTimersByTimeAsync(0)
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('heartbeat log site of a replaced socket', () => {
  it('renders the agentId of its warning through logSafe, once per replacement', async () => {
    const replaced = await connect()
    await connect() // a newer connection of the same agentId takes the entry
    warnSpy.mockClear()

    await vi.advanceTimersByTimeAsync(limits.AGENT_WS_PING_INTERVAL_MS)

    const lines = warnSpy.mock.calls.map((c) => c.map(String).join(' '))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toBe(
      `[agent-ws] Closing connection of agent @@${AGENT_ID}@@: this connection no longer owns the agent entry`,
    )
    expect(replaced.close).toHaveBeenCalledWith(4000, 'Replaced by a newer connection')
  })
})
