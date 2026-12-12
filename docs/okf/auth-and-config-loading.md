---
type: module
title: Auth and config loading across the two module graphs
description: Admin password precedence, the login rate limit and its client key (TRUSTED_PROXY_HOPS), the password.json and tokens.json data files, JWT cookie flags and lifetime, the production startup check, and how the custom server loads .env files before its modules read the environment, while the compiled route graph reads its own variables later.
tags: [auth, config, env, jwt, startup, rate-limit]
timestamp: 2026-12-09T11:50:24Z
sources:
  - server.ts
  - tsconfig.server.json
  - package.json
  - Dockerfile
  - docker-compose.yml
  - docker-compose.traefik.yml
  - src/lib/auth.ts
  - src/middleware.ts
  - src/lib/client-ip.ts
  - src/lib/login-rate-limit.ts
  - src/lib/secure-compare.ts
  - src/lib/data-store.ts
  - src/lib/env-bootstrap.ts
  - src/lib/node-env-default.ts
  - src/lib/agent-ws-handler.ts
  - src/lib/agent-registry.ts
  - src/lib/gateway.ts
  - src/app/api/auth/route.ts
  - src/app/api/auth/change-password/route.ts
  - src/app/api/settings/tokens/route.ts
  - src/app/api/health/route.ts
  - src/app/api/proxy/memory/route.ts
  - src/app/api/proxy/alert-history/route.ts
  - src/app/api/proxy/github/route.ts
  - src/app/dashboard/page.tsx
---

# Auth and config loading across the two module graphs

The variable reference for operators lives in
[configuration.md](../configuration.md) and the process layout in
[ARCHITECTURE.md](../ARCHITECTURE.md). This doc records when each value is
read, which file wins when several are set, and the parts of dashboard
authentication that sit in more than one file.

## Responsibility

- `src/lib/auth.ts` signs and verifies the admin JWT; `src/lib/data-store.ts`
  owns the JSON files under `CLAWD_MONITOR_DATA_DIR`; `server.ts` validates
  startup config. None of them authenticates agents: agent tokens are
  checked in the WebSocket handshake, see
  [agent registry lifecycle](agent-registry-lifecycle.md).

## Two module graphs and env loading

`npm run dev` runs `tsx server.ts`; the production build compiles
`server.ts` with `tsc` and starts `node dist/server.js`
(`package.json:7-9#"node dist/server.js"`). `tsconfig.server.json` compiles
`server.ts` together with the registry and the WebSocket handler
(`tsconfig.server.json:13#"src/lib/agent-ws-handler.ts"`); everything under
`src/app/` is compiled by Next.js into a separate module graph.

The server graph reads its environment at module load, before Next.js
exists. `server.ts` imports `./src/lib/env-bootstrap.js` first
(`server.ts:3#"env-bootstrap"`), which calls `loadEnvConfig()` from
`@next/env` (`src/lib/env-bootstrap.ts:11#"loadEnvConfig(dir, dev)"`) and so puts
`.env`, `.env.local` and the mode-specific variants into `process.env`
before any module below it is evaluated. Just before that, under `npm start` (npm sets `npm_lifecycle_event=start`) and with `NODE_ENV` unset or empty, it sets `NODE_ENV=production` (`src/lib/node-env-default.ts:14#"defaultNodeEnvForStart"`, called from `src/lib/env-bootstrap.ts:17#"defaultNodeEnvForStart()"`), so the start script runs the production startup check; a `NODE_ENV` the caller set wins. `@next/env` never replaces a
variable that is already in the process environment, so values from the
shell or from Docker Compose win over the files. The files are expanded
with `dotenv-expand`, which also rewrites a `$` in a value that came from the
process environment when the same key appears in a file (the key is
expanded, not overridden). After that import:

