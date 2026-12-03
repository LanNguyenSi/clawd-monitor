# Agent WebSocket Protocol

This is the authoritative message-format reference for `clawd-monitor-agent`
clients. It documents what the server actually implements in `server.ts`,
`src/lib/agent-ws-handler.ts`, `src/lib/schemas.ts`, and
`src/lib/agent-registry.ts`. The code is the source of truth; if this doc and the
code disagree, the code wins.

## Endpoint

```
ws(s)://<clawd-monitor-host>/api/agents/ws
```

The custom server upgrades only this exact path; any other upgrade request is
destroyed in production (in development it goes to Next for HMR). No user JWT is required — agents authenticate with an agent token.

## Handshake

The first valid message MUST be an `auth` message. A valid `snapshot` or
`ping` sent before authentication is rejected with `auth_error` ("Expected
auth message first") and the socket is closed; malformed messages are handled
as described under [Errors](#errors).

Agent → server:

```json
{
  "type": "auth",
  "token": "<agent-token>",
  "agentId": "<stable-unique-id>",
  "name": "<display-name>",
  "version": "<agent-version>",
  "gatewayUrl": "http://localhost:18789",
  "gatewayToken": "<optional OpenClaw token>"
}
```

- `token` is required and non-empty. `agentId` and `name` are 1 to 128
  characters and `version` is 1 to 64. None of the three may contain a control
  or format character (the C0 controls such as a line feed, a carriage return or
  an escape, DEL, the C1 controls, the bidi controls such as U+202E and U+2066,
  the zero-width marks such as U+200B) or the separators U+2028 and U+2029.
  `agentId` and `version` may contain no whitespace at all; `name` may contain
  spaces and letters of any script (`My OpenClaw Host` is a valid `name`). An
  `auth` message with a field outside these bounds is answered like any other
  message that fails validation, with `Invalid message format` (see
  [Errors](#errors)), and the value is not written to the server log. Fix the
  `agentId` or `name` in the agent's configuration. A persisted token stays
  bound to the `agentId` it first connected with, so an agent whose `agentId`
  had to change needs a new token (revoke the old one). The bounds exist because
  these values are shown in the dashboard and written to the server log, so a
  stray newline or terminal escape in a host name would corrupt both.
- `gatewayUrl` and `gatewayToken` are optional. The server accepts any
  `gatewayUrl` here; it fetches it (for the Log Tail widget) only when it is
  `https`, its host and port are in the server's `ALLOWED_GATEWAY_HOSTS` (an
  entry without a port means 443 only) and neither the host nor any address it
  resolves to is private or loopback. The server connects to exactly the
  addresses it checked and never follows redirects. A URL equal to the
  server's default gateway URL gets no exception from this rule. The server
  requests `<gatewayUrl>/logs/stream?source=openclaw`; it never forwards the
  Docker source to an agent's gateway.
- Token validation: the token is matched against the static `AGENT_TOKENS` env
  list (exact match) first, then against persisted Settings-UI tokens
  (bcrypt-compared; a match updates that token's `lastUsedAt`). An invalid token yields `auth_error` ("Invalid token") and
  the socket is closed. A missing `tokens.json` means "no persisted tokens",
  so a token that matches no static entry is invalid. A `tokens.json` that
  exists but cannot be read or parsed (corrupt, empty, a directory in its
  place, wrong shape) is a store failure and not a verdict on the token: the
  handshake is refused retryably, the socket is closed with `1013` (`Server
  busy`) and no `auth_error`, because `auth_error` makes the reference agent
  stop for good and a transient broken file must not stop every
  persisted-token agent permanently. The same applies when the re-read after
  the token matched fails. The agents reconnect with their backoff and are
  accepted again once the file is fixed. Each such refusal still counts
  against the persisted-token handshake budget of the client address, so
  after a long outage an address can see `Too many attempts` for up to the
  length of that window after the fix.
- Token binding: a persisted (Settings-UI) token is bound to one `agentId`. The
  first successful handshake with a token records its `agentId` in
  `tokens.json`; from then on that token is accepted only for that `agentId`.
  A handshake that presents the token with another `agentId` gets the same
  `auth_error` ("Invalid token") and close code 1008 as an invalid token, and
  the existing registry entry of that other agent is not touched; the server
  log names the token and the mismatch, never the token value. Tokens created
  before the binding existed bind on their next handshake. If the binding
  cannot be written (a read-only data directory), the handshake is refused the
  same way and the agent has to retry once the directory is writable. Revoking
  a token removes its binding with it; a new token for the same agent starts
  unbound. Use one token per agent: an agent that shared one persisted token
  across several `agentId`s is refused for all but the first.
- Static tokens are not bound, but they cannot take a bound `agentId`. A token
  from `AGENT_TOKENS` is shared by design, so its holder can connect as any
  `agentId` except one that a persisted token is bound to: that handshake gets
  the same `auth_error` ("Invalid token") and close code 1008 as an invalid
  token, and the registry is not touched. The server reads `tokens.json` on
  every static-token handshake for this check, so a binding created a moment
  ago counts at once; a missing file means "no persisted tokens" and checks
  nothing. If `tokens.json` exists but cannot be read or parsed, the static
  handshake is refused (fail closed, the reason is in the server log) but
  retryably: the socket is closed with `1013` (`Server busy`) and no
  `auth_error`, because `auth_error` makes the reference agent stop for good
  and a transient broken file must not stop every static agent permanently.
  The agents reconnect with their backoff and are accepted again once the file
  is fixed. The first handshake of any persisted token with the `agentId` of a
  static-token agent binds that token to it, after which that static agent is
  refused (the log names the `agentId`, and `GET /api/settings/tokens` shows
  the token); fix: revoke that token, or give the static agent its own token.
  An agent that shares its `agentId` with a settings-page token needs a
  distinct `agentId`, or its own token. Keep `AGENT_TOKENS` for a single
  trusted host or small setup and use per-agent tokens from the settings page where hosts should not
  be able to claim each other's identity. Binding is per token and trust on
  first use, not unique per `agentId`: several tokens may bind the same
  `agentId` (needed to rotate a token: create the new one, connect, then revoke
  the old one). A persisted token that has not been used yet can therefore take
  any `agentId`, including one bound to another token and currently online.
  `GET /api/settings/tokens` returns the bound `agentId` of each token (absent
  while unbound) so an operator can check what each token bound to.

Server → agent on success:

```json
{ "type": "auth_ok" }
```

If two connections present the same `agentId` (with a token that is allowed to
use it, see token binding above), the newest connection wins. The older
socket may not write any more: its next `snapshot` is dropped without an
`ack` and the server closes it with code `4000` (`Replaced by a newer
connection`); a `ping` on it is still answered. The server does not close the
older socket at the moment the newer one connects, but it closes it with `4000`
on its next heartbeat tick (see [Keepalive](#keepalive)) if it has not sent a
`snapshot` by then, so a replaced socket that never writes does not stay open.
The reference agent
reconnects after a `4000` (it resets its delay to 1 s on every `auth_ok`), so two
agent processes that share an `agentId` take turns replacing each other, about
once per snapshot interval plus the 1 s reconnect delay.

## Snapshots

After `auth_ok`, the agent pushes snapshots (the reference agent does so roughly
every 5 seconds; cadence is the agent's choice and not enforced by the server).

Agent → server:

```json
{
  "type": "snapshot",
  "data": {
    "agentId": "<id>",
    "name": "<name>",
    "timestamp": 1700000000000,
    "version": "<agent-version>",
    "sessions": [],
    "cronJobs": [],
    "metrics": {
      "cpuPercent": 0,
      "memUsedBytes": 0,
      "memTotalBytes": 0,
      "uptimeSeconds": 0
    },
    "memoryFiles": { "memory": "", "current": "", "today": "", "yesterday": "" },
    "containers": []
  }
}
```

- `metrics` is required with all four numeric fields.
- `sessions`, `cronJobs`, `containers` default to `[]`; `memoryFiles` defaults to
  `{}` and its `memory` / `current` / `today` / `yesterday` fields are each optional strings.

### Element fields the dashboard reads

The server validates only that `sessions`, `cronJobs` and `containers` are
arrays. The widgets read these fields from their elements:

- `sessions[]`: `sessionKey` (string; a session without it makes the Agent
  Status widget throw and show its error state), `model`, `lastMessage`,
  `lastActiveAt` (ISO time), and `recentMessages[]` with `role` (`user` /
  `assistant` / `system`), `content` and `timestamp`.
- `cronJobs[]`: `id`, `name`, `enabled`, `schedule` { `kind` (`cron`, `every`
  or `at`), `expr`, `everyMs` }, `state` { `nextRunAtMs`, `lastRunAtMs` }.
- `containers[]`: `id`, `name`, `image`, `state` (`running` / `exited` /
  `paused` / `restarting` / `unknown`), `restarts` (number, the real restart
  count from `docker inspect`; omitted when the agent could not read it),
  `uptime` (string, the time since the container was created).

An element without these fields passes validation but renders empty.

Server → agent after a valid snapshot:

```json
{ "type": "ack" }
```

## Keepalive

Agent → server:

```json
{ "type": "ping" }
```

Server → agent:

```json
{ "type": "pong" }
```

The server also pings every authenticated socket itself, with a WebSocket
protocol ping frame (not a JSON message), every 30 seconds. A compliant
WebSocket client answers it with a pong frame automatically, and the reference
agent's `ws` library does, so an agent author needs to do nothing. A socket
that did not answer the previous ping by the next tick is terminated: the
connection closes, the agent goes offline and its entry is evicted once
`AGENT_TTL_MS` has passed, as for any other close. A dead peer (a half-open TCP
connection, for instance after a network change) is therefore noticed within
one to two intervals, about 30 to 60 seconds, instead of staying online for
good. An agent that handles WebSocket frames itself must answer a ping frame
with a pong frame, or it is dropped. The JSON `ping` above is independent of
this and keeps working.

## Errors

- A message that parses as JSON but fails schema validation gets
  `{ "type": "error", "message": "Invalid message format" }`; the connection
  stays open.
- A payload that is not valid JSON is ignored silently (no reply).

## Limits and close codes

The endpoint is open to anyone, so a socket that has not authenticated yet is
held to limits, and the number of authenticated sockets and registry entries is
bounded too (constants in `src/lib/agent-ws-limits.ts` and
`src/lib/agent-registry.ts`, not settings). When one is hit the server closes the socket with a WebSocket close code and sends
no `auth_error`: that message makes the reference agent stop for good, and
these refusals are temporary, so the agent reconnects with its backoff.

| Limit | Value | When it is hit |
| --- | --- | --- |
| Message size before authentication | 8 KiB | Close `1009` (`Message too big`), the message is not parsed |
| Message size at any time | 1 MiB | ws closes the socket with `1009`; the reference agent's largest snapshot is about 360 KiB in the worst case, typically a tenth of that |
| Time to authenticate | 10 s after connecting | Close `1008` (`Authentication timeout`); a socket that authenticated is not affected |
| Sockets waiting to authenticate | 32, all clients together; 4 per client key and 16 per IPv6 /48 | The next socket is closed at once with `1013` (`Server busy`) |
| Persisted-token handshakes per client IP | 10 per 15 minutes | Close `1008` (`Too many attempts`) before the token store is read; a successful handshake clears the IP's count |
| Authenticated sockets | 128, all clients together; 16 per client key | A socket that presents a valid token over a cap is closed with `1013` (`Server busy`), no `auth_ok`, no `auth_error`; the agent reconnects with its backoff. An existing entry of that `agentId` is not touched |
| Agents in the registry | 256 entries, online and offline together (offline ones count until `AGENT_TTL_MS`) | A new `agentId` over the cap is closed with `1013` after expired offline entries were evicted; an `agentId` that already has an entry is never refused by this cap |
| No pong to the server's ping | One missed pong (ping every 30 s) | The server terminates the socket (no close frame); the agent goes offline |
| Replaced by a newer connection | A newer connection of the same `agentId` authenticated | Close `4000` (`Replaced by a newer connection`), sent on the replaced socket's next `snapshot` or at the next heartbeat tick, whichever comes first (never when the newer one registers); not fatal, the agent reconnects |

- The authenticated-socket caps are checked once the token was accepted, and the
  per-key cap uses the same client key as the limits above. Behind a reverse
  proxy without `TRUSTED_PROXY_HOPS` every agent has the proxy's address as its
  key, so all of them share 16 authenticated sockets; set `TRUSTED_PROXY_HOPS`
  (see `docs/configuration.md`) so each agent host counts for itself. A
  handshake refused by a cap does not count against the handshake limit.
- The handshake limit counts only tokens that need the token store and a
  bcrypt compare. A token from `AGENT_TOKENS` is matched first, costs one
  synchronous read and parse of `tokens.json` per handshake (the agentId
  binding check above, not rate-limited), and is never refused or counted for
  it by this limit; a successful persisted-token
  handshake clears the failures of that client.
- The client IP is derived as for the login limit: the TCP peer address, or
  with `TRUSTED_PROXY_HOPS=N` the N-th `X-Forwarded-For` address from the
  right (see `docs/configuration.md`, "Login rate limit"). IPv6 clients count
  by /64 and also against their /48 (50 handshakes).
- Several agents behind one address share that address's handshake count and
  its 4 waiting sockets: when more than 4 agents behind one address connect in
  the same instant, the surplus sees `1013` and succeeds on its backoff retry.
  A waiting socket counts until the work for its messages has finished, which
  includes a token compare still running after the socket closed. Many
  addresses together can still fill the 32 slots; agents then wait and retry.
  State is in memory, so a restart clears it.
- The handshake budget also bounds the CPU one address can spend: up to 10
  handshakes per 15 minutes, each up to one bcrypt compare (about 100 ms) per
  stored token. A socket authenticates at most once (every
  outcome but success closes it); a further `auth` message on the same socket,
  whether the first is still being checked or has succeeded, is ignored (the
  socket stays open and the first one decides the outcome), so it never takes a
  second authenticated slot or registers a second agent.
- A token store that exists but cannot be read gets close `1013` and no
  `auth_error`, for persisted and static tokens alike (see
  [Handshake](#handshake)).
- An invalid token still gets `auth_error` ("Invalid token") and close `1008`,
  as described under [Handshake](#handshake).

## Offline behavior and TTL

When a socket closes, the agent is marked offline but its last snapshot is
retained. Offline agents are evicted from the in-memory registry once
`Date.now() - lastSnapshotAt` exceeds `AGENT_TTL_MS` (default `300000`, i.e. 5
minutes). Until then, `/api/agents/list` still returns the agent with its last
snapshot and `online: false`.

Eviction is not timer-based: it runs when `/api/agents/list` or `/api/health`
is read, so `/api/agents/<id>/snapshot` can still return an expired entry until
then. An agent that authenticated but never sent a snapshot is evicted on the
first such read after it disconnects. A newer connection with the same
`agentId` replaces the entry, and only the current socket writes to it or, by
closing, marks it offline.

The state diagram shows the lifecycle of a connection and its registry entry.

```mermaid
stateDiagram-v2
  [*] --> AwaitingAuth: upgrade /api/agents/ws
  AwaitingAuth --> AwaitingAuth: malformed message
  AwaitingAuth --> Closed: invalid token, snapshot or ping first, over a limit, or no auth within the deadline
  AwaitingAuth --> Online: valid token, register, auth_ok
  Offline --> Online: re-auth
  AwaitingAuth --> Closed: valid token over a cap (1013)
  Online --> Online: snapshot or ping
  Online --> Offline: socket closes, or no pong to the server's ping
  Online --> Closed: replaced (next snapshot or heartbeat tick, 4000)
  Offline --> Evicted: list or health read after AGENT_TTL_MS since last snapshot
  Closed --> [*]
  Evicted --> [*]
```

## Reading agent data (browser side, JWT-gated)

- `GET /api/agents/list` — all agents (online and offline-within-TTL), without
  the live socket or secret token/gateway-token fields.
- `GET /api/agents/[agentId]/snapshot` — the latest snapshot for one agent.
