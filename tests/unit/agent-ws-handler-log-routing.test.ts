/**
 * Every `console.*` site of src/lib/agent-ws-handler.ts that interpolates a
 * value supplied by the client (the `agentId`, `name` and `version` of an auth
 * message) or held in the token store must render it through logSafe().
 *
 * These sites are not reachable with an unsafe value any more: the `auth`
 * schema refuses control and format characters, so a test cannot send a newline
 * through them and watch it disappear. What is pinned here is therefore the
 * routing: logSafe() is mocked to wrap its output in `@@` markers, and each case
 * inspects the one log line of its own site, so a site that went back to the
 * raw value loses its markers and fails.
 *
 * The rendering itself is pinned in tests/unit/log-text.test.ts. The two sites
 * whose value the schema does not gate (a token name read from the store) are
 * covered end to end, with the real helper, in
 * tests/unit/agent-ws-store-name-log.test.ts.
 */

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'events'
import bcrypt from 'bcryptjs'
import type WebSocket from 'ws'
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

vi.mock('@/lib/agent-registry', () => ({
  registry: {
    agents: new Map(),
    register: vi.fn(() => true),
    update: vi.fn(() => true),
    disconnect: vi.fn(),
    getAll: vi.fn(() => []),
    getAgent: vi.fn(() => null),
    cleanup: vi.fn(),
    owns: vi.fn(() => true),
  },
}))

import { readTokens, writeTokens } from '@/lib/data-store'
import { registry } from '@/lib/agent-registry'

const mockReadTokens = vi.mocked(readTokens)
const mockWriteTokens = vi.mocked(writeTokens)
const mockRegistry = registry as typeof registry & {
  register: ReturnType<typeof vi.fn>
  update: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
}

const STATIC_TOKEN = 'log-routing-static-token'
const STORE_TOKEN = 'log-routing-persisted-token'

class MockWs extends EventEmitter {
  send = vi.fn()
  close = vi.fn(() => {
    queueMicrotask(() => this.emit('close'))
  })
}

const fakeReq = {} as IncomingMessage
const asWs = (ws: MockWs) => ws as unknown as WebSocket

/** Every argument of every console.log and console.warn call, joined per call. */
function loggedLines(spies: Array<{ mock: { calls: unknown[][] } }>): string[] {
  return spies.flatMap((s) => s.mock.calls.map((call) => call.map(String).join(' ')))
}

/** The one logged line of a site, found by its static wording. */
function lineWith(lines: string[], phrase: string): string {
  const hits = lines.filter((l) => l.includes(phrase))
  expect(hits, `no log line contains "${phrase}": ${lines.join(' | ')}`).toHaveLength(1)
  return hits[0]
}

let handleAgentConnection: (ws: WebSocket, req: IncomingMessage) => void
let logSpy: ReturnType<typeof vi.spyOn>
let warnSpy: ReturnType<typeof vi.spyOn>

async function connect(payload: Record<string, unknown>): Promise<MockWs> {
  const ws = new MockWs()
  handleAgentConnection(asWs(ws), fakeReq)
  ws.emit('message', Buffer.from(JSON.stringify({ type: 'auth', ...payload })))
  await vi.waitFor(() => expect(ws.send.mock.calls.length + ws.close.mock.calls.length).toBeGreaterThan(0), {
    timeout: 5000,
  })
  return ws
}

/** The agent identity of these cases, chosen so each field is recognisable. */
const ID = 'marker-agent-7'
const NAME = 'Marker Agent'

const SNAPSHOT = {
  type: 'snapshot' as const,
  data: {
    agentId: ID,
    name: NAME,
    timestamp: 1,
    version: '1.0.0',
    sessions: [],
    cronJobs: [],
    metrics: { cpuPercent: 0, memUsedBytes: 0, memTotalBytes: 0, uptimeSeconds: 0 },
    memoryFiles: {},
    containers: [],
  },
}

beforeAll(async () => {
  vi.stubEnv('AGENT_TOKENS', STATIC_TOKEN)
  vi.resetModules()
  handleAgentConnection = (await import('@/lib/agent-ws-handler')).handleAgentConnection
})