- `server.ts` reads `NODE_ENV`, `PORT` and `HOSTNAME`
  (`server.ts:13-15#"process.env.HOSTNAME"`) and runs the startup check on
  `JWT_SECRET`, `ADMIN_PASSWORD`, `ADMIN_PASSWORD_HASH` and, in development
  only, `AGENT_TOKENS` (`server.ts:20-39#"AGENT_TOKENS not set"`) before it
  calls
  `next({ dev, hostname, port, httpServer: nextServer })` (`server.ts:47#"next({ dev, hostname, port"`).
- Its static import of the WebSocket handler (`server.ts:7#"handleAgentConnection"`)
  evaluates three more module-level reads: `AGENT_TOKENS`
  (`src/lib/agent-ws-handler.ts:11-14#".filter(Boolean)"`), `AGENT_TTL_MS`
  (`src/lib/agent-registry.ts:37#"AGENT_TTL_MS"`) and
  `CLAWD_MONITOR_DATA_DIR` (`src/lib/data-store.ts:5#"CLAWD_MONITOR_DATA_DIR"`).

Because the bootstrap import is first, a variable set only in a `.env` or
`.env.local` file reaches both graphs: the startup check, the handshake's
`STATIC_TOKENS`, the registry's `AGENT_TTL_MS`, and the data directory the
handshake and the token routes share. Next.js later calls the same loader
for its own graph; it finds the files already loaded.

The route-graph-only variables (`DEFAULT_GATEWAY_TOKEN` in
`src/lib/gateway.ts:40#"DEFAULT_GATEWAY_TOKEN"`, `ALLOWED_GATEWAY_HOSTS` in
`src/lib/gateway.ts:78#"process.env.ALLOWED_GATEWAY_HOSTS"`, `CLAWD_DIR` in
`src/app/api/proxy/memory/route.ts:9#"CLAWD_DIR"` and
`src/app/api/proxy/alert-history/route.ts:8#"CLAWD_DIR"`, `GITHUB_TOKEN` in
`src/app/api/proxy/github/route.ts:84#"process.env.GITHUB_TOKEN"`) are read
by the routes at request time. The default gateway URL
(`src/lib/gateway.ts:25#"resolveDefaultGatewayUrl"`) is resolved once when
`gateway.ts` loads in the running server (the stream/logs route uses the same
exported value), never frozen at build time:
`DEFAULT_GATEWAY_URL` first, then the deprecated
`NEXT_PUBLIC_DEFAULT_GATEWAY_URL`, then `http://localhost:9500`, an empty value
counting as unset. The deprecated name is looked up through a variable key
because Next.js inlines a literal `process.env.NEXT_PUBLIC_*` with its
build-time value when the variable is set while `next build` runs.

Under Docker the environment is already complete at process start: the runtime stage copies only `.next`,
`public`, `node_modules`, `package.json` and `dist`
(`Dockerfile:55-60#"COPY --from=builder --chown=nextjs:nodejs /app/dist ./dist"`),
and both compose files pass the environment through `environment:` and
`env_file:` so it is in `process.env` when the process starts
(`docker-compose.yml:16-31#"path: .env.runtime"`,
`docker-compose.traefik.yml:6-27#"path: .env.runtime"`). Both set
`CLAWD_MONITOR_DATA_DIR=/data` explicitly
(`docker-compose.yml:18#"CLAWD_MONITOR_DATA_DIR=/data"`).

## Data files

