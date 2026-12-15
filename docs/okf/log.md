# Log

<!-- Add new entries at the top, newest first. -->

- 2026-12-15T10:49:04Z, okf-staleness workflow re-synced from the okf-kit 0.29.0 template, so text a pull request controls (file names, messages) reaches the job summary and the annotations only escaped; the pin moved from okf-kit@0.18.0 to okf-kit@0.29.0. Measured on this bundle before the change with `okf-kit check --json --require-anchors docs/okf`: at okf-kit@0.18.0, 0 errors, 21 warnings, 0 notices (exit 0); at okf-kit@0.29.0, 0 errors, 24 warnings, 0 notices (exit 0). Difference by rule: citations-resolve warnings 20 -> 18; reserved-files-structure warnings 0 -> 5. No error is new.
- 2026-12-12T14:10:39Z, re-stamp of `agent-registry-lifecycle.md` and `auth-and-config-loading.md` after `GET /api/health` became status-only and calls `registry.cleanup()` directly (`src/app/api/health/route.ts`). The eviction invariant, description and index entry now name the health route and the entry cap as `cleanup()` triggers; the `/api/health` claims in `auth-and-config-loading.md` (no session needed, status ok) still hold. Check: `npx -y okf-kit@0.18.0 check --require-anchors docs/okf`.
- 2026-12-09T11:50:24Z, re-stamp of `auth-and-config-loading.md` after the eslint-toolchain `minimatch` overrides were removed from `package.json` (lockfile regenerated). The doc cites the `scripts` block at `package.json:7-9`, which is unchanged. No claim or citation changed.
- 2026-12-07T10:57:28Z, re-stamp of `agent-registry-lifecycle.md` and `auth-and-config-loading.md` after `disconnect(agentId, ws)` made `ws` required and the current-socket check unconditional (`src/lib/agent-registry.ts`): the docs already name `disconnect(agentId, ws)` and the `entry.ws !== ws` check; the `agent-registry.ts:123-128` and `AGENT_TTL_MS` citations still resolve.
- 2026-12-06T09:43:55Z, re-stamp of `agent-registry-lifecycle.md` and `auth-and-config-loading.md` after #196 (`src/lib/auth.ts`, `src/lib/data-store.ts`, `src/app/api/auth/route.ts`, `src/app/api/auth/change-password/route.ts`: session tokens carry the session epoch stored in `password.json`, logout and a password change raise it). `auth-and-config-loading.md` claims on `password.json`, the Session JWT, logout and the password change were rewritten and re-verified in review, including that removing the file can revive ended tokens; its `Dockerfile` citations still match. `agent-registry-lifecycle.md` cites `data-store.ts` above the edit, claims unchanged.
- 2026-12-04T07:48:10Z, Re-verified after the runtime image purge of curl and gnupg and the relay health path change: the Dockerfile citations were re-pointed, the runtime-stage copy list and the /data ownership claim still hold, GET /api/health still answers without a session; no claim changed.
- 2026-12-03T10:11:10Z, re-stamp of `agent-registry-lifecycle.md` after the two remaining agent-ws log lines in `src/lib/agent-ws-limits.ts` went through `logSafe` (the no-pong terminate and the per-key cap refusal). The cited lines still hold: the no-pong branch still ends in `ws.terminate()` and the per-key cap check is still inside the `AGENT_WS_MAX_AUTHENTICATED` block; the doc makes no claim about log rendering. Check: `npx -y okf-kit@0.23.0 check --require-anchors docs/okf`.
- 2026-12-03T07:35:38Z, Re-stamp after the login body cap (#191) and the agent identity bounds (#192); claims re-verified in their reviews.
- 2026-12-02T07:05:59Z, re-stamp of `auth-and-config-loading.md` after the minimatch 11.0.10 lockfile and override bump (GHSA-cf2h-pxjq-68xw): only the `package.json` override value changed; the cited `start` script (`package.json:7-9`) is unchanged.
- 2026-11-30T13:28:17Z, re-stamp after source changes (claims re-verified in the task reviews)
- 2026-11-28T13:14:42Z, re-stamp of `agent-registry-lifecycle.md` after #183 (`src/lib/agent-ws-limits.ts`: `startAgentHeartbeat` lost its `intervalMs` parameter, the one shared timer now always runs at `AGENT_WS_PING_INTERVAL_MS`; the JSDoc shrank and grew by the same number of lines, so no line moved). Re-verified the heartbeat paragraph against HEAD: the 30 s ping, the terminate of a socket that did not answer the previous ping, and the one timer started by the first server and cleared when the last closes all hold; the `startAgentHeartbeat` citation (line 183) and the other `agent-ws-limits.ts` citations still resolve at the same lines. No claim false, no citation moved.
- 2026-11-25T13:20:50Z, re-stamp of `auth-and-config-loading.md` after #179 (`Dockerfile`: the runtime stage copies `.next` with `--chown=nextjs:nodejs` like `dist`, so `next start` can write `.next/cache`; a CI step in `.github/workflows/ci.yml` checks that the image user can write `.next/cache/images`; two tests, `CHANGELOG.md`). Re-read at HEAD against `Dockerfile`: the doc's claim that the runtime stage copies only `.next`, `public`, `node_modules`, `package.json` and `dist` still holds (the change edits the `.next` line in place, adds only a `--chown` flag and a comment, no line moved), the citation `Dockerfile:50-55` ends on the `dist` copy line it anchors, and `Dockerfile:47` is still the `/data` chown line. The doc makes no claim about file ownership of `.next` or the image cache. No claim or citation needed correcting. Check: `npx okf-kit@0.22.0 check --require-anchors docs/okf`.
- 2026-11-24T10:37:47Z, re-stamp of `agent-registry-lifecycle.md` and `auth-and-config-loading.md` after #176 (`src/lib/auth.ts` gains `jwtSecretProblem` and `JWT_SECRET_MIN_LENGTH`, `server.ts` calls it in the production startup check and warns in development) and #175 (`src/app/settings/page.tsx` only: a 401 from a token action goes to `/login`; the token routes the docs cite are untouched). The #176 commit had already rewritten the `JWT_SECRET` bullets and the shifted `server.ts` and `src/lib/auth.ts` citations in both docs; re-read at HEAD: `server.ts:13-15`, `:20-39`, `:23-25`, `:47`, `:54-55` and `:73`, and `src/lib/auth.ts:25`, `:27-30`, `:37-39`, `:52-53` and `:64-73` hit the code they name, the 32-character minimum, the never-echoed secret, the production exit 1 and the development warning match. `agent-registry-lifecycle.md` was stale only because the #170 merge commit (agent WebSocket heartbeat and caps) landed after its stamp; its numbers (30 s ping, 128 authenticated sockets, 16 per client key, 32 unauthenticated, 4 per key, 16 per /48, close codes 1008, 1013, 4000) were re-read against `src/lib/agent-ws-limits.ts` and its citations still resolve. `auth-and-config-loading.md` also cites `src/app/dashboard/page.tsx` (the `/login` redirect), unchanged in substance since the earlier className-only edit. No further claim or citation needed correction. Check: `npx -y okf-kit@0.22.0 check --require-anchors docs/okf`.
- 2026-11-24T06:10:51Z, small UI fixes (`src/components/AddAgentModal.tsx`: `noValidate` plus `aria-invalid`/`aria-describedby` for the name error; `src/components/widgets/AgentStatusWidget.tsx`: `title` on the truncated last message; `src/components/Nav/Navbar.tsx`: the mobile controls row wraps; `src/app/dashboard/page.tsx`: `<main>` gained `relative`, className only). `widget-data-modes.md` re-verified: `<ActiveAgentProvider>` still wraps the dashboard content in `src/app/dashboard/page.tsx`, the navbar still mounts `AgentSwitcher`, `AddWidgetMenu`, `UserMenu` and `AddAgentModal`, the `agent-status` snapshot/proxy switch is unchanged; `auth-and-config-loading.md` re-verified: the `GET /api/auth` redirect to `/login` on the dashboard page is unchanged. No claim or citation needed a change; both docs re-stamped. Checked with `npx okf-kit check --require-anchors docs/okf`.
- 2026-11-24T06:06:48Z, status-dot state text and 24 px header targets (`DockerWidget.tsx` and `CronWidget.tsx`: the dot is `aria-hidden` and followed by an `sr-only` state text; `MemoryWidget.tsx`, `SessionLogWidget.tsx`, `LogTailWidget.tsx`: header selects and buttons gained `min-h-6`, the two icon buttons also `min-w-6`). `widget-data-modes.md` re-verified against HEAD and re-stamped: the change touches only markup classes and screen-reader text, no data source, snapshot/proxy switch or selection logic; the Log Tail source selector still offers `docker` only without a selected agent. All citations resolve. Checked with `npx okf-kit check --require-anchors docs/okf`.
- 2026-11-23T06:44:19Z, agent WebSocket heartbeat and caps plus the admin password byte limit (`src/lib/agent-ws-limits.ts`: a shared 30 s ping timer that terminates a socket without a pong, caps of 128 authenticated sockets, 16 per client key and an idempotent `guard.authenticated()`; `src/lib/agent-registry.ts`: 256 entries, `register()` returns a boolean and never refuses an existing `agentId`; `src/lib/agent-ws-handler.ts`: one authentication per socket, close 1013 on a cap, any non-true `register()` result is a refusal; `src/app/api/auth/change-password/route.ts`: at most 72 UTF-8 bytes; `package.json` changed only by dependency bumps, the `start` script on line 9 is unmoved). `agent-registry-lifecycle.md` and `auth-and-config-loading.md` re-verified against HEAD and re-stamped: the claims added in the change (heartbeat, caps, one authentication per socket, the replaced-socket close on the heartbeat tick, the removed "no server-side idle timeout" sentence, the 72-byte rule) hold; citations re-pointed with `okf-kit repoint` after a one-line comment change shifted `agent-ws-handler.ts` by one line, and the `auth_ok` range moved by hand to lines 213-231. Checked with `npx okf-kit check docs/okf`.
- 2026-11-22T10:54:26Z, #167 lifted the pending widget undo into a page-owned `usePendingUndo` hook (`src/app/dashboard/page.tsx`, `src/components/Grid/WidgetGrid.tsx`, new `src/components/Grid/usePendingUndo.ts`) and #166 added `src/middleware.ts`. `auth-and-config-loading.md` re-verified: the `GET /api/auth` redirect to `/login` is still on `src/app/dashboard/page.tsx` lines 36-38 and 42-44, and the `src/middleware.ts` sentence (sets only the per-request CSP and nonce, no authentication) matches the file; `widget-data-modes.md` re-verified: `<ActiveAgentProvider>` still wraps the dashboard content on line 169 of `src/app/dashboard/page.tsx`. No claim or citation needed a change; both docs re-stamped. Checked with `npx okf-kit check docs/okf`.
- 2026-11-21T10:23:02Z, per-request nonce CSP (new `src/middleware.ts` and `src/lib/csp.ts`; `next.config.mjs` keeps only the three static headers; `src/app/layout.tsx` sets the nonce on the theme script). `auth-and-config-loading.md` re-verified: the sentence that said there is no Next.js middleware was false and now says `src/middleware.ts` only sets the per-request Content-Security-Policy and nonce and does no authentication, with every API route handler still gating on `isAuthenticated()`; `src/middleware.ts` added to its sources; no other claim names the middleware or the CSP. Re-stamped. Checked with `npx okf-kit check docs/okf`.
- 2026-11-18T06:55:21Z, `npm start` production default and compose changes (#160 `src/lib/env-bootstrap.ts` and the new `src/lib/node-env-default.ts`; #161 `package.json` moved `tsx` to devDependencies, the `start` script on line 9 is unchanged; #162 `docker-compose.yml` and `docker-compose.traefik.yml` gained `extra_hosts` and `cpus`, no cited line moved). `auth-and-config-loading.md` re-verified (the `NODE_ENV` default and its call site in `env-bootstrap.ts:17`, the `npm start` script, the compose `environment:`/`env_file:` ranges, `TRUSTED_PROXY_HOPS=1`) and re-stamped; one citation re-pointed: `loadEnvConfig(dir, dev)` is now on `src/lib/env-bootstrap.ts` line 11 (was 12). Checked with `okf-kit check docs/okf`.

- 2026-11-17T14:32:48Z, release cut 0.5.0 changed only the `version` field on line 3 of `package.json` (no line shift). `auth-and-config-loading.md` re-verified (the cited scripts block still names `node dist/server.js` as the start command on line 9, inside the cited range 7-9) and re-stamped. Checked with `okf-kit check docs/okf`.
- 2026-11-17T06:40:00Z, constant-time static agent token compare and security response headers (#154 `agent-ws-handler.ts`: the static `AGENT_TOKENS` match is now `matchesStaticToken`, a `safeEqual` compare against every token with the verdicts combined after the loop, and `next.config.mjs` gained response headers, which no bundle doc cites; #155 install snippet and README agent section pass the token as `CLAWD_AGENT_TOKEN`, which no bundle doc cites). `agent-registry-lifecycle.md` and `auth-and-config-loading.md` re-verified against HEAD and re-stamped: all cited `agent-ws-handler.ts` ranges are unmoved (the added `safeEqual` import replaced a blank line, so no line shifted), the handshake order, refusal and binding text hold, and the `package.json:7-9` start script citation is unmoved after the dependency bumps. Corrected: step 5 of `agent-registry-lifecycle.md` said static tokens are matched by exact string match, it now says a constant-time compare against every token (cited `agent-ws-handler.ts:251-258`). Checked with `npx okf-kit check docs/okf` and a read of each cited range.
- 2026-11-13T10:12:12Z, persisted-token handshake refused retryably on an unusable token store (#150 `agent-ws-handler.ts`: a `tokens.json` that exists but cannot be read or parsed, on the first read and on the re-read after the bcrypt match, now closes with 1013 and no `auth_error`, like the static-token path; #151 widget grid keyboard move and resize in `src/components/Grid/**`, `src/lib/grid-keyboard.ts` and `KeyboardShortcuts.tsx`, which no bundle doc cites). `agent-registry-lifecycle.md` and `auth-and-config-loading.md` re-verified against HEAD and re-stamped: the retryable refusal text (close 1013, no `auth_error`, log line carries only the error message), the static-token and re-read refusals, the handshake budget text, and the `agent-ws-handler.ts` citations (lines 80-82, 90-95, 101-132, 155, 165, 166, 170, 176, 187, 194-205, 208-224, 216, 216-220, 234) all hold; the claims and re-pointed citations were already updated in #150 and no further claim was false. `widget-data-modes.md` cites none of the #151 sources and was not touched. Checked with `npx okf-kit check docs/okf` and a read of each cited range.
- 2026-11-12T12:36:23Z, static-token binding guard, replaced-socket guard and dashboard lock mode (#146 `agent-ws-handler.ts` static branch: a static `AGENT_TOKENS` token cannot claim an agentId bound to a persisted token, a broken store refuses it retryably with close 1013; #147 `agent-registry.ts` `update(ws, agentId, snapshot)` ignores a replaced socket and the handler closes it with 4000 on its next snapshot; #148 `src/app/dashboard/page.tsx` starts with `editMode` false and `src/components/Grid/**` gained the undo notice and layout snapshot restore). `agent-registry-lifecycle.md`, `auth-and-config-loading.md` and `widget-data-modes.md` re-verified against HEAD and re-stamped: the handshake order, limits and fail-closed paths, the binding section, the newest-connection and replaced-socket text, the eviction rules, the `AGENT_TOKENS` and `AGENT_TTL_MS` module-level reads and the dashboard page auth-redirect and `ActiveAgentProvider` citations (lines 31-33, 37-39, 145) all hold. Corrected: in `agent-registry-lifecycle.md` the static-match citation now spans the whole block (`agent-ws-handler.ts:97-128`), the stale-socket comment citation covers the added sentence (`agent-registry.ts:70-75`) and the replaced-socket close citation spans the `update` check through the close (`agent-ws-handler.ts:208-212`); in `auth-and-config-loading.md` the claim that a throwing token-store read is always answered like an invalid token now names the static-token exception (close 1013, no `auth_error`). Checked with `okf-kit check --require-anchors docs/okf` and a read of each cited range.
- 2026-11-12T08:46:57Z, agent token binding, WebSocket pre-authentication limits and config changes (#140 `agent-ws-handler.ts` binding block, `TokenEntry.agentId` in `data-store.ts` and the `agentId` field of the settings tokens route; #141 compose `PORT` and `HOSTNAME` pins; #142 `DEFAULT_GATEWAY_URL` resolved when `gateway.ts` loads, now also used by the stream/logs route, and the Dockerfile `npm prune`; #143 `AGENT_TTL_MS` parsing in `agent-registry.ts`; #144 `agent-ws-limits.ts`, `server.ts` and the handler). `agent-registry-lifecycle.md`, `auth-and-config-loading.md` and `widget-data-modes.md` re-verified against HEAD and re-stamped: the pre-authentication limits (32 sockets, 4 per key, 16 per /48, 10 s deadline, 8 KiB frame, 1 MiB server cap, 10 handshakes per 15 minutes), the first-use token binding and its fail-closed paths, the `AGENT_TTL_MS` fallback, the default gateway URL precedence and its single resolution at load, the compose `env_file` and `CLAWD_MONITOR_DATA_DIR` ranges, the Dockerfile `/data` and COPY ranges, and the `gateway.ts` and stream/logs citations all hold. No claim was false. Citations corrected in `agent-registry-lifecycle.md`: the `needsBinding` citation now points at the fail-closed branch (line 130 of the handler), the invalid-format, `tokenValid` and token-store-failure ranges end on the line that holds their anchor (lines 41, 79-84 and 70-73), and the settings tokens citation is anchored on `stored.map` (line 24 of that route); in `auth-and-config-loading.md` the change-password limiter citation is the single line 62. Checked with `okf-kit check --json --require-anchors docs/okf` and a read of each cited range.
- 2026-11-12T07:07:06Z, re-stamp of `auth-and-config-loading.md` after `package.json` gained scoped minimatch 11.0.4 overrides (#138, dev toolchain). The cited `package.json:7-9#"node dist/server.js"` (start script) is unmoved.
- 2026-11-11T07:13:36Z, accessibility and readable-error changes to the navbar and widgets (#135, #136: `Navbar.tsx` gained `aria-pressed`, a labelled column group and the "Edit layout" label; `AgentStatusWidget.tsx` and `CronWidget.tsx` show a "Gateway request failed." line above the error text; `MetricsWidget.tsx` paints the sparkline through `currentColor`, darker light-mode bar fills, and gained four comment lines). `widget-data-modes.md` re-verified and re-stamped: the navbar still mounts `AgentSwitcher`, `AddWidgetMenu`, `UserMenu` and `AddAgentModal` (import citation `Navbar.tsx:4-7` holds), the `agent-status` and `cron` snapshot/proxy switches are unchanged (`AgentStatusWidget.tsx:53-54`, `CronWidget.tsx:49-50`), and the metrics snapshot and SSE sources are unchanged; the two `MetricsWidget.tsx` citations moved by four lines and were re-pointed (snapshot URL to `70-71`, `new EventSource('/api/stream/metrics')` to `98-99`). Checked with `okf-kit check docs/okf` and a read of each cited range.
- 2026-11-04T08:08:51Z, known-good login keys under saturation (`src/lib/login-rate-limit.ts` known-good set and reserved bucket, `src/app/api/auth/route.ts` `recordSuccess` after a verified login). `auth-and-config-loading.md` re-verified and re-stamped: the Login rate limit section (64 keys, 14 days since the last success, success-only writer, 1 attempt per 10 s per known key and 1 per 2 s across known keys, own lockout still applies, accepted limits) and every re-pointed `login-rate-limit.ts` and `route.ts` anchor checked against HEAD (two independent reviews); the other sources it lists (`server.ts`, `client-ip.ts`, `secure-compare.ts`, `change-password/route.ts`, `docker-compose.traefik.yml`) are unchanged by this change, claims re-read. Checks: `npx okf-kit check docs/okf`.
- 2026-11-04T06:17:36Z, merged master (plain compose project name and localhost bind) into the login rate-limit branch. `auth-and-config-loading.md` re-verified: env_file citations are `docker-compose.yml:16-24` and `docker-compose.traefik.yml:6-21` (the Traefik file now also sets `TRUSTED_PROXY_HOPS=1`), `CLAWD_MONITOR_DATA_DIR=/data` stays at `docker-compose.yml:18`; re-stamped.
- 2026-11-04T05:44:46Z, login limiter review fixes. `auth-and-config-loading.md` re-verified and re-stamped: a limiter table full of locked-out clients now routes untracked requests through a shared overflow bucket (one attempt per second, otherwise 429 with `Retry-After: 1`) instead of admitting them; an IPv6 client also counts against its /48 (budget 50, charged only when both budgets have room); `POST /api/auth/change-password` compares with `safeEqual` and sits behind its own limiter instance; `server.ts` wraps its request listener in `withPeerAddress`; the hops rule is "at least N entries, only the last N count". The change-password paragraph moved back under the password precedence text and the "Login rate limit" section was rewritten, with every citation re-pointed. `agent-registry-lifecycle.md` re-verified and re-stamped: its `nextServer.emit` citation moved to `server.ts:62`, claims unchanged. Checked with `okf-kit check docs/okf` and a read of each cited range.
- 2026-11-04T05:25:45Z, login rate limit and constant-time plain-password compare. `auth-and-config-loading.md` re-verified and re-stamped: `POST /api/auth` now picks the password source first, asks the in-memory limiter (5 attempts per client per 15 minutes, 429 with `Retry-After` and no password check once used up, reset on success), and compares `ADMIN_PASSWORD` with `safeEqual`; the client key comes from `server.ts` stamping the socket peer into `x-clawd-peer-addr` and from `TRUSTED_PROXY_HOPS` (new section "Login rate limit", new sources `client-ip.ts`, `login-rate-limit.ts`, `secure-compare.ts`, and `docker-compose.traefik.yml` sets `TRUSTED_PROXY_HOPS=1`). The `server.ts` and `route.ts` citations moved (imports and the handler gained lines) and were re-pointed; the env_file range is now `docker-compose.traefik.yml:6-21`. `agent-registry-lifecycle.md` re-verified and re-stamped: only its two `server.ts` citations moved (`httpServer: nextServer` to line 36, the dev upgrade replay `nextServer.emit` to line 60); its claims are unchanged. Checked with `okf-kit check docs/okf` and a read of each cited range.
- 2026-11-04T05:27:27Z, `docker-compose.yml` gained a top-level `name: clawd-monitor-local` and binds port 3000 on 127.0.0.1. `auth-and-config-loading.md` re-verified: the env_file block is now cited as `docker-compose.yml:16-24` and `CLAWD_MONITOR_DATA_DIR=/data` as line 18 (both claims unchanged); the Dockerfile citations (44, 47-52) still hold; re-stamped.
- 2026-11-03T14:53:38Z, Dockerfile runner stage now derives the Docker apt codename from `/etc/os-release` (four added lines before `USER`). `auth-and-config-loading.md` re-verified: the /data ownership step is now cited as `Dockerfile:44` and the runtime-stage COPY list as `Dockerfile:47-52`, both claims unchanged; re-stamped. The earlier `package.json` overrides change touches no claim either.
- 2026-11-02T09:01:41Z, `package.json` has its `overrides` entry for a direct dependency switched to the `"$pkg"` reference. Re-verified `auth-and-config-loading.md`: no claim depends on the changed lines.
- 2026-11-01T17:01:48Z, release cut 0.4.0 changed only the `version` field on line 3 of `package.json` (no line shift). `auth-and-config-loading.md` re-verified (the cited scripts block still names `node dist/server.js` as the start command on line 9, inside the cited range 7-9) and re-stamped. Checked with `okf-kit check docs/okf`.
- 2026-10-30T21:43:40Z, ESLint 10 move: `auth-and-config-loading.md` re-verified after the `package.json` change (devDependencies and the `lint` script only): `package.json:7-9` still holds the `start` script `node dist/server.js`; re-stamped. `widget-data-modes.md` re-verified after the `SessionLogWidget.tsx` change (default session selection moved from an effect into render): the session-log row's citations moved by one line (`recentMessages` 64 to 65, the empty-state text 71-74 to 72-75), the widget still reads `recentMessages` of the selected session from the snapshot; re-pointed and re-stamped.
- 2026-10-27T07:19:54Z, `auth-and-config-loading.md` re-stamped after merging the atomic data store change into the /data ownership branch: the data store paragraph is the one re-verified below, prefixed by the /data ownership sentence, now worded for Docker's copy-into-empty-volume rule (a volume with files and a bind mount keep their owner); the `Dockerfile:40` and `Dockerfile:43-48` citations still hold.
- 2026-10-27T07:12:31Z, /data ownership and Docker socket group: `auth-and-config-loading.md` re-verified and
  re-stamped. The Dockerfile gained a `RUN mkdir -p /data && chown nextjs:nodejs /data` step before
  `USER` (new sentence in the doc, citation `Dockerfile:40`; the `COPY --chown` citation moved to
  `Dockerfile:43-48`), and `docker-compose.traefik.yml` gained `group_add` after `logging`, below the
  cited `env_file:` range 6-15, which is unchanged. `docker-compose.yml` is unchanged in this change
  (its newer commit time comes from the earlier healthcheck commit; cited ranges 11-19 and 13 still
  hold). The claims about env loading and `CLAWD_MONITOR_DATA_DIR=/data` are unchanged.
- 2026-10-27T07:04:28Z, `auth-and-config-loading.md` re-stamped after merging the compose healthcheck, memory limit and log rotation change into the data store branch: the compose claims and cited ranges were re-verified for that change in the entry below and are unchanged by the merge; the data store claims are as re-verified above.
- 2026-10-27T06:55:27Z, auth-and-config-loading and agent-registry-lifecycle re-verified and re-stamped after the data
  store changed again. The temp file of a write is named with random bytes (not pid and counter)
  and an existing name is skipped, never written to or deleted; `readTokens` requires every entry
  to be an object with string `id`, `name`, `tokenHash` and `createdAt`, and
  `readPasswordConfig` requires `hash` to be absent or a non-empty string, so the handshake
  rejects a list with a `null` entry instead of throwing. The stray-temp name and the wrong-shape
  claims were updated and the citations of the moved `data-store.ts` lines were re-pointed.
  Checked with `git diff c813c356..HEAD` on those files.
- 2026-10-27T06:44:23Z, auth-and-config-loading and agent-registry-lifecycle re-verified and re-stamped after
  the data store changed. `writeDataFile` replaces files through a same-directory temp file
  (fsync, rename, always mode 0600); `readDataFile` returns the default only for a missing file
  and throws `DataFileError` for an empty, unparseable, wrong-shaped or unreadable one, which the
  token and password routes turn into a logged 500 and the agent handshake into a rejection with
  the reason in the log. The "existing file keeps its permissions" and "corrupt reads as empty"
  claims were replaced, and the citations of the moved lines in `data-store.ts` and the three
  routes were re-pointed. Checked with `git diff 23eedfae..HEAD` on those files.
- 2026-10-27T06:48:42Z, compose healthcheck, memory limit and log rotation: `auth-and-config-loading.md`
  re-verified and re-stamped. Both compose files gained `healthcheck`, `mem_limit` and `logging`
  after `restart: unless-stopped`, below every line the doc cites; the cited ranges
  (`docker-compose.yml:11-19`, `docker-compose.traefik.yml:6-15`, `docker-compose.yml:13`) and the
  claims they carry (`environment:` and `env_file:` reach `process.env`, `CLAWD_MONITOR_DATA_DIR=/data`
  set in both) are unchanged.
- 2026-10-26T13:17:53Z, agent logs `system` source never spawns: `widget-data-modes.md` and
  `agent-registry-lifecycle.md` re-verified and re-stamped. The agent route answers
  `system` with two info lines for every agent and imports no `child_process`; the
  widget offers only OpenClaw while an agent is selected. The route citations
  (body cancel, gateway fetch) were re-pointed to the shifted lines. The other widget files newer
  than the previous stamp only changed colour classes in place (light-mode contrast,
  `git show 8380b49`); their polling and data-mode claims are unchanged.
- 2026-10-26T13:15:50Z, auth-and-config-loading re-verified and re-stamped after `package.json`
  gained `js-yaml` as a root devDependency for the relay-config CI guard. No
  script, env loading or auth dependency changed; the doc's claims are unchanged.
- 2026-10-26T09:24:32Z, widget-data-modes re-verified and re-stamped after the light-scheme
  contrast follow-up. `HeartbeatWidget.tsx`, `LogTailWidget.tsx`,
  `MetricsWidget.tsx`, `ServiceHealthWidget.tsx` and `AgentListWidget.tsx`
  only changed colour classes in place (`green-700`, `yellow-800`, `red-700`
  text, a light colour pair for the log tail badge, `zinc-600` row text); no
  line moved, the polling and data-mode claims of the doc are unchanged.
  Checked with `git diff 43d9cec..HEAD` on those files.
- 2026-10-26T09:05:52Z, widget-data-modes re-verified and re-stamped after the contrast sweep
  follow-up. `HeartbeatWidget.tsx`, `MemoryWidget.tsx`, `LogTailWidget.tsx`
  and `SessionLogWidget.tsx` only gained or changed colour classes in place
  (dark text pair, dark hover colour, `red-600` error text); no line moved,
  the polling and data-mode claims of the doc are unchanged. Checked with
  `git diff e47b688..HEAD` on the four files.
- 2026-10-26T08:52:48Z, auth-and-config-loading, widget-data-modes and agent-registry-lifecycle
  re-verified and re-stamped after the contrast and icon-button change.
  The edits to `dashboard/page.tsx`, `AgentSwitcher.tsx`, `Navbar.tsx` and
  the widget files swap colour classes, add `aria-*` attributes and wrap
  glyphs in spans in place, and move the shortcut hint into the page flow;
  no line count changed, the cited `router.replace` lines, the
  `<ActiveAgentProvider>` line, the AgentSwitcher storage and `DELETE`
  lines and the Navbar imports (4-7) are where the docs cite them, the
  offline-only remove button still sends `DELETE`, and the navbar still
  mounts `AgentSwitcher`, `AddWidgetMenu` and `UserMenu`. Checked with
  `okf-kit check docs/okf`: clean.

- 2026-10-26T08:36:30Z, auth-and-config-loading, widget-data-modes and agent-registry-lifecycle
  re-verified and re-stamped after merging the dashboard layout change into
  the accessibility branch. In `src/app/dashboard/page.tsx` the `main`
  landmark and the moved shortcut hint add one line before
  `<ActiveAgentProvider>`, so that citation in widget-data-modes now reads
  line 145; the `router.replace('/login')` citations (31-33, 37-39) and the
  AgentSwitcher citations did not move. `Navbar.tsx` still mounts
  `AgentSwitcher`, `AddWidgetMenu` and `UserMenu`. Checked with
  `okf-kit check docs/okf`.
- 2026-10-26T08:35:46Z, widget-data-modes, agent-registry-lifecycle and auth-and-config-loading
  re-verified and re-stamped after a follow-up to the accessibility change:
  `src/components/Nav/AgentSwitcher.tsx` now moves keyboard focus to the
  nearest remaining menu item after an offline agent is removed (or to the
  trigger when the removed agent was the selected one). Checked against the
  code: the remove button still sends `DELETE` and drops the entry on 404 or
  success only, the selection is still persisted through `select()`, and the
  `localStorage` citations (`:48-50`, `:54-56`) did not move. The `DELETE`
  citation in agent-registry-lifecycle moved from `:64-65` to `:78-79` and
  was re-pointed. widget-data-modes cites no changed line;
  auth-and-config-loading does not depend on the file. Checked with
  `okf-kit check docs/okf`.
- 2026-10-26T08:27:20Z, widget-data-modes, agent-registry-lifecycle and auth-and-config-loading
  re-verified and re-stamped after an accessibility change to
  `src/app/dashboard/page.tsx`, `src/components/Nav/AgentSwitcher.tsx` and the
  scrollable widget lists (a `ScrollRegion` wrapper, an `aria-label` on the
  selects, a `main` landmark with a hidden h1, menu roles and keyboard
  handling). Checked against the code: which data each widget reads, the
  agent selection held in `ActiveAgentProvider` and persisted by
  `AgentSwitcher`, the offline-agent remove button sending `DELETE`, and the
  auth check in `dashboard/page.tsx` are unchanged. The `file:line`
  citations into the changed files moved by one to a dozen lines and were
  re-pointed (the `<ActiveAgentProvider>` citation in widget-data-modes was
  already off before this change). auth-and-config-loading cites only the
  auth-check lines of the dashboard page, which still match. Checked with
  `okf-kit check docs/okf`.
- 2026-10-26T08:27:00Z, auth-and-config-loading and widget-data-modes re-verified and
  re-stamped after "Reset layout" gained a confirmation prompt in
  `src/app/dashboard/page.tsx` (two added lines shift later lines). The
  `router.replace('/login')` citations now read 31-33 and 37-39 and the
  `ActiveAgentProvider` citation reads line 144; nothing else the docs state
  about the page changed. Checked with `okf-kit check docs/okf`.
- 2026-10-26T08:19:19Z, auth-and-config-loading and widget-data-modes re-verified and
  re-stamped after the dashboard layout change. `src/app/dashboard/page.tsx`
  now stores widget layouts per breakpoint through `src/lib/layout-storage.ts`
  and `Navbar.tsx` gets a "Reset layout" button; the cited `router.replace`
  lines (28-32, 36-38) and the Navbar imports (4-7) are unchanged, the
  navbar still mounts `AgentSwitcher`, `AddWidgetMenu`, `UserMenu` and
  `AddAgentModal`, and the `ActiveAgentProvider` citation was re-pointed
  from line 159 to 142. `addWidgetToStorage` now also takes the shown default layout as fallback. Checked with `okf-kit check docs/okf`.
- 2026-10-25T08:26:51Z, release cut 0.3.0 changed only the `version` field on line 3 of
  `package.json` (no line shift). auth-and-config-loading re-verified (the cited
  scripts block still names `node dist/server.js` as the start command) and
  re-stamped. Checked with `okf-kit check docs/okf`.
- 2026-10-23T12:02:22Z, agent-registry-lifecycle, auth-and-config-loading and
  widget-data-modes re-verified and re-stamped against the sources. Checked
  against the code: `pinnedFetch` now sends the request through undici's
  fetch over an undici Agent whose connector uses the pinned lookup (host
  resolved once, any non-public answer rejects the request, connection only
  to the checked addresses, redirects not followed), with the Agent's
  connect, headers and body limits (10 s, 300 s, 300 s); the proxy routes,
  both log routes and `gatewayJson` cancel the body of a non-OK answer they
  do not read; `undici` is a new dependency in `package.json`, whose
  scripts are unchanged. widget-data-modes: the `pinned-fetch.ts`, memory
  route and stream logs route citations were re-pointed to the current
  lines, and the body cancel is cited in the no-agent section and both log
  route paragraphs (the agent route citations, bracketed path, checked by
  hand). agent-registry-lifecycle and auth-and-config-loading only had
  sources changed; their claims and citations still hold.
- 2026-10-23T11:07:01Z, auth-and-config-loading and widget-data-modes re-verified and
  re-stamped against the sources. Checked against the code: `gatewayFetch`
  requires a `urlSource` ('operator' or 'remote') whenever a `gatewayUrl` is
  passed, the proxy routes and the stream logs route pass 'operator' and the
  agent logs route still uses only `remoteGatewayFetch`; the pinned request is
  bounded in time (10 s connect, 300 s headers, 300 s body idle) and rejects a
  status outside 200-599 instead of hanging. The citations into `gateway.ts`,
  `pinned-fetch.ts` and the stream logs route were re-pointed to the current
  lines; auth-and-config-loading only had its sources changed, its citations
  are unaffected.
- 2026-10-23T10:09:49Z, agent-registry-lifecycle, auth-and-config-loading and
  widget-data-modes re-verified and re-stamped against the sources. Checked
  against the code: the agent logs route fetches the agent-reported
  `gatewayUrl` only through `remoteGatewayFetch` (full URL rule with a port
  check, no default-gateway exception, host resolved once and the connection
  pinned to the checked addresses, redirects not followed), answers its
  `docker` source with two informational lines without starting `docker`, and
  answers 400 for a `source` outside `openclaw`, `docker` and `system`; the
  stream logs route sends the gateway fetch through `gatewayFetch` and the
  same 400 rule. The citations into `gateway.ts` and both log routes were
  re-pointed to the current lines; the agent route citations (bracketed path,
  which the checker does not resolve) were checked by hand against the file.
- 2026-10-23T05:16:15Z, agent-registry-lifecycle, auth-and-config-loading and
  widget-data-modes re-verified and re-stamped against the sources. Checked
  against the code: `assertGatewayUrlAllowed` takes an optional
  `{ trustDefault }` (default true, the existing callers unchanged); the agent
  logs route passes `{ trustDefault: false }`, so an agent-reported URL equal
  to the default gateway URL gets the same https, allowlist and private-range
  check as any other (the docs now say so); the `gateway.ts` citations in
  widget-data-modes moved with the new lines, the `route.ts` citations moved by
  the added comment. auth-and-config-loading only had its source changed, its
  citations are unaffected.
- 2026-10-23T05:16:15Z, agent-registry-lifecycle, auth-and-config-loading and
  widget-data-modes re-verified and re-stamped against the sources. Checked
  against the code: the agent logs route runs `assertGatewayUrlAllowed` on the
  agent-reported `gatewayUrl` before fetching and sets `redirect: 'manual'`
  (a rejected URL ends in the same two "not available" lines), the handshake
  still stores any URL (step 5 of the registry doc now says so); both docker
  log routes answer 400 for an invalid container name and pass `--` before the
  name; the GitHub route reads `GITHUB_TOKEN` and `GITHUB_REPOS` only and
  skips entries that are not `owner/repo`. Citations into the three route
  files were re-pointed to the current lines and the github-prs and Log tail
  sections of widget-data-modes were updated.

- 2026-10-23T05:11:30Z, agent-registry-lifecycle and auth-and-config-loading re-verified and
  re-stamped after the upgrade routing moved out of `server.ts`. Checked
  against the code: the real server has one `upgrade` listener
  (`src/lib/ws-upgrade.ts`, now a source of the registry doc) and Next gets
  a separate never-listening server via `httpServer`, so agent upgrades no
  longer fail after the first HTTP request; other upgrades are destroyed in
  production and replayed on Next's server in development. The `next(...)`
  call citation in the config doc was re-pointed. Other citations into
  `server.ts` (the import of the router shifted the startup-check lines by
  one) were re-pointed.
- 2026-10-23T04:59:17Z, auth-and-config-loading re-verified and re-stamped after the `next` and `@next/env` dependency lines of `package.json` moved from 15.5.27 to 15.5.28. The doc's only `package.json` citation is the `start` script (`package.json:7-9`), which did not move, and its `@next/env` statements describe behaviour, not a version; claims unchanged.
- 2026-10-21T06:28:30Z, agent-registry-lifecycle, auth-and-config-loading and
  widget-data-modes re-verified and re-stamped against the sources. Checked
  against the code: the shared invalid-token branch of
  `src/lib/agent-ws-handler.ts` closes with 1008, also after a failed token
  re-read; a throwing token-store read at the first lookup answers
  `auth_error` and closes with 1008 with a warning that carries only the
  error message (added to step 4 of the registry doc); the Docker proxy
  route passes `--type container` to its one batched `docker inspect`. All
  citations into `agent-ws-handler.ts` were re-pointed to the current lines
  (the token check, the `auth_ok` reply, the snapshot and ping handling, the
  `lastUsedAt` stamp, the close handler); the claims of the other two docs
  are unaffected. `okf-kit check docs/okf`: no citation or future-dated
  findings.
- 2026-10-16T12:38:23Z, agent-registry-lifecycle, auth-and-config-loading and
  widget-data-modes re-stamped after the Tailwind CSS 4 migration: their
  sources `src/app/dashboard/page.tsx` and `src/components/Nav/AgentSwitcher.tsx`
  changed only in class names, and `package.json` only in its Tailwind
  devDependencies; the claims are unaffected.
- 2026-10-15T11:55:56Z, agent-registry-lifecycle, auth-and-config-loading and
  widget-data-modes re-verified after the review follow-ups. The handshake
  now fails closed when the fresh token re-read throws (only the write stays
  best effort), and the GitHub route remembers a passed commit per
  repository for five minutes instead of indefinitely. Citations in
  `agent-ws-handler.ts` and the GitHub route re-pointed.
  `okf-kit check --require-anchors docs/okf`: no citation findings.

- 2026-10-15T11:45:42Z, agent-registry-lifecycle, auth-and-config-loading and
  widget-data-modes re-verified after the handshake and proxy follow-ups.
  agent-registry-lifecycle: the `lastUsedAt` stamp re-reads `tokens.json` and
  patches only the matched id, and a token revoked during the bcrypt
  comparison is rejected; citations in `agent-ws-handler.ts` re-pointed.
  auth-and-config-loading: the `$`-expansion caveat for a key set in both the
  process environment and a file. widget-data-modes: GitHub route citations
  re-pointed. `okf-kit check --require-anchors docs/okf`: clean.

- 2026-10-15T11:34:28Z, agent-registry-lifecycle, auth-and-config-loading and
  widget-data-modes re-verified against the sources after the UI-action and
  env-loading change. agent-registry-lifecycle: `DELETE /api/agents/<id>`
  now exists and `lastUsedAt` is written on a persisted-token handshake, the
  session-log route is gone. auth-and-config-loading: `server.ts` loads the
  `.env` files first through `src/lib/env-bootstrap.ts`, so the old
  "invisible to the server graph" cases no longer apply, and `plaintext` is
  gone from `PasswordConfig`. widget-data-modes: `InstanceSwitcher` is
  removed, the health and GitHub widgets read `SERVICE_HEALTH_URLS` and
  `GITHUB_REPOS`. `okf-kit check --require-anchors docs/okf`: clean.

- 2026-10-12T10:03:11Z, widget-data-modes re-verified against
  `src/app/api/proxy/docker/route.ts` after the proxy started reading the
  restart count from a batched `docker inspect`: the `docker` row names the
  inspect call and the route citation moved to the `docker ps -a` lines.
  `okf-kit check --json --require-anchors docs/okf`: clean.

- 2026-10-11T16:21:35Z, auth-and-config-loading and widget-data-modes
  re-verified against the sources at master `09eafa7`.
  auth-and-config-loading: the unauthenticated `/api/auth` handlers are
  listed, the dashboard redirect cites both branches,
  `ALLOWED_GATEWAY_HOSTS` joins the route-graph-only variables, the data
  files are described as created with `0o600`, and the change-password
  `admin` fallback is limited to development. widget-data-modes: the
  further per-widget sources are named, the default-gateway sentence is
  limited to the widgets' requests, and the navbar component list includes
  `AddAgentModal`. `okf-kit check --json --require-anchors docs/okf`: clean.

- 2026-10-11T15:44:16Z, widget-data-modes and agent-registry-lifecycle
  re-verified against the sources at master `09eafa7`. widget-data-modes:
  the no-agent section now says `InstanceSwitcher` is not rendered
  (sources gain `InstanceSwitcher.tsx` and `Navbar.tsx`).
  `okf-kit check --json --require-anchors docs/okf`: clean.
- 2026-10-11T12:42:59Z, bundle introduced with three docs verified
  against the sources at master `09eafa7`: agent-registry-lifecycle
  (invariant), auth-and-config-loading (module), widget-data-modes
  (module). No benchmark doc. Warn-only CI added in
  `.github/workflows/okf-staleness.yml` (okf-kit 0.16.0 pin, `master`
  branch filter). `okf-kit check --json --require-anchors docs/okf`: clean.
  Citations the tool does not parse (`.tsx`, `Dockerfile`, bracketed route
  paths) were checked by hand for file, range, and an anchor that occurs
  once, on the range's last content line.
