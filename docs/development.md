# Development

## Setup

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Agent tokens and a changed admin password are written to
`CLAWD_MONITOR_DATA_DIR` (default `/data`), which is usually not writable on a
dev machine. Set a writable directory in `.env.local` or in the shell, for
example `CLAWD_MONITOR_DATA_DIR=/path/to/writable/dir npm run dev`. If you use
a directory inside the repository, add it to `.gitignore`. The custom server
loads `.env.local` before it reads `CLAWD_MONITOR_DATA_DIR`, `AGENT_TOKENS` and
`AGENT_TTL_MS`; a value already in the shell environment wins (see
[configuration.md](configuration.md)).

Without `ADMIN_PASSWORD` or `ADMIN_PASSWORD_HASH`, dev mode accepts the
password `admin`; without `JWT_SECRET` it signs sessions with a fixed
development secret. Do not expose a dev server.

## npm scripts

| Script | Purpose |
|--------|---------|
| `npm run dev` | Start the dev server (`tsx server.ts`) |
| `npm run build` | Production build (`next build` + server TypeScript compile) |
| `npm start` | Run the production build (`node dist/server.js`) in production mode: `NODE_ENV` defaults to `production` unless you set it; use `npm run dev` for development |
| `npm run lint` | `eslint .` (flat config, `eslint.config.mjs`) |
| `npm run type-check` | `tsc --noEmit` |
| `npm run type-check:tests` | Type-check the test files (`tsc --noEmit -p tsconfig.test.json`) |
| `npm test` | Run the test suite once (`vitest run`) |
| `npm run test:watch` | Run tests in watch mode |
| `npm run test:coverage` | Run tests with coverage |

## Make targets

Thin wrappers around the npm scripts and Docker, for convenience:

```bash
make install       # Install dependencies
make dev           # Start dev server
make build         # Production build
make test          # Run the test suite
make typecheck     # TypeScript type check
make docker-build  # Build Docker image
make docker-up     # Start the local plain-HTTP stack (project clawd-monitor-local)
make docker-down   # Stop that stack
make clean         # Remove node_modules, dist and .next
```

`docker-compose.yml` declares its data volume `clawd_monitor_data` with
`external: true`, so on a machine that has never run the stack `make docker-up`
fails until the volume exists: create it once with
`docker volume create clawd_monitor_data` (README quick start). The target
itself creates nothing and does not change that.

A stack started earlier with a bare `docker compose up -d` (before
`docker-compose.yml` carried `name: clawd-monitor-local`) runs under the
directory's project name `clawd-monitor`; stop it once with
`docker compose -p clawd-monitor down` before the first `make docker-up`, or the
two compete for port 3000. Only on a developer machine: on the production server `clawd-monitor` is the production project, so never run `docker compose -p clawd-monitor down` there. Now that the file has its own project name, a bare
`docker compose` here follows that name and no longer reaches the production
containers, which run under `clawd-monitor` from `docker-compose.traefik.yml`.
The plain stack publishes `127.0.0.1:3000` only, so it serves the host it runs
on.

## CI

`.github/workflows/ci.yml` runs four jobs on every pull request and push to
`master`: `build`, `test`, `relay-config` and `docker-image`. `build` opens
with the font guard, which fails when any tracked source imports
`next/font/google` (fonts are vendored, see `src/fonts/README.md`), then
installs, type checks the app and the tests, lints and runs the production
build. `test` is the coverage run. `relay-config` runs
`scripts/relay-config.test.sh` against `.relay.yml`. `docker-image` builds the
production `Dockerfile` without pushing it, and then, in this order: a smoke
step that runs `docker --version` and `node` inside the image to prove the
runner stage has docker-ce-cli and Node 22, and looks the image over with
`command -v` so it fails when the runner still has a `curl` or a `gpg` (the
Dockerfile installs both only to fetch the docker repo key and purges them in
that same `RUN`); a step that starts the image detached the way
`docker-compose.yml` runs it (`NODE_ENV=production`, data directory `/data` on
a fresh volume, no docker socket, throwaway `JWT_SECRET` and `ADMIN_PASSWORD`
generated in the job), polls `GET /api/health` on loopback for up to 90 s and
fails on any status but 200, a body without `"status":"ok"` or a container that
exits first, printing `docker logs`; and a last step that runs
`mkdir -p .next/cache/images && test -w .next/cache/images` inside the image as
its own user, because `next start` writes the image optimization cache there
and a root-owned `.next` copy only shows up as an EACCES on `/_next/image`. The
container and volume are always removed. It catches a broken base tag or apt
step, a download or key tool left behind in the runner, and a file or runtime
module missing from the runner stage, before the deploy system builds the image
on the server.

## Pull requests

See [CONTRIBUTING.md](../CONTRIBUTING.md#pull-requests) for the PR checklist,
the project structure, and how to add a widget.