The image ships `/data` owned by the app user, created before `USER`
(`Dockerfile:52#"RUN mkdir -p /data && chown nextjs:nodejs /data"`), so a named
volume that is still empty when it is mounted there takes over that owner and is
writable by UID 1001; a volume that already holds files keeps its owner, and a
bind mount is never adjusted. `data-store.ts` creates the data directory on first use
(`src/lib/data-store.ts:7-11#"return DATA_DIR"`). A write goes to a temp file
in the same directory (mode `0o600`), is fsynced and renamed over the target
(`src/lib/data-store.ts:81#"openSync(tmp, 'wx', 0o600)"`), so a kill in the
middle of a write leaves the old complete file (plus at worst a stray
`.<name>.<random>.tmp`, named with random bytes because node is pid 1 on every
container start and a pid and counter name would collide with a crash
leftover; a name that already exists is skipped, never written to or deleted),
never a truncated one; the file is always `0o600`
afterwards, also when the replaced one had looser permissions, and the data
directory (not only the file) must be writable. The caller's default is
returned only when the file is missing
(`src/lib/data-store.ts:44#"return defaultValue"`). A file that exists but is
empty, not valid JSON, of the wrong shape (`tokens.json` not an array of objects with string `id`,
`name`, `tokenHash` and `createdAt`; `password.json` not an object, a `hash`
that is empty or not a string, or an `epoch` that is not a non-negative
integer) or unreadable (EACCES, EISDIR) throws a
`DataFileError` and is left untouched
(`src/lib/data-store.ts:45#"throw new DataFileError"`). Every caller that
rewrites a file reads it first, so nothing is written over a damaged store:
the settings token routes and the password routes answer 500 and log the
error (`Token store unavailable`, `Password store unavailable`), and the login
route does not fall back to the env password while `password.json` is
unusable. The agent handshake refuses a throwing read retryably (close 1013, no
`auth_error`) and logs the reason, for a persisted token and for a static
`AGENT_TOKENS` token alike; only a missing file is a plain invalid token
(see agent-registry-lifecycle). The operator repairs or
removes the file; removing `password.json` restores the env password and
resets the session epoch to 0, so not-yet-expired tokens of an epoch up to the
old value can become valid again (see Session JWT and cookie), removing
`tokens.json` drops every UI-created token.

- `password.json` holds `{hash, epoch}`: the bcrypt hash once the password was
  changed in the UI, and the session epoch (absent means 0) that a logout or a
  password change raises
  (`src/lib/data-store.ts:154#"'password.json'"`). With an env password and no
  UI change it can hold only `{epoch}`: the login checks the persisted `hash`
  first, so the env password stays in effect.
- `tokens.json` holds the agent tokens created in the settings UI, each as
  a bcrypt hash with cost 10
  (`src/app/api/settings/tokens/route.ts:46#"bcrypt.hash(rawToken, 10)"`);
  the raw token is returned once, in the `POST` response. A successful
  handshake with such a token stamps its `lastUsedAt`
  (`src/lib/agent-ws-handler.ts:176#"current.lastUsedAt"`), which the `GET`
  list returns and the settings page shows, and binds the token to the
  handshake's `agentId` when it has none yet
  (`src/lib/agent-ws-handler.ts:177#"current.agentId = msg.agentId"`).

## Admin password precedence

`POST /api/auth` checks, in order: the `password.json` hash, then
`ADMIN_PASSWORD_HASH` (bcrypt), then `ADMIN_PASSWORD` (compared with
`safeEqual`, a constant-time comparison of SHA-256 digests,
`src/lib/secure-compare.ts:9-11#"timingSafeEqual(da, db)"`), then, with nothing
configured, a 500 in production or the dev default `admin`
(`src/app/api/auth/route.ts:58-74#"safeEqual(candidate, 'admin')"`).
Once a password was changed in the UI, the environment passwords are no
longer consulted. The source is chosen before the limiter below counts the
attempt (`acquire`), so a 500 for a broken store or a missing password does not use up an
attempt.

