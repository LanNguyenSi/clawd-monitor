# Configuration

Environment variables read by the server (`server.ts` and the Next.js API
routes). See `.env.example` for a copyable template.

```env
# Required (enforced only when NODE_ENV=production; development falls back to insecure defaults)
ADMIN_PASSWORD=             # plaintext, or use ADMIN_PASSWORD_HASH (bcrypt)
JWT_SECRET=                 # required in production and at least 32 characters; generate one with openssl rand -hex 32

# Optional
AGENT_TOKENS=token1,token2  # static tokens, shared and not bound to an agentId: a holder can connect as any agent except one whose agentId is bound to a persisted token, which is refused (per-agent tokens from the Settings UI are bound to one agentId on first use, see docs/AGENT-PROTOCOL.md)
AGENT_TTL_MS=300000         # offline-agent TTL in ms; must be a plain positive integer (digits only), anything else (empty, non-digits, units, zero, negative) falls back to the default (300000 = 5min)
DEFAULT_GATEWAY_URL=http://localhost:9500  # operator default gateway, read from the process environment when the server starts; the old name NEXT_PUBLIC_DEFAULT_GATEWAY_URL still works as a deprecated fallback, DEFAULT_GATEWAY_URL wins; an empty value counts as unset
DEFAULT_GATEWAY_TOKEN=      # default OpenClaw API token
ALLOWED_GATEWAY_HOSTS=      # SSRF allowlist for gateway URLs that are not the operator default: agent-reported gatewayUrl and the x-gateway-url header (comma-separated hostnames, each optionally host:port)
CLAWD_DIR=/root/.openclaw/workspace  # path as seen by the server process, not mounted by the shipped Docker compose files (see "CLAWD_DIR under Docker"); server-local OpenClaw workspace: Memory Viewer fallback (MEMORY.md / CURRENT.md / memory/*.md) and Alert History source (memory/smart-alert-state.json); code default when unset is /root/clawd
CLAWD_MONITOR_DATA_DIR=/data   # persistent storage for tokens + password hash
DOMAIN=monitor.yourdomain.com  # read by docker-compose.traefik.yml only, not by the server; the traefik stack refuses to start without it
DOCKER_GID=988              # read by docker-compose.traefik.yml only, not by the server: numeric group id of the host's docker socket for the docker log source (default 988), see "Docker socket access"
GITHUB_TOKEN=               # GitHub API token for the GitHub PRs widget (read-only; repo/PR and checks read scope)
GITHUB_REPOS=owner/repo,owner/other  # repositories the GitHub PRs widget lists; empty means the widget shows a hint
SERVICE_HEALTH_URLS=api=https://api.example.com/health,https://example.com  # Service Health widget targets, comma-separated `[name=]url`; empty means no checks
TRUSTED_PROXY_HOPS=0        # reverse proxies in front of the app whose X-Forwarded-For entry is trusted for the login rate limit (default 0 = header ignored; docker-compose.traefik.yml sets 1; see "Login rate limit")
PORT=3000                   # listen port (server.ts default); applies only outside Docker (npm run dev / npm start): both compose files pin PORT=3000, so to change the published port change the port mapping in docker-compose.yml (with traefik, nothing: Traefik reaches the container on 3000)
HOSTNAME=0.0.0.0            # listen address (server.ts default); applies only outside Docker (npm run dev / npm start): both compose files pin HOSTNAME=0.0.0.0
```

The inline comments in the block above are explanatory only: in a real `.env` file every comment goes on its own line, because for a key with no value docker compose reads the comment as the value (`KEY=   # comment` sets `# comment`).

When running outside Docker (`npm run dev`, `npm start`), the custom server
loads `.env` and `.env.local` (and the mode-specific variants Next.js knows)
into the process environment before it reads any configuration, so a value
set only in `.env.local` reaches the agent WebSocket handler, the token
routes and the production startup check. A variable that is already in the
process environment (the shell, or Docker Compose) keeps its value over
these files. One caveat: when a key is set in both the process environment
and a `.env` file, the process value is kept, but `@next/env` expands a `$`
in it (`dotenv-expand`), so `pa$word` becomes `pa`. Escape it as `\$` or set
the key in one place only. For `npm start` set `JWT_SECRET` and
`ADMIN_PASSWORD` or `ADMIN_PASSWORD_HASH`. `JWT_SECRET` must be at least 32
characters in production: the startup check and the first signing both refuse
an absent, empty, whitespace-only or shorter value, with a message that names
the variable and the minimum but never the value (the minimum counts the raw
value; only a whitespace-only value counts as absent). Generate one with
`openssl rand -hex 32`. Outside production a too-short secret only warns.
`npm start` runs in production
mode: when `NODE_ENV` is unset or empty, the server entry sets it to
`production` (it recognises the start script through npm's
`npm_lifecycle_event`, so this works on Windows shells too), the startup
check applies and the server refuses to start without those secrets. A
`NODE_ENV` you set yourself wins, so `NODE_ENV=development npm start` still
runs with the development fallbacks. For local development use `npm run dev`;
starting `node dist/server.js` directly (outside npm) does not set `NODE_ENV`
and skips the check unless you set it. All `.env*` files except the committed
templates (`.env.example`, `.env.runtime.example`) are git-ignored, including
the mode-specific variants (`.env.production`, `.env.production.local`,
`.env.development`, ...), so secrets kept there are not committed by accident.

Notes:

