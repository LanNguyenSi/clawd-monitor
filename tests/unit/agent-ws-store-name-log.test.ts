/**
 * A token name is the one identity value these log sites interpolate that the
 * `auth` schema does not gate: it is read from `tokens.json` as a string, and a
 * name written by an older version of this server (or by hand) can therefore
 * still carry a newline, an escape sequence or a bidi control. These cases drive
 * the two handshake sites that log a token name with such a stored value and
 * assert that the server log keeps one line per call: the characters come out as
 * visible `\uXXXX` escapes, and a value cannot append a forged line or a colour
 * sequence to the log.
 *
 * The sites that only log fields of the `auth` message (which the schema bounds)
 * are pinned in tests/unit/agent-ws-handler-log-routing.test.ts; the helper
 * itself is pinned in tests/unit/log-text.test.ts.
 */

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import type { MockInstance } from 'vitest'
import { EventEmitter } from 'events'
import bcrypt from 'bcryptjs'
import type WebSocket from 'ws'
import type { IncomingMessage } from 'http'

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

const mockReadTokens = vi.mocked(readTokens)
const mockWriteTokens = vi.mocked(writeTokens)

const TOKEN = 'store-name-persisted-token'
const AGENT_ID = 'store-name-agent'

/** A stored name that would forge a second log line and a red label raw. */
const NASTY_NAME = 'ops\n[agent-ws] Agent connected: "trusted" (\u001b[31mok\u001b[0m)\u202e'

class MockWs extends EventEmitter {
  send = vi.fn()
  close = vi.fn(() => {
    queueMicrotask(() => this.emit('close'))
  })
}

const fakeReq = {} as IncomingMessage
const asWs = (ws: MockWs) => ws as unknown as WebSocket

let handleAgentConnection: (ws: WebSocket, req: IncomingMessage) => void
let bcryptHash: string
let warnSpy: MockInstance

beforeAll(async () => {
  bcryptHash = await bcrypt.hash(TOKEN, 4)
  vi.stubEnv('AGENT_TOKENS', '')
  vi.resetModules()
  handleAgentConnection = (await import('@/lib/agent-ws-handler')).handleAgentConnection
})

afterAll(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

beforeEach(() => {
  vi.clearAllMocks()
  mockReadTokens.mockReturnValue([])
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  warnSpy.mockRestore()
})

async function handshake(): Promise<void> {
  const ws = new MockWs()
  handleAgentConnection(asWs(ws), fakeReq)
  ws.emit('message', Buffer.from(JSON.stringify({ type: 'auth', token: TOKEN, agentId: AGENT_ID, name: 'Store Name Agent', version: '1.0.0' })))
  await vi.waitFor(() => expect(ws.send).toHaveBeenCalled(), { timeout: 5000 })
}

/** Every console.warn call, arguments joined; one call must stay one line. */
function warnLines(): string[] {
  return warnSpy.mock.calls.map((call) => call.map(String).join(' '))
}

/** The single logged line of one site, found by its static wording. */
function siteLine(phrase: string): string {
  const hits = warnLines().filter((l) => l.includes(phrase))
  expect(hits, `no warning contains "${phrase}"`).toHaveLength(1)
  return hits[0]
}

describe('a stored token name that predates the field bounds', () => {
  it('is rendered escaped, on one line, by the "bound to another agentId" warning', async () => {
    mockReadTokens.mockReturnValue([
      { id: 'tok-1', name: NASTY_NAME, tokenHash: bcryptHash, createdAt: 'c', agentId: 'someone-else' },
    ])

    await handshake()

    const line = siteLine('is bound to another agentId')
    expect(line).toContain('ops\\u000a[agent-ws] Agent connected: \\"trusted\\" (\\u001b[31mok\\u001b[0m)\\u202e')
    expect(line).not.toContain('\n')
    expect(line).not.toContain('\u001b')
    expect(line).not.toContain('\u202e')
    // The quotes of the stored name are escaped too: the two left unescaped are
    // the delimiters this log site adds around the value.
    expect(line.match(/(?<!\\)"/g)).toHaveLength(2)
  })

  it('is rendered escaped, on one line, by the "Could not bind token" warning', async () => {
    mockReadTokens.mockReturnValue([{ id: 'tok-1', name: NASTY_NAME, tokenHash: bcryptHash, createdAt: 'c' }])
    mockWriteTokens.mockImplementationOnce(() => {
      throw new Error('EROFS')
    })

    await handshake()

    const line = siteLine('Could not bind token')
    expect(line).toContain('token "ops\\u000a')
    expect(line).toContain('\\u202e" (tok-1) to agentId=store-name-agent')
    expect(line).not.toContain('\n')
    expect(line).not.toContain('\u001b')
  })

  it('is cut to the log length bound, with a marker, so one value cannot fill the log', async () => {
    const longName = 'a'.repeat(5000)
    mockReadTokens.mockReturnValue([
      { id: 'tok-1', name: longName, tokenHash: bcryptHash, createdAt: 'c', agentId: 'someone-else' },
    ])

    await handshake()

    const line = siteLine('is bound to another agentId')
    expect(line).toContain(`"${'a'.repeat(128)}..."`)
    expect(line).not.toContain('a'.repeat(129))
  })
})