`POST /api/auth/change-password` requires a valid session, a new password
that is a string of at least 8 characters and at most 72 UTF-8 bytes
(`src/app/api/auth/change-password/route.ts:28-29#"at least 8 characters"`,
`src/app/api/auth/change-password/route.ts:34#"MAX_PASSWORD_BYTES"`; bcrypt
hashes only the first 72 bytes, so a longer password is refused with 400
instead of being stored truncated, and non-ASCII characters count 2 to 4
bytes) and a matching confirmation. The limit applies to the change route
only: `ADMIN_PASSWORD` is compared in full, and an `ADMIN_PASSWORD_HASH` made
from a longer password checks only its first 72 bytes at login.
It verifies the current password with the same chain, except that it has no
production branch: with nothing configured it compares against `admin`
(`src/app/api/auth/change-password/route.ts:69-70#"safeEqual(candidate, 'admin')"`),
and the plain and dev-default comparisons also go through `safeEqual`. In
production the startup check exits when neither `ADMIN_PASSWORD` nor
`ADMIN_PASSWORD_HASH` is set (`server.ts:23-25#"process.exit(1)"`), so this
fallback is reached only in development. The check sits behind its own limiter
instance, described below. It stores a bcrypt hash with cost 12 and raises the
session epoch by one in the same write, so every session ends, the one that
made the change included. After the hash (which takes a while) it reads
`password.json` again and writes `{...fresh, hash, epoch: fresh.epoch + 1}`
(`src/app/api/auth/change-password/route.ts:94#"epoch: (fresh.epoch ?? 0) + 1"`);
a file that turned unusable meanwhile answers 500 `Password store unavailable`
and is not written. A failed change (400, 401, 429) leaves the epoch as it was.

## Login rate limit

The login route first asks the read-only `loginRateLimiter.check(key, parent)`,
which counts nothing: a client that is already locked out gets 429 before its
body is read (`src/app/api/auth/route.ts:25#"loginRateLimiter.check"`).
Everyone else has the body read with a cap of 8 KiB (413 over it, 400 for a body
that is not JSON or a password that is missing or not a string), and after those
checks and the choice of password source the route asks
`loginRateLimiter.acquire(key, parent)`; when it refuses, the route answers 429
with `Retry-After` and never calls the password check
(`src/app/api/auth/route.ts:78#"loginRateLimiter.acquire"`; the 429 itself is
built in `src/app/api/auth/route.ts:14-19#"status: 429"`). A client the table
cannot track during a flood is decided only by `acquire`, so its body is read
first. A correct password resets
the client's keys and records them as known good (next paragraphs)
(`src/app/api/auth/route.ts:84#"loginRateLimiter.reset"`,
`src/app/api/auth/route.ts:86#"loginRateLimiter.recordSuccess"`).
The change-password route does the same admission with a second limiter instance,
`passwordChangeRateLimiter`, so the two key spaces do not share counts
(`src/app/api/auth/change-password/route.ts:74#"passwordChangeRateLimiter.acquire"`);
it never calls `recordSuccess`, so its known-good set stays empty.

The limiter (`src/lib/login-rate-limit.ts`) allows 5 attempts per key in a fixed
15-minute window, counted when admitted (before the password is checked). An
IPv6 client also carries its /48 as a parent key with a budget of 50; a request
is refused if either budget is used up and is then charged to neither. It holds
at most 10,000 keys: at the cap it drops expired entries, then the entries with
the fewest attempts that are not locked out (a locked-out key, and the keys of
the current request, are never evicted). If no room can be made, the request is
not tracked and is not let in for free either: it gets a token from
`takeUntrackedToken`, which for an unknown client is the shared overflow bucket
of one attempt per second, otherwise 429 with `Retry-After: 1`
(`src/lib/login-rate-limit.ts:2-12#"OVERFLOW_BURST"`,
`src/lib/login-rate-limit.ts:114-144#"takeUntrackedToken(key, parent, t)"`,
`src/lib/login-rate-limit.ts:256-268#"takeOverflowToken(t: number)"`).

