/**
 * The log sites of src/lib/agent-ws-limits.ts that name an agent render its
 * `agentId` through logSafe(), like every other site that writes a
 * client-supplied value to the log.
 *
 * The value comes from an `auth` message, so the schema already refuses a
 * control character in it; what is pinned here is the routing: logSafe() is
 * mocked to wrap its output in `@@` markers, and each case asserts the markers
 * in the line its site logs (a replaced socket on the heartbeat tick, a socket
 * that missed a pong, a socket refused by the per-key cap). The rendering itself
 * is pinned in tests/unit/log-text.test.ts.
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

async function connect(agentId = AGENT_ID, peer = '10.9.9.9'): Promise<MockWs> {
  const ws = new MockWs()
  handle(asWs(ws), reqFrom(peer))
  ws.emit(
    'message',
    Buffer.from(JSON.stringify({ type: 'auth', token: STATIC_TOKEN, agentId, name: 'Limits Agent', version: '1.0.0' })),
  )
  await vi.advanceTimersByTimeAsync(0)
  expect(ws.send.mock.calls.map((c) => JSON.parse(c[0] as string).type)).toContain('auth_ok')
  return ws
}

/** Same handshake, for the connection a cap is expected to refuse. */
async function attempt(agentId: string, peer = '10.9.9.9'): Promise<MockWs> {
  const ws = new MockWs()
  handle(asWs(ws), reqFrom(peer))
  ws.emit(
    'message',
    Buffer.from(JSON.stringify({ type: 'auth', token: STATIC_TOKEN, agentId, name: 'Limits Agent', version: '1.0.0' })),
  )
  await vi.advanceTimersByTimeAsync(0)
  return ws
}

const warnLines = () => warnSpy.mock.calls.map((c) => c.map(String).join(' '))
const tick = (times = 1) => vi.advanceTimersByTimeAsync(limits.AGENT_WS_PING_INTERVAL_MS * times)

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

describe('heartbeat log site of a socket that missed a pong', () => {
  it('renders the agentId of its warning through logSafe', async () => {
    const ws = await connect()
    await tick() // pinged; the mock never answers with a pong
    warnSpy.mockClear()

    await tick() // the previous ping is still unanswered

    const lines = warnLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toBe(`[agent-ws] Terminating connection of agent @@${AGENT_ID}@@: no pong since the last ping`)
    expect(ws.terminate).toHaveBeenCalledTimes(1)
  })
})

describe('log site of a connection refused by the per-key cap', () => {
  it('renders the agentId of its warning through logSafe', async () => {
    for (let i = 0; i < limits.AGENT_WS_MAX_AUTHENTICATED_PER_KEY; i++) {
      await connect(`cap-agent-${i}`)
    }
    warnSpy.mockClear()

    const refused = await attempt('cap-agent-refused')

    const lines = warnLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toBe(
      '[agent-ws] Refusing connection of agent @@cap-agent-refused@@: too many authenticated connections',
    )
    expect(refused.close).toHaveBeenCalledWith(1013, 'Server busy')
    expect(refused.send.mock.calls.map((c) => JSON.parse(c[0] as string).type)).not.toContain('auth_ok')
  })
})