- `ADMIN_PASSWORD` is held as plaintext in the environment (the comparison at
  login is constant-time). Set `ADMIN_PASSWORD_HASH` instead
  (a bcrypt hash) if you prefer not to store the plaintext password in the
  environment; use the matching plaintext password to log in. Generate the
  hash in the repository after `npm install`:
  `node -e "require('bcryptjs').hash('yourpassword',10).then(console.log)"`.
  In files read by Docker Compose, write each `$` of the hash as `$$` (see
  [Docker Compose env files](#docker-compose-env-files)).
- After the first login, use `Settings` in the UI to change the admin
  password; that change is persisted in `CLAWD_MONITOR_DATA_DIR` and becomes
  the active login password (it takes precedence over the env var on
  subsequent logins).
- `ALLOWED_GATEWAY_HOSTS` entries cover gateway URLs other than the operator
  default: the `gatewayUrl` a connected agent reports and the `x-gateway-url`
  request header (the dashboard's browser code no longer sends it). Such URLs
  must be `https` and may not point at private or loopback IPs; leave it empty
  to forbid all of them and use only the default gateway. Rules for such a
  URL:
  - **Port.** An entry is a host name, optionally followed by `:port`
    (`gw.example.com:8443`; IPv6 as `[2606:4700::1111]:8443`). An entry without
    a port allows port 443 only. An entry with a port allows only that port, so
    a gateway on 443 and one on 8443 need two entries. A request to any other
    port of an allowlisted host is rejected, and an entry with a port that is
    not 1-65535 is ignored. Write an entry in the serialised form of the host
    that appears in the URL (case is ignored): punycode for international
    names and compressed lower-case IPv6 (`[2606:4700::1111]`, not
    `[2606:4700:0:0:0:0:0:1111]`); an entry in another spelling never matches.
  - **Resolved address.** The host name is resolved when the request connects.
    If any address it resolves to is not public, the request is rejected.
    Not public are loopback, private, link-local, carrier-grade NAT
    (`100.64.0.0/10`), unspecified, multicast, reserved, benchmarking
    (`198.18.0.0/15`), documentation (`192.0.2.0/24`, `198.51.100.0/24`,
    `203.0.113.0/24`) and 6to4 relay (`192.88.99.0/24`) IPv4 addresses; every
    IPv6 address outside the global unicast range `2000::/3` (so the
    IPv4-compatible range `::/96` is never public); and inside it all of
    `2001::/23` except the globally reachable blocks `2001:1::1` to
    `2001:1::3`, `2001:3::/32`, `2001:4:112::/48`, `2001:20::/28` and
    `2001:30::/28`, plus documentation (`2001:db8::/32`, `3fff::/20`). An IPv6
    address that carries an IPv4 address (IPv4-mapped, NAT64 `64:ff9b::/96`
    and 6to4 `2002::/16`) is judged by that IPv4 address. The
    connection goes to exactly the addresses that were checked, so a DNS answer
    that changes between the check and the connect has no effect. TLS still
    verifies the certificate against the host name. A redirect answer is never
    followed. An allowlisted name that points at a private address (an
    internal gateway reached by name, for example) no longer works.
  - **Time limits.** For an override, connecting (lookup, TCP and TLS) must
    finish within 10 seconds and the response headers must arrive within 300
    seconds of sending the request; otherwise the request fails. While the
    body is being read, the gateway must not stay silent for more than 300
    seconds, or the read fails. When nobody reads the body and its buffer is
    full, the limit pauses, so a route that does not read a non-OK answer
    cancels its body, which releases the connection at once.
  - **Agent-reported URLs.** The same rule applies to the `gatewayUrl` a
    connected agent reports: the Log Tail widget fetches it only when it is
    `https`, its host and port are in the list and it resolves to public
    addresses, otherwise it shows that log streaming is not available. That
    includes a URL equal to the default gateway URL: the default's exemption
    does not apply to agent-reported URLs.
  The operator default (`DEFAULT_GATEWAY_URL`) is trusted as
  configured, including `http` and a loopback address. In Docker, `localhost`
  is the container itself: for a gateway running on the host set
  `DEFAULT_GATEWAY_URL=http://host.docker.internal:9500` (both compose files
  map that name to the host through `extra_hosts`); `http://localhost:9500`
  is for `npm start` on the host.
- With an agent selected, the Log Tail widget's Docker source is not
  available: `/api/agents/<id>/logs?source=docker` answers two "not
  available" lines and never starts `docker` on the clawd-monitor host. Clear
  the agent selection to tail containers on the clawd-monitor host. The log
  routes accept only the sources `openclaw`, `docker` and `system` (otherwise
  400).
- `GITHUB_TOKEN` and `GITHUB_REPOS` are read from the server environment only;
  the GitHub PRs route ignores a `token` or `repos` query parameter.
- A static `AGENT_TOKENS` entry may claim any `agentId` that no Settings token
  is bound to, so the agent connections are bounded server-side: at most 128
  authenticated agent sockets in total, 16 per client address, and 256 agent
  entries in the registry (offline ones count until `AGENT_TTL_MS`); a
  connection over a cap is closed with `1013` and the agent retries. The server
  pings every agent socket every 30 seconds and drops one that did not answer
  the previous ping. The values are constants, not settings; see
  `docs/AGENT-PROTOCOL.md`, "Limits and close codes". Behind a reverse proxy
  set `TRUSTED_PROXY_HOPS`, or all agents share the 16 sockets of the proxy's
  address.
- Agent tokens can also be issued and revoked from the Settings UI instead of
  the static `AGENT_TOKENS` list.

## Admin password resolution

Login (`POST /api/auth`) checks one source, in this order, and uses the first
one that is set:

1. The bcrypt hash in `password.json` under `CLAWD_MONITOR_DATA_DIR`, written
   when the password is changed in Settings (bcrypt cost 12).
2. `ADMIN_PASSWORD_HASH` (bcrypt compare). If both env vars are set, the hash
   wins.
3. `ADMIN_PASSWORD` (plaintext compare, constant-time: both sides are hashed
   with SHA-256 and the digests compared with `crypto.timingSafeEqual`, so a
   different length neither throws nor shows in the timing). The bcrypt compare
   of `bcryptjs` already compares the hashes without an early exit. The current
   password check of `POST /api/auth/change-password` uses the same compare.
4. None set: login returns HTTP 500 when `NODE_ENV=production`; in development
   the password `admin` is accepted.

**Length limits.** `POST /api/auth/change-password` enforces two bounds on a
new password: at least 8 characters (HTTP 400, "Password must be at least 8
characters", checked before the byte rule) and at most 72 bytes in UTF-8
(HTTP 400, the settings form shows the message). The minimum counts
characters, the maximum counts bytes, so non-ASCII characters count 2 to 4
bytes each against the upper bound (24 characters of 3 bytes fit, 25 do not).
Neither bound is a login rule: `POST /api/auth` checks no password length (it
only caps the request body, see [Login rate limit](#login-rate-limit)), so
an `ADMIN_PASSWORD` shorter than 8 characters, or an `ADMIN_PASSWORD_HASH`
made from a shorter password, still logs in; the minimum applies only to a
new password being chosen. The byte bound exists because bcrypt hashes only
the first 72 bytes, so a longer new password would be stored truncated and is
refused instead. The byte bound does not apply to `ADMIN_PASSWORD` (plaintext,
compared in full and not truncated). An `ADMIN_PASSWORD_HASH` made from a
password longer than 72 bytes (for example with `htpasswd` or a bcrypt library
that does not refuse it) accepts any password that starts with the same first
72 bytes: the part after byte 72 is not checked at login. Hash a password of
at most 72 bytes.

A successful login sets a session cookie holding a JWT that is valid for 24
hours. Logging out and changing the password end every session in every
browser at once, not only the one that acted: `password.json` keeps a session
epoch that both raise by one, and a token is accepted only while the epoch it
was minted under is still the stored one. A logout counts only with a valid
session; a request without one only clears its cookie. A live stream (logs,
metrics) that is already open is not cut when its session ends. Tokens issued
before this behaviour existed carry no epoch and are refused, so every admin
logs in once after the upgrade. The flowchart shows the same order and where a Settings
change is stored. Every attempt first passes the
[login rate limit](#login-rate-limit).

```mermaid
flowchart TD
  Login["POST /api/auth"] --> P{"password.json hash in the data dir?"}
  P -->|yes| CmpP["bcrypt compare"]
  P -->|no| H{"ADMIN_PASSWORD_HASH set?"}
  H -->|yes| CmpH["bcrypt compare"]
  H -->|no| E{"ADMIN_PASSWORD set?"}
  E -->|yes| CmpE["plaintext compare"]
  E -->|no| Mode{"NODE_ENV=production?"}
  Mode -->|yes| Err["HTTP 500: no admin password configured"]
  Mode -->|no| Dev["accept the password admin"]
  CmpP -->|match| Ok["24h JWT cookie"]
  CmpH -->|match| Ok
  CmpE -->|match| Ok
  Dev -->|match| Ok
  Settings["Settings: change password"] -->|"writes bcrypt hash (cost 12)"| PJ[("password.json")]
  PJ -.->|read at login| P
```

## Login rate limit

`POST /api/auth` allows **5 login attempts per client in a 15-minute window**.
The window starts at the client's first attempt. A client that has used its 5
attempts gets `429 Too Many Requests` with a `Retry-After` header (seconds until
the window ends) for every further attempt until the window has passed, and
**the password is not checked at all** while it is locked out, so the right
password is refused too. A successful login clears the client's count. Requests
that never reach the password check do not count: an unparsable body, a
missing password or one that is not a string (400), a body over the size cap
below (413), and a server-side error such as an unreadable `password.json` or
no configured password in production (500). The limits are constants
(`src/lib/login-rate-limit.ts`), not settings.

A client that is already locked out is refused before the route reads or
parses its request body: it gets the `429` whatever it sends, and a body that would otherwise be a
`400`, `413` or `500` is not looked at. Everyone else has the body read with a
cap of **8 KiB** (a login body is one short password; the cap is not a password
length rule, although a password long enough to push the body past 8 KiB is
refused with the `413` below). A declared
`Content-Length` over the cap is answered `413 Request body too large` without
reading it in the route; a body sent without a length (chunked) is read only until it
passes the cap and then refused the same way, so the route never holds more
than the cap plus one chunk of it. Next itself still receives the whole
request body before any route runs and keeps up to 64 KiB of it (below). The `429` for a client that is locked out
is decided from the counters without counting; a client that the full
limiter cannot track (see below) is decided when its attempt is counted, after
the body has been read.

The same protection for every other route is a setting in `next.config.mjs`:
`experimental.middlewareClientMaxBodySize` is `64kb`. Next copies each request
body into a buffer for the middleware, up to this size (its default is 10 MiB),
before any route sees it, so unauthenticated POSTs of large bodies cost memory
in proportion to their size. A body over 64 KiB reaches a route cut off at 64
KiB, and Next logs a warning line per such request; the dashboard sends small
JSON only. The `/api/proxy/[...path]` catch-all, which forwards a body to the
gateway, does not forward a body it cannot vouch for: for a method other than
`GET` or `HEAD`, a declared `Content-Length` over the same 64 KiB is answered
`413 Request body too large` before the body is read, and a chunked body that
Next cut off (at the last chunk at or below 64 KiB; a cut object, array or
string does not parse), or any other body that is not valid JSON, is answered
`400 Invalid JSON` instead of being forwarded. An empty body is still no body,
and a valid JSON body is forwarded as before.

The current-password check of `POST /api/auth/change-password` (needs a
session) is limited the same way, in a separate set of counters: wrong current
passwords there do not use up login attempts and the other way round, and a
successful password change clears only the change-password count.

Attempts are counted when they are admitted, not when they fail, so a burst of
parallel requests cannot all pass before the first answer is back. The
counters live in the memory of the one server process: a restart clears them
(a lockout ends with a restart), and a second instance behind a load balancer
would keep separate counters.

Which client a request belongs to depends on `TRUSTED_PROXY_HOPS`:

| `TRUSTED_PROXY_HOPS` | Client key |
| --- | --- |
| unset, empty, `0` | The TCP peer address. `X-Forwarded-For` is ignored entirely. |
| `N` (1 or more) | The N-th address from the right of `X-Forwarded-For`, i.e. the address the outermost of N trusted proxies saw. The header needs at least N entries; entries to the left of that one are supplied by the client and never used. |
| anything else (negative, fractional, text, too large to be exact) | Behaves like `0`; one warning is logged. |

With `N` set, the peer address is used instead when the header has fewer than N
entries or the chosen entry is not an IP address. Several `X-Forwarded-For`
header lines count as one comma-joined list. An IPv4-mapped IPv6 address is
keyed as its IPv4 address. Any other IPv6 address is keyed by its /64 prefix
(one subscriber routinely holds a whole /64) and also counts against its /48,
which has a larger budget of **50 attempts per window** shared by all its /64s;
a request is refused if either budget is used up, and then it is charged to
neither. Without the /48 budget a single site (65,536 /64s) could fill the
counter table below at will. The price: whoever shares a /48 with you (an
operator that hands out single /64s from one /48) can use up that /48's 50
attempts and lock you out from it until the window ends.

Next.js does not hand the TCP peer to a route handler, so `server.ts` wraps its
request listener (`withPeerAddress`) to copy the peer into the request header
`x-clawd-peer-addr` before Next.js sees the request, replacing any value a
client sent (in any letter case, or repeated). If that header is ever missing, all such
requests share one bucket named `unknown`; a bucket is never named after a
client-supplied header value.

Set `TRUSTED_PROXY_HOPS` to the number of proxies that really sit in front of
the app and append to `X-Forwarded-For`, and only if the app cannot be reached
except through them (otherwise a client could send its own header). With a proxy
in front and the value left at `0`, every client shares the proxy's address and
five failed logins by anyone lock the admin out. `docker-compose.traefik.yml`
sets `TRUSTED_PROXY_HOPS=1`: with Traefik's default of not trusting
forwarded headers a client sends, the last entry is the address Traefik saw. If
another proxy or CDN sits in front of Traefik and Traefik trusts it, raise the
number accordingly. The plain
`docker-compose.yml` leaves it unset because the app is reached directly. For
the plain stack or `npm start` behind another proxy, set it in `.env`.

Memory is bounded: at most 10,000 client keys are tracked. When new clients
arrive with the table full, expired entries are dropped first, then the entries
with the fewest attempts (oldest first) that are not locked out. A locked-out
client is never evicted, so filling the table with other addresses does not
unlock it. If every entry is locked out (that takes 10,000 keys that each used
up their attempts in one window: about 10,000 IPv4 addresses, or about 900
distinct IPv6 /48s, since one /48 can hold at most 11 locked entries, ten /64s
and its parent), nobody new can be tracked, and the limiter does not fail open: all such
untracked clients share one overflow bucket that allows **one attempt per
second** in total. An attempt without a token is answered `429` with
`Retry-After: 1`, so guessing by untracked clients that are not known good is
capped at about 3,600 per hour altogether (known-good clients have the reserved
bucket described below, up to 1,800 per hour more). The cost is that someone who keeps that bucket empty (one
request a second) makes the retries of an unknown client succeed only
occasionally, until the locked entries expire at the end of their windows. A
warning is logged at most once per window while this lasts. At that scale an
attacker has a botnet, and a strong password or `ADMIN_PASSWORD_HASH` is the
defence, not this limit.

**Known-good clients keep a way in during that flood.** The limiter also keeps
a small separate set of clients that logged in successfully: at most **64
keys**, each forgotten **14 days** after its last successful login (the least
recently successful key goes first when the set is full). A key enters or is
refreshed only after a login with the right password; failed attempts never add
to it, and because the set is not part of the counter table, a flood cannot fill
or evict it. For an IPv6 client the /64 and its /48 are both recorded. It
matters only when a request cannot be tracked (the table is full of locked-out
entries, or an IPv6 request whose /64 is tracked but whose /48 entry was evicted
cannot be completed): a request whose key, or whose /48, is known good then
skips the shared overflow bucket and uses a reserved one instead, with **one
attempt per 10 seconds per known key** (the /64 if it is known, else the /48)
and **one attempt per 2 seconds across all known keys**. A refused attempt is
answered `429` with a `Retry-After` of the seconds left. A known client that is
tracked normally, with the table not full, behaves exactly as before: its own
5-attempt limit applies, and a known key whose own entry is locked out stays
locked out. The values are constants in `src/lib/login-rate-limit.ts`, not
settings, and the set lives in memory, so a restart forgets it (as it forgets
the counters).

Limits you should know about:

- A **first-ever login from a new address during a flood is not helped**: that
  client is not known yet, so it competes for the shared overflow bucket as
  described above. Restarting the server clears the counters if you need in
  right away.
- The reserved bucket is **shared by everyone who maps to a known key**, not
  only by you. For IPv4 that is everyone behind the same public address (an
  office or carrier NAT). For IPv6 it is the known /64, and any /64 of a known
  /48. Someone who shares your known key and keeps sending requests takes its
  reserved attempts and keeps you out until the flood ends, exactly as before
  this change (the key's one attempt per 10 seconds goes to whoever asks
  first); a restart clears it. The same holds for the 2-second cap across all
  known keys: someone on 5 or more known keys can take every attempt of it.
- Behind a reverse proxy with `TRUSTED_PROXY_HOPS` left at `0`, all clients
  share the proxy's address as their key; the same is true of the key
  `unknown`, which every request gets when no peer address is available. After
  your first login that key is known good, and then every client behind the
  proxy can use the reserved bucket during a flood (still capped at the rates
  above). Set the number of hops correctly.
- The reserved bucket is still guessing: a known key can try one password every
  10 seconds, and all known keys together one every 2 seconds, at most 1,800 an
  hour through the bucket altogether, on top of the roughly 3,600 an hour the
  shared bucket allows to unknown clients. It is reachable only from an address
  that maps to a known key (the peer address, or the address a trusted proxy
  reports).

## Docker Compose env files

- Both compose files read `.env` and then `.env.runtime`; both are optional.
  `.env.runtime` (template `.env.runtime.example`, gitignored) is the place
  for secrets such as `ADMIN_PASSWORD_HASH` and `JWT_SECRET`. `.env` is also
  used for `${DOMAIN}` in `docker-compose.traefik.yml`. That variable is
  required there (`${DOMAIN:?...}`): with `DOMAIN` unset or empty, any
  `docker compose` command on that file fails immediately with the message
  `DOMAIN must be set in .env for docker-compose.traefik.yml`, instead of
  deploying a stack whose `Host()` router rule is empty and routes nothing.
- In these files, write every `$` in a value as `$$`. A bcrypt hash contains
  `$` characters (example in `.env.runtime.example`).
- `NODE_ENV` and `CLAWD_MONITOR_DATA_DIR` are fixed in the compose files
  (`production`, `/data`) and cannot be changed from the env files. So is
  `TRUSTED_PROXY_HOPS` in `docker-compose.traefik.yml` (`1`); a value in `.env`
  is ignored there and only counts for the plain `docker-compose.yml`.

## Container health, memory limit and logs

Both compose files give the `app` service the same settings: healthcheck,
memory limit, CPU limit and logs.

**Healthcheck.** Every 30 s Docker runs a `node -e` fetch of
`http://127.0.0.1:$PORT/api/health` inside the container (`PORT` is 3000 from
the Dockerfile and pinned by both compose files). The check passes on a 2xx answer and fails on any other
status, a refused connection, or no answer within 4 s (the fetch aborts itself
before Docker's 5 s timeout). `GET /api/health` needs no login and returns
`{"status":"ok"}` and nothing else (the call also runs the eviction of expired
offline agents from the registry, its only background trigger). The check uses `node` because the
image always has it; it does not depend on `curl` being in the image. Three
failed checks in a row mark the container `unhealthy`; failures during the 20 s
`start_period` do not count. A cold start measured 0.3 to 0.8 s from container
start to the "ready" log line and the first healthy status came 6 s after
`up -d` on a development machine, so 20 s leaves room for a slow host.

- **Nothing restarts an unhealthy container on its own.** `restart: unless-stopped`
  acts on process exit only, and neither Docker nor Compose restarts a container
  because its healthcheck fails. Measured with the process frozen
  (`SIGSTOP`): `unhealthy` after about 100 s (three failed checks, 30 s apart),
  `RestartCount` stayed 0 and `docker ps` showed `Up ... (unhealthy)`. Find it
  with `docker ps --filter health=unhealthy` and restart it by hand with
  `docker restart <container>`. To have an unhealthy container of this stack
  restarted from the host instead, set up a host systemd timer as below. The
  timer and its oneshot service run on the host, as root, through the host's
  Docker CLI: nothing in the stack is given the Docker socket, no sidecar
  container is added, and neither compose file changes. The steps below are an
  instruction and an expectation to check on your own host, not a result
  measured here.

  1. Find this stack's compose project name. Every container Docker started
     through Compose carries the project in a label:

     ```sh
     docker inspect -f '{{ index .Config.Labels "com.docker.compose.project" }}' <container>
     ```

     `docker compose ls` lists the same names in its first column. The name
     defaults to the lower-cased directory of the compose file unless a `-p`
     flag or a top-level `name:` in the compose file set it. Substitute that
     name for `<project>` in the units below; `<project>` is a placeholder, not
     a real name.

  2. Create the oneshot service, for example
     `/etc/systemd/system/clawd-monitor-autoheal.service`. Its `ExecStart`
     lists the containers of this one project that are currently `unhealthy`
     and restarts them; both filters must match, so only this stack is
     touched, and `xargs -r` runs nothing when the list is empty. The filter
     selects by project, so when other services share the compose project
     (a relay or a proxy started from the same project), every unhealthy one
     of them is restarted too; add
     `--filter label=com.docker.compose.service=<service>` to restrict it to
     one service:

     ```ini
     [Unit]
     Description=Restart unhealthy clawd-monitor containers

     [Service]
     Type=oneshot
     ExecStart=/bin/sh -c 'docker ps -q --filter health=unhealthy --filter label=com.docker.compose.project=<project> | xargs -r docker restart'
     ```

  3. Create the timer, `/etc/systemd/system/clawd-monitor-autoheal.timer`.
     `OnBootSec=2min` skips the first checks of a cold start, `OnUnitActiveSec=1min`
     repeats one minute after each run, and `WantedBy=timers.target` lets
     `systemctl enable` start it at boot:

     ```ini
     [Unit]
     Description=Restart unhealthy clawd-monitor containers every minute

     [Timer]
     OnBootSec=2min
     OnUnitActiveSec=1min
     Unit=clawd-monitor-autoheal.service

     [Install]
     WantedBy=timers.target
     ```

     One minute is a fit for this healthcheck: a container needs about 100 s of
     failing checks before it turns `unhealthy` (three failed checks, 30 s
     apart), so a one-minute timer restarts it within about one more minute. A
     container that is still `starting` is never matched, because
     `--filter health=unhealthy` selects only the `unhealthy` state.

  4. Start the timer: `systemctl daemon-reload` to pick up the new unit files,
     then `systemctl enable --now clawd-monitor-autoheal.timer`.

  5. Check that it runs: `systemctl list-timers clawd-monitor-autoheal.timer`
     shows the next and last run, and `journalctl -u clawd-monitor-autoheal.service`
     shows the output of each run. The timer has no backoff or cap: a
     container that turns `unhealthy` again after every restart (a
     configuration error, for example) is restarted about once a minute, so
     look for repeated restarts in that journal.

  To verify the whole path on your host, use the `SIGSTOP` experiment already
  described: freeze the process with `docker kill --signal=SIGSTOP <container>`,
  wait until `docker ps` shows the container `(unhealthy)` (about 100 s), then
  after the next timer run `docker inspect -f '{{ .State.StartedAt }}' <container>`
  shows a later start time. `docker restart` stops a frozen process with SIGKILL
  once its stop timeout expires, so the restart completes on its own. Watch the
  timer for a while to confirm the behaviour you expect; it is not something
  measured here.

  To stop it: `systemctl disable --now clawd-monitor-autoheal.timer`, remove
  both unit files, then `systemctl daemon-reload`.
- **Traefik stops routing to it.** Traefik's Docker provider skips a container
  whose health status is not `healthy` (and one that is still `starting`),
  unless the provider is configured with `allowEmptyServices`: the log message
  is "Filtering unhealthy or starting container" in `pkg/provider/docker/config.go`
  of [traefik/traefik](https://github.com/traefik/traefik) (read on `master`;
  check it against the Traefik version on the server). The router then
  disappears, so requests for the host get Traefik's 404 instead of hanging,
  and after a deploy the app receives traffic only once its first check has
  passed.

**Memory limit.** `mem_limit: 512m`. In the limited container Node 22 (the base
image is `node:22-slim`, `Dockerfile`) sizes its heap from the cgroup limit:
`v8.getHeapStatistics().heap_size_limit` was 259 MiB, a figure measured on
Node 20 and not re-measured on Node 22, so a runaway JavaScript heap should end
in Node's own out-of-memory abort (and the restart policy) before the kernel
kills the container; memory outside the heap (buffers, native code) is not
covered by that margin. An idle container used
about 58 MiB. Before the first deploy with this limit, compare `docker stats` of
the running production container with 512m: a container that already sits near
the limit under real agent load needs a higher `mem_limit` first. Swap is not
capped: without `memswap_limit` Docker allows as much swap as the memory limit
on a host that has swap, so the container can use about 512m of RAM plus 512m
of swap before the kernel kills it.

**CPU limit.** Both `docker-compose.yml` and `docker-compose.traefik.yml` cap
the container at one core (`cpus: "1.0"`). Docker refuses a `cpus` value above
the host's CPU count, so 1.0 is valid everywhere; on a host with more cores
you can raise the value in the compose file you run.

**Logs.** The `json-file` driver keeps at most 3 files of 10 MB per container
(30 MB). Compose recreates the container on the first `up -d` after this
setting arrived, which discards the old unrotated log of the previous
container.

**Make targets.** `make docker-up` and `make docker-down` run
`docker compose -p clawd-monitor-local -f docker-compose.yml ...`: the plain
HTTP stack under its own project name, which `docker-compose.yml` now also
carries itself with `name: clawd-monitor-local` (the `-p` flag just matches it).
A bare `docker compose up -d` or `down` in this directory therefore acts on the
plain local stack, not on production: production (docker-compose.traefik.yml,
run under the directory name `clawd-monitor`) shares the service name `app` but
no longer shares a project with whatever a bare command selects here. The plain
stack also publishes on `127.0.0.1:3000` only, so it is reachable from the host
it runs on, not from other machines. A local plain stack started earlier with a
bare `docker compose up -d` (before the file carried `name:`) runs under the
directory name `clawd-monitor`; stop it once with
`docker compose -p clawd-monitor down` before the first `make docker-up`, or the
two compete for port 3000. Only on a developer machine: on the production server `clawd-monitor` is the production project, so never run `docker compose -p clawd-monitor down` there. On the server always pass
`-f docker-compose.traefik.yml`. The targets are for local use and never touch
the Traefik stack.

## Hard rebuild (base image or dependency updates)

A normal deploy builds the image of the pulled commit with the Docker build
cache, which reuses every unchanged layer (including the base image layers
already on the server). That is what you want day to day, and `.relay.yml` has
no build hook: agent-relay runs `pre_update` against the pre-pull tree, so a
build there would compile the old commit, and the relay builds the pulled
commit again right after the pull anyway.

For a base-image security update, or when you suspect a stale cached layer,
run a hard rebuild on the server, in the app directory, after a deploy has
finished:

```bash
docker compose -f docker-compose.traefik.yml build --pull --no-cache
docker compose -f docker-compose.traefik.yml up -d
```

`--pull` refreshes the base image, `--no-cache` rebuilds every layer, and the
second command starts the new image. This is a manual maintenance step, not
part of the relay flow, and it costs a full uncached build (minutes, not
seconds).

## Rollback (agent-relay)

`.relay.yml` sets `rollback: true`, `health: /api/health` and
`compose_file: docker-compose.traefik.yml`. When a deploy's build, `up` or
health check fails, agent-relay resets the checkout to the previous commit,
rebuilds and restarts the stack with `docker-compose.traefik.yml`, and checks
the restored stack again. The health check requests `/api/health` from inside
the running container and needs a 2xx answer. That route needs no session and
answers `{"status":"ok"}` directly (see
"Container health, memory limit and logs"), which is why the probe does not use
`/`: the root page redirects an unauthenticated request to `/login`, so a probe
on `/` sees a redirect instead of the app and a healthy release looks broken,
which rolls it back. `scripts/relay-config.test.sh` guards the key in CI. The
rollback only resets the git checkout and rebuilds the containers: the data
volume and the host env files (`.env`, `.env.runtime`) are not touched, so a
rollback restores neither; see "Backup and restore of the data volume". The
exact steps, the post-rollback health check and the manual rollback endpoint
are described in agent-relay's
[integration doc](https://github.com/LanNguyenSi/agent-relay/blob/master/docs/integration.md).

If the relay cannot recover, roll back by hand on the server, in the app
directory:

```bash
git reset --hard <prev>     # the commit to return to, e.g. from git log
docker compose -f docker-compose.traefik.yml up -d --build
```

## CLAWD_DIR under Docker

`CLAWD_DIR` is read by the Alert History route (`memory/smart-alert-state.json`,
`src/app/api/proxy/alert-history/route.ts`) and by the Memory Viewer's
filesystem fallback (`src/app/api/proxy/memory/route.ts`). It is a path as seen
by the clawd-monitor process. Neither `docker-compose.yml` nor
`docker-compose.traefik.yml` mounts any such directory, so inside the
container the path does not exist: Alert History answers "No alert history
yet" and the Memory Viewer fallback answers 404 (the viewer still works
through a gateway or a connected agent). A host path such as
`/root/.openclaw/workspace` in `.env` does not help under Docker: it names a
path inside the container, and the container user (UID 1001, `Dockerfile`)
could not read `/root` anyway.

To use these two features in Docker, add a read-only bind mount of the
workspace to the service and point `CLAWD_DIR` at the container path.
Production is deployed by agent-relay with `compose_file:
docker-compose.traefik.yml` in `.relay.yml`, so the recommended path is a
tracked change: add the two entries to the `volumes:` and `environment:` lists
of the `app` service in `docker-compose.traefik.yml` in the repository, commit,
push, and let the normal relay deploy pick it up. The directory and its files
must be readable by UID 1001 (world-readable, or owned by or group-readable
for 1001):

```yaml
    volumes:
      - /srv/openclaw/workspace:/openclaw:ro   # host path is an example
    environment:
      - CLAWD_DIR=/openclaw
```

Neither shipped compose file sets this mount because the host path is specific
to your server, so only you can write it, and the place to write it is the
repository. A hand edit of the compose file on the server blocks the next relay
deploy: the relay runs a `git status --porcelain` preflight before `git pull`
and a modified tracked file fails it. `--force` only skips that check: the pull
then runs against a dirty tree and the server drifts from the repo. A compose override file does not work either:
the relay passes an explicit `-f docker-compose.traefik.yml`, and Compose loads
`docker-compose.override.yml` only when it picks the file names itself, so the
override is never read for this stack, and as an untracked file it fails the
same preflight.

## Data volume ownership

The app runs as UID 1001 (`nextjs`, `Dockerfile`), and the data directory
`/data` must be writable by that user: the server writes `tokens.json` and
`password.json` into it. The directory itself has to be writable, not only the
files in it: creating a file and replacing one by renaming a temporary file
both need write access to the directory.

- **Fresh volume: nothing to do.** The image contains `/data`, owned by
  `nextjs:nodejs` (UID 1001), created before `USER nextjs`. Docker copies the
  ownership of an image directory into a named volume that is still empty when
  it is mounted, so a new volume (the one `docker compose up` creates for
  `docker-compose.traefik.yml`, or one made with `docker volume create
  clawd_monitor_data` for `docker-compose.yml`) starts as `1001`, and so does an
  empty volume left over from the previous image. The previous image did not
  contain `/data`, so a new volume started as `root` and creating a token or
  changing the password answered 500.
- **Volume that already holds files: the image change does not help.** Docker
  copies the ownership only into an empty volume; a volume with files in it
  keeps its owner (`root:root`, or whatever an operator set). A bind mount on
  `/data` is never adjusted: the host directory must belong to `1001`. Check
  the owner, and fix it once if it is not `1001`:

```bash
VOL=clawd-monitor_clawd_monitor_data   # check with: docker volume ls
docker run --rm -v "$VOL":/data alpine ls -ldn /data
# one-time fix for a volume owned by root: directory and files to the app user
docker run --rm -v "$VOL":/data alpine chown -R 1001:1001 /data
```

  `1001:1001` is the owner and group the image gives `/data` (`nextjs:nodejs`);
  only the owner matters for the app, files it writes carry group `65534`.
- While the owner is wrong, creating a token or changing the password answers
  500; check the owner with the `ls -ldn` command above.

## Docker socket access

Only `docker-compose.traefik.yml` mounts `/var/run/docker.sock` (read-only), for
the Docker widget (`/api/containers`) and the docker log source. On the host the
socket is `root:<docker group>` with mode `0660`, and the app user (UID 1001, no
supplementary groups) could not open it: the widget stayed empty with the answer
`docker not available`. The service therefore has

```yaml
    group_add:
      - "${DOCKER_GID:-988}"
```

which makes the container process a member of the host's docker group. `988` is
only the default (the docker group id on the host this was written for); on
any other host set `DOCKER_GID` to the
group id of the socket in `.env` (compose reads `.env` from the project
directory for the substitution, and a value in the shell wins over `.env`; an
empty `DOCKER_GID=` also falls back to 988):

```bash
stat -c %g /var/run/docker.sock       # Linux: the group id, for example 988
echo 'DOCKER_GID=988' >> .env         # only if it differs from 988
docker compose -f docker-compose.traefik.yml up -d   # recreates the container
docker compose -f docker-compose.traefik.yml exec app id   # groups= lists it
```

The value must be a numeric group id. A wrong number changes nothing visible:
the process holds a group that does not own the socket, `docker ps` inside the
container is denied and `/api/containers` answers
`{"containers":[],"error":"docker not available"}`. A group name (for example
`DOCKER_GID=docker`) or a value with a trailing space makes the container fail
to start (`Unable to find group docker`), because the image has no such group.

**Security: this is root-equivalent access to the host.** Anyone who can use
the Docker API can start a privileged container with the host filesystem
mounted. Membership in the socket's group gives the clawd-monitor process,
and anything that compromises it, exactly that. The `:ro` on the mount only
makes the socket file read-only; it does not restrict the API calls sent over
it, so it is not a protection. The app itself only runs `docker ps`,
`docker inspect` and `docker logs` (no start, stop or exec), but with the access
anyone logged in to the dashboard can list every container on the host and read
its logs, including secrets other containers print. The Docker widget and docker log source need
the access, so the setting is shipped, and the operator decides: to run
without it, remove the `group_add` entry (or the socket mount) from
`docker-compose.traefik.yml`; the widget then stays empty, as the troubleshooting
entry below describes.

## Backup and restore of the data volume

Everything the server persists lives in `CLAWD_MONITOR_DATA_DIR`
(`/data` in both compose files, mounted from the volume `clawd_monitor_data`):

- `tokens.json`: the bcrypt hashes of the agent tokens created in Settings.
  The plaintext tokens are shown once at creation and are not stored, so a
  lost file means issuing new tokens and reconfiguring every agent host.
- `password.json`: the bcrypt hash of the admin password changed in Settings.
  Without it the env password applies again (see Lost admin password under
  Troubleshooting).

`docker compose down -v` and `docker volume prune --all` (`-a`) delete the
data. `down -v` removes the volumes the compose project owns:
`docker-compose.traefik.yml` declares the volume without `external`, so it is
created by and bound to the compose project and `down -v` removes it, while
`docker-compose.yml` declares it `external: true` and `down -v` leaves it
alone. `docker volume prune --all` removes every volume no container uses, a
stopped stack's volume included, in both setups; a plain
`docker volume prune` removes only anonymous volumes (`docker volume prune
--help`) and spares this named one. Back it up before maintenance or host
cleanup.

The Docker volume name of the traefik stack is `<project>_clawd_monitor_data`,
where the project is the compose project name (the directory name unless set
with `-p` or `name:`). Under agent-relay the project is the app directory
name, `clawd-monitor`, so the volume is `clawd-monitor_clawd_monitor_data`.
Look the exact name up with `docker volume ls | grep clawd_monitor_data`; the
commands below use it as `$VOL` (`clawd_monitor_data` for `docker-compose.yml`).

```bash
VOL=clawd-monitor_clawd_monitor_data   # check with: docker volume ls

# Back up into ./clawd-monitor-data.tgz (read-only mount of the volume)
docker run --rm -v "$VOL":/data:ro -v "$PWD":/backup alpine \
  tar czf /backup/clawd-monitor-data.tgz -C /data .

# Restore: stop the app first so it does not write tokens.json or
# password.json during the extract, then start it again. The restore
# overwrites both files in the volume; owner (UID 1001) and mode 0600 are kept.
# The data directory itself must belong to UID 1001 (see Data volume ownership).
docker compose -f docker-compose.traefik.yml stop
docker run --rm -v "$VOL":/data -v "$PWD":/backup alpine \
  tar xzf /backup/clawd-monitor-data.tgz -C /data
docker compose -f docker-compose.traefik.yml start
```

The archive holds password and token hashes; store it like a secret. The
same two commands migrate data between the volumes of the two compose files
(see Switching compose files). Run the backup from cron for regular copies.

The volume is not the whole host state. The compose files also read `.env` and
`.env.runtime` from the app directory (`ADMIN_PASSWORD_HASH`, `JWT_SECRET`,
`DOMAIN`, ...). Both are git-ignored, so neither a `git pull` nor a clone
brings them back, and a rollback does not restore them. Back them up together
with the volume and give the copies the same protection as the archive, since
they hold secrets. Next to the cron line, for example:

```bash
cp -p .env .env.runtime /path/to/backup/   # only the files that exist
```

On restore, put `.env` and `.env.runtime` back into the app directory before
the `docker compose up` that starts the stack.

## Troubleshooting

- **Login does not stick:** the session cookie is marked Secure when
  `NODE_ENV=production`, so over plain HTTP it works only on `localhost`. Use
  HTTPS (for example the Traefik setup in the README) for access from other
  machines.
- **Login answers 429 (`Too many failed login attempts`):** the client used its 5
  attempts in the current 15-minute window; wait for `Retry-After` seconds, or
  restart the server to clear every lockout. If a lockout hits you after one or
  two typos behind a reverse proxy, the proxy's address is probably the client
  key (all users share it): set `TRUSTED_PROXY_HOPS` (see "Login rate limit").
  With `Retry-After: 1` while you have not been locked out yourself, the counter
  table is full of locked-out clients (a flood); an address you logged in from
  in the last 14 days still gets one attempt per 10 seconds, any other address
  waits for the flood's entries to expire (up to 15 minutes) or for a restart.
- **Lost admin password:** remove only the `hash` key from `password.json` in
  the data directory (`CLAWD_MONITOR_DATA_DIR`, the data volume under Docker
  Compose) and keep `epoch`; the env password applies again on the next login
  and every ended session stays ended. Do not delete the file or restore an
  older copy of it: the file holds the session epoch, and a lower epoch makes
  ended tokens valid again. Deleting the file resets the epoch to 0, and as
  later logouts raise it again, any not-yet-expired (24 hours) token minted
  under an epoch up to the old value is accepted again; a restored backup
  accepts tokens of the backup's epoch. If the file was deleted or restored,
  rotate `JWT_SECRET` as well (every session ends at the restart).
- **Everyone was logged out at once:** a logout or a password change in any
  browser ends every session, by design (see above). After an upgrade from a
  version without the session epoch, every admin logs in once.
- **Agents all report `Invalid token`, or Settings and login answer 500
  (`Token store unavailable`, `Password store unavailable`):** `tokens.json` or
  `password.json` in the data directory exists but is empty, not valid JSON,
  unreadable or of the wrong shape (for example a token entry without a string
  `id`, `name`, `tokenHash` or `createdAt`, an empty password hash, or an
  `epoch` that is not a non-negative integer), and the server log names the file and the reason. The file is
  never overwritten or treated as empty; repair it from a backup or remove it
  (removing `tokens.json` drops every UI-created token, removing `password.json`
  restores the env password) and retry. Removing or restoring `password.json`
  lowers the session epoch, which can make ended session tokens valid again
  (see "Lost admin password"): rotate `JWT_SECRET` afterwards. The data directory must be writable by
  the server user, because files are replaced by rename.
- **Docker widget or docker log source empty without an agent:** only
  `docker-compose.traefik.yml` mounts the Docker socket; `docker-compose.yml`
  does not. With the socket mounted, the app user must also be in the socket's
  group: check `docker compose -f docker-compose.traefik.yml exec app docker ps`
  and set `DOCKER_GID` (see "Docker socket access").
- **Creating a token or changing the password answers 500:** `/data` is not
  writable by UID 1001, typically a volume made by an earlier image that is
  still owned by root (see "Data volume ownership" for the check and the
  one-time `chown`).
- **Switching compose files:** `docker-compose.yml` uses the external volume
  `clawd_monitor_data`, while `docker-compose.traefik.yml` creates a
  project-scoped volume, so tokens and the stored password do not carry over.
  `docker-compose.yml` also carries its own project name `clawd-monitor-local`,
  so the plain stack is separated from the `clawd-monitor` production project as
  well as by volume.
  The two declarations differ on purpose and are not aligned: changing the
  volume of an existing deployment points the container at an empty volume,
  so it needs a data migration (copy the contents of the old volume into the
  new one) planned first.
- **Container healthy, domain answers 404.** The app is up and `docker ps`
  shows it `(healthy)`, the deploy went through green, yet the domain answers
  with Traefik's 404. Check the two TLS labels of the router in
  `docker-compose.traefik.yml`
  (`traefik.http.routers.clawd-monitor.tls.certresolver=letsencrypt` and
  `traefik.http.routers.clawd-monitor.tls.options=nohttp2@file`): both names
  have to resolve on the Traefik side, `letsencrypt` to a certificate resolver
  in Traefik's static configuration and `nohttp2` to a TLS options set of its
  file provider (the `tls.options.nohttp2` snippet in the README quick start,
  next to the other prerequisites: the external `traefik` network and the
  `websecure` entrypoint). If the resolver or the options set is missing, the
  router for `clawd-monitor` can end up not serving the host, and requests
  then get Traefik's fallback 404 even though the container is healthy:
  nothing on the app side reports a problem, the labels are on the container,
  the healthcheck passes and the deploy stays green. How Traefik handles an
  unknown resolver or options set (drop the router, or keep it and log an
  error) depends on its version; this repository does not pin it, so check
  the behaviour against the Traefik version on the server. This is a different 404 from
  "Traefik stops routing to it" under "Container health, memory limit and
  logs" (there the container is not `healthy` and the router is filtered);
  tell the two apart from `docker ps` health first. For this one, look in the
  Traefik log (`docker logs <your-traefik-container>`) for the router name
  `clawd-monitor` and for the two names `letsencrypt` and `nohttp2`, and
  check Traefik's configuration (dashboard HTTP section where the dashboard is
  enabled, or its static and
  dynamic config files) for the resolver and the options set. Which exact
  message Traefik writes for an unresolved resolver or options set is a
  Traefik-version detail this repository does not pin: treat it as something
  to look for, not as a quoted log line, and check it against the Traefik
  version on the server. The fix is on the Traefik side: add the missing
  `letsencrypt` resolver or the `nohttp2` TLS options snippet from the README
  quick start, then reload Traefik; no change to the app or its labels.