A flood that locks every entry would leave the real admin competing for that one
token, so the limiter keeps a separate known-good set, not part of the table and
so not fillable or evictable by failed attempts. `recordSuccess(key, parent)`
is its only writer and runs only after the password was verified: it records the
key and, for IPv6, the /48 parent. The set holds at most 64 keys (least recently
successful dropped first) and forgets a key 14 days after its last success
(`src/lib/login-rate-limit.ts:13-20#"KNOWN_GOOD_GLOBAL_REFILL_MS"`,
`src/lib/login-rate-limit.ts:183-193#"recordSuccess(key: string"`,
`src/lib/login-rate-limit.ts:203-214#"knownKeyFor"`). It matters only for a
request that cannot be tracked: if its key (first) or its parent is known good,
it uses a reserved bucket instead of the shared one, with one attempt per 10 s
per known key (the key that matched, so the most specific) and one per 2 s across all
known keys; a refusal charges neither
(`src/lib/login-rate-limit.ts:225-234#"takeReservedToken(knownKey: string"`).
A known key that is tracked normally behaves like any other: its own lockout
still applies, and a known parent never lifts a locked /64. The constants are
exported and injected through the constructor, not settings. Not helped: a first
login from a new key during a flood. The reserved bucket is shared by everyone
who maps to a known key: everyone behind one public IPv4 address, and for IPv6
the known /64 or any /64 of a known /48. Such a sharer, or someone on 5 or more
known keys, can use up its attempts and keep the admin out until the flood ends,
as before. Behind a proxy with `TRUSTED_PROXY_HOPS=0`, and for the fallback key
`unknown`, all clients share one key, so recording it lets everyone behind it use
the (capped) reserved bucket. Total guessing under saturation is therefore about
3,600 per hour for unknown clients plus up to 1,800 per hour through the reserved
bucket. The set is memory only and a restart clears it, as it clears the table.

The key comes from `getClientKeys()` in `src/lib/client-ip.ts`. A route handler
cannot see the TCP peer (Next 15 gives `NextRequest` no `ip`, and its own
`x-forwarded-for` fill-in applies only when the client sent none), so the
custom server wraps its request listener in `withPeerAddress`, which writes the
socket's remote address into `x-clawd-peer-addr` for every request before
Next.js sees it, replacing a client-sent value
(`server.ts:54-55#"withPeerAddress"`). `TRUSTED_PROXY_HOPS` is read at request
time in the route graph: `0`, unset or empty uses that peer address and ignores
`X-Forwarded-For`; `N >= 1` uses the N-th entry from the right of
`X-Forwarded-For` (the list needs at least N entries; only the last N count),
falling back to the peer when there are fewer entries or the entry is not an
IP; an invalid value behaves like `0` and is logged once
(`src/lib/client-ip.ts:125-132#"getTrustedProxyHops"`,
`src/lib/client-ip.ts:147-157#"getClientKeys"`). Without a peer header all clients
share the key `unknown`. `docker-compose.traefik.yml` sets `TRUSTED_PROXY_HOPS=1`
(`docker-compose.traefik.yml:9-13#"TRUSTED_PROXY_HOPS=1"`); the plain compose
file does not. The variable is also fixed by the compose `environment:` there,
which wins over `.env` and `.env.runtime`.

## Session JWT and cookie

- The token is a JWT with `sub: 'admin'` and an integer `epoch` claim, the
  session epoch read from `password.json` before the password check
  (`src/app/api/auth/route.ts:90#"generateToken({ sub: 'admin' }, persisted.epoch ?? 0)"`),
  signed with `JWT_SECRET` and valid for 24 hours
  (`src/lib/auth.ts:63#"expiresIn: JWT_EXPIRES"`). Login writes nothing.
- A token is accepted only while its `epoch` claim equals the epoch stored in
  `password.json` (no file or no `epoch` key means 0). `verifyToken` reads the
  file on every call (no cache, so an edit or a restore applies at once). A
  token without the claim, or with one that is not a non-negative safe
  integer, is refused
  (`src/lib/auth.ts:69#"export function decodeSessionToken"`), and so is every
  token while the file is unusable: a `DataFileError` makes the check fail
  closed, never throw
  (`src/lib/auth.ts:84#"export function verifyToken"`). Tokens issued
  before the epoch existed carry no claim, so they were refused once at
  deploy. Agent WebSocket tokens (`tokens.json`) are not session tokens and
  are not affected. An already open SSE stream is not cut when its session ends.