afterAll(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

beforeEach(() => {
  vi.clearAllMocks()
  mockRegistry.register.mockReturnValue(true)
  mockRegistry.update.mockReturnValue(true)
  mockReadTokens.mockReturnValue([])
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  logSpy.mockRestore()
  warnSpy.mockRestore()
})

const lines = () => loggedLines([logSpy, warnSpy])

describe('log sites that report a successful handshake', () => {
  it('renders name and agentId of the "Agent connected" line through logSafe', async () => {
    await connect({ token: STATIC_TOKEN, agentId: ID, name: NAME, version: '1.0.0' })

    expect(lineWith(lines(), 'Agent connected: ')).toBe(
      `[agent-ws] Agent connected: "@@${NAME}@@" (@@${ID}@@)`,
    )
  })

  it('renders agentId of the "Agent disconnected" line through logSafe', async () => {
    const ws = await connect({ token: STATIC_TOKEN, agentId: ID, name: NAME, version: '1.0.0' })
    logSpy.mockClear()

    ws.emit('close')

    expect(lineWith(lines(), 'Agent disconnected: ')).toBe(`[agent-ws] Agent disconnected: @@${ID}@@`)
  })

  it('renders agentId of the socket error line through logSafe', async () => {
    const ws = await connect({ token: STATIC_TOKEN, agentId: ID, name: NAME, version: '1.0.0' })
    warnSpy.mockClear()

    ws.emit('error', new Error('socket exploded'))

    expect(lineWith(lines(), 'Error for ')).toContain(`[agent-ws] Error for @@${ID}@@: socket exploded`)
  })
})

describe('log sites that report a refused or replaced connection', () => {
  it('renders agentId of the "no longer owns the agent entry" line through logSafe', async () => {
    const ws = await connect({ token: STATIC_TOKEN, agentId: ID, name: NAME, version: '1.0.0' })
    mockRegistry.update.mockReturnValueOnce(false)
    warnSpy.mockClear()

    ws.emit('message', Buffer.from(JSON.stringify(SNAPSHOT)))
    await vi.waitFor(() => expect(ws.close).toHaveBeenCalledWith(4000, 'Replaced by a newer connection'), {
      timeout: 5000,
    })

    expect(lineWith(lines(), 'no longer owns the agent entry')).toContain(
      `[agent-ws] Closing connection of agent @@${ID}@@:`,
    )
  })

  it('renders agentId of the "agent registry is full" line through logSafe', async () => {
    mockRegistry.register.mockReturnValueOnce(false)

    await connect({ token: STATIC_TOKEN, agentId: ID, name: NAME, version: '1.0.0' })

    expect(lineWith(lines(), 'the agent registry is full')).toContain(
      `[agent-ws] Refusing connection of agent @@${ID}@@:`,
    )
  })
})

describe('log sites that report a failed handshake', () => {
  it('renders agentId of the "invalid token" line through logSafe', async () => {
    mockReadTokens.mockReturnValue([])

    await connect({ token: 'not-a-known-token', agentId: ID, name: NAME, version: '1.0.0' })

    expect(lineWith(lines(), 'invalid token')).toContain(`Auth failed for agentId=@@${ID}@@`)
  })

  it('renders agentId of the static-token-cannot-claim-a-bound-agentId line through logSafe', async () => {
    mockReadTokens.mockReturnValue([
      { id: 'tok-bound', name: 'stored name', tokenHash: 'h', createdAt: 'c', agentId: ID },
    ])

    await connect({ token: STATIC_TOKEN, agentId: ID, name: NAME, version: '1.0.0' })

    expect(lineWith(lines(), 'cannot claim an agentId bound to a persisted token')).toContain(
      `Auth failed for agentId=@@${ID}@@`,
    )
  })

  it('renders agentId, token name and token id of the "bound to another agentId" line through logSafe', async () => {
    const hash = await bcrypt.hash(STORE_TOKEN, 4)
    mockReadTokens.mockReturnValue([
      { id: 'tok-1', name: 'stored name', tokenHash: hash, createdAt: 'c', agentId: 'someone-else' },
    ])

    await connect({ token: STORE_TOKEN, agentId: ID, name: NAME, version: '1.0.0' })

    expect(lineWith(lines(), 'is bound to another agentId')).toContain(
      `Auth failed for agentId=@@${ID}@@: token "@@stored name@@" (@@tok-1@@)`,
    )
  })

  it('renders token name, token id and agentId of the "Could not bind token" line through logSafe', async () => {
    const hash = await bcrypt.hash(STORE_TOKEN, 4)
    mockReadTokens.mockReturnValue([
      { id: 'tok-1', name: 'stored name', tokenHash: hash, createdAt: 'c' },
    ])
    mockWriteTokens.mockImplementationOnce(() => {
      throw new Error('EROFS')
    })

    await connect({ token: STORE_TOKEN, agentId: ID, name: NAME, version: '1.0.0' })

    expect(lineWith(lines(), 'Could not bind token')).toContain(
      `Could not bind token "@@stored name@@" (@@tok-1@@) to agentId=@@${ID}@@`,
    )
  })
})