- The secret is read on first use and cached for the life of the process
  (`src/lib/auth.ts:28#"if (_jwtSecret) return _jwtSecret"`). One rule,
  `jwtSecretProblem()` (`src/lib/auth.ts:16#"export function jwtSecretProblem"`),
  shared with the startup check: absent, empty or whitespace-only is
  required; otherwise the raw length must be at least 32 characters, and the
  message never contains the secret. A secret failing the rule makes signing
  throw in production with that message and verification return no session
  (`src/lib/auth.ts:33#"throw new Error"`) and the startup check exit 1;
  in development a too-short secret is used
  with a warning, and a missing one falls back to a hard-coded dev secret
  (`src/lib/auth.ts:40-42#"return _jwtSecret"`).
- Login sets the cookie `token`: `httpOnly`, `secure` only when
  `NODE_ENV=production`, `sameSite: 'lax'`, `maxAge` 24 hours, `path: '/'`
  (`src/app/api/auth/route.ts:98#"path: '/'"`). `DELETE /api/auth`
  overwrites it with `maxAge: 0` on every call
  (`src/app/api/auth/route.ts:109#"maxAge: 0"`) and, when the request carries
  a token whose signature, expiry and `epoch` claim are valid and whose epoch is
  still the stored one (the `Authorization: Bearer` header first, else the
  cookie), raises the stored epoch by one, which ends every session in every
  browser (`src/app/api/auth/route.ts:124#"bumpSessionEpoch(session.epoch)"`).
  The comparison and the write are one synchronous step
  (`src/lib/data-store.ts:185#"export function bumpSessionEpoch"`); with no
  file it creates `{epoch: 1}` and keeps the env password in effect. A request
  with no token, an invalid token or a token of an ended epoch only clears the
  cookie, so a stranger cannot log the admin out everywhere. A valid token and
  a store that cannot be read or written answer 500 `Password store
  unavailable` (cookie still cleared, file untouched).
- `extractToken()` takes an `Authorization: Bearer` header first, then the
  cookie (`src/lib/auth.ts:95-104#"if (cookie) return cookie.value"`).

`src/middleware.ts` only sets the per-request Content-Security-Policy and
nonce and does no authentication. Every API route handler gates on
`isAuthenticated()` itself, except `GET /api/health`, which answers only
`{"status":"ok"}` without a session and runs the registry eviction
(`src/app/api/health/route.ts:10#"registry.cleanup()"`),
and the `/api/auth` handlers: `GET` only reports whether the request is
authenticated (`src/app/api/auth/route.ts:10-11#"isAuthenticated(req)"`),
`POST` logs in
(`src/app/api/auth/route.ts:21#"export async function POST"`), and `DELETE`
clears the cookie and, for a valid session, ends every session
(`src/app/api/auth/route.ts:119#"export async function DELETE"`).
The dashboard page calls `GET /api/auth` from the browser and redirects to
`/login` when the response is not OK
(`src/app/dashboard/page.tsx:36-38#"router.replace('/login')"`) or reports
no session (`src/app/dashboard/page.tsx:42-44#"router.replace('/login')"`).

## Key files

- `server.ts`, startup check, Next.js bootstrap, WebSocket upgrade.
- `src/lib/auth.ts`, JWT sign, verify (signature, expiry, session epoch), extract.
- `src/lib/data-store.ts`, `password.json` and `tokens.json`.
- `src/app/api/auth/route.ts`, login, session probe, logout.
- `src/lib/login-rate-limit.ts`, `src/lib/client-ip.ts`, `src/lib/secure-compare.ts`,
  the login limiter, its client key and the constant-time compare.
- `src/app/api/auth/change-password/route.ts`, password change.
