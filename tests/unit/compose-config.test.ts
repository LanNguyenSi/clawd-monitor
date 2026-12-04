import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { spawn, spawnSync } from 'child_process'
import { createRequire } from 'module'
import { readFileSync } from 'fs'
import { createServer, type Server } from 'http'
import type { AddressInfo } from 'net'
import { resolve } from 'path'

// Guards the container settings of the two compose files and the Makefile
// docker targets: the healthcheck against /api/health (and that its command
// really exits 0 on a 2xx and 1 on everything else, including a hang), the
// memory limit, the CPU cap, the host.docker.internal alias, the log rotation,
// and that `make docker-up` / `make docker-down` can only ever address the
// plain local stack.

const ROOT = resolve(__dirname, '../..')
// js-yaml ships no types in this repo; a require keeps tsc quiet and returns any.
const yaml = createRequire(import.meta.url)('js-yaml') as { load: (s: string) => unknown }

interface Compose {
  services: {
    app: {
      healthcheck: {
        test: string[]
        interval: string
        timeout: string
        retries: number
        start_period: string
      }
      mem_limit: string
      cpus: string
      extra_hosts: string[]
      logging: unknown
      restart: string
      volumes?: string[]
      environment?: string[]
      group_add?: unknown[]
    }
  }
}

const COMPOSE_FILES = ['docker-compose.yml', 'docker-compose.traefik.yml'] as const

function loadCompose(file: string): Compose {
  return yaml.load(readFileSync(resolve(ROOT, file), 'utf8')) as Compose
}

describe.each(COMPOSE_FILES)('%s app service', (file) => {
  const app = loadCompose(file).services.app

  it('has a healthcheck that probes /api/health through node', () => {
    const hc = app.healthcheck
    expect(hc).toBeDefined()
    expect(hc.test[0]).toBe('CMD')
    expect(hc.test.slice(1, 3)).toEqual(['node', '-e'])
    expect(hc.test[3]).toContain('/api/health')
    // The probe has to give up before docker's own timeout, and a few failures
    // must pass before the container is marked unhealthy.
    expect(hc.interval).toBe('30s')
    expect(hc.timeout).toBe('5s')
    expect(hc.retries).toBe(3)
    expect(hc.start_period).toBe('20s')
  })

  it('limits memory to 512m', () => {
    expect(app.mem_limit).toBe('512m')
  })

  it('caps CPU at one core (valid on any host, higher counts can raise it)', () => {
    const cpus = Number(app.cpus)
    expect(Number.isNaN(cpus)).toBe(false)
    expect(cpus).toBeGreaterThan(0)
    expect(cpus).toBeLessThanOrEqual(1)
  })

  it('maps host.docker.internal to the host gateway for a gateway on the host', () => {
    expect(app.extra_hosts).toEqual(['host.docker.internal:host-gateway'])
  })

  it('rotates the json-file log: 10m, 3 files', () => {
    expect(app.logging).toEqual({
      driver: 'json-file',
      options: { 'max-size': '10m', 'max-file': '3' },
    })
  })

  it('keeps the restart policy next to the healthcheck', () => {
    expect(app.restart).toBe('unless-stopped')
  })
})

describe('the two compose files carry the same healthcheck command', () => {
  it('is one command in both', () => {
    const [a, b] = COMPOSE_FILES.map((f) => loadCompose(f).services.app.healthcheck.test)
    expect(a).toEqual(b)
  })
})

describe('the plain compose file is its own host-only project', () => {
  interface ComposeDoc {
    name?: string
    services?: Record<string, { ports?: unknown } | undefined>
  }
  const loadDoc = (file: string): ComposeDoc =>
    yaml.load(readFileSync(resolve(ROOT, file), 'utf8')) as ComposeDoc

  it('sets the top-level project name to the value the Makefile passes with -p', () => {
    // Without it a bare `docker compose up -d` or `down` in the server
    // directory takes the directory name clawd-monitor, which is what
    // production runs under, and so addresses the production containers.
    expect(loadDoc('docker-compose.yml').name).toBe('clawd-monitor-local')
  })

  it('does not name the traefik project (that would rename production and its volume)', () => {
    // Production runs docker-compose.traefik.yml with no project name, so it
    // is the directory name clawd-monitor and owns clawd-monitor_clawd_monitor_data.
    expect(loadDoc('docker-compose.traefik.yml').name).toBeUndefined()
  })

  it('binds every published port of the plain file to 127.0.0.1', () => {
    const ports = loadDoc('docker-compose.yml').services?.app?.ports
    expect(Array.isArray(ports)).toBe(true)
    expect((ports as unknown[]).length).toBeGreaterThan(0)
    // host:container is only two parts, so an unbound "3000:3000" fails here.
    for (const p of ports as unknown[]) {
      expect(typeof p).toBe('string')
      const parts = (p as string).split(':')
      expect(parts).toHaveLength(3)
      expect(parts[0]).toBe('127.0.0.1')
    }
  })
})

describe('.dockerignore keeps the tracked env templates', () => {
  // Read the way dockerignore does: blank lines and whole-line comments
  // dropped, the rest are directives in order, last match wins. A negation
  // written inside a comment is dropped here, so this is not a substring match.
  const rules = readFileSync(resolve(ROOT, '.dockerignore'), 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'))

  it('re-includes .env.runtime.example after the .env.* exclusion', () => {
    const exclude = rules.indexOf('.env.*')
    const include = rules.indexOf('!.env.runtime.example')
    expect(exclude).toBeGreaterThanOrEqual(0)
    expect(include).toBeGreaterThanOrEqual(0)
    expect(include).toBeGreaterThan(exclude)
  })
})

describe('healthcheck command behaviour', () => {
  const script: string = loadCompose('docker-compose.traefik.yml').services.app.healthcheck.test[3]
  let ok: Server
  let bad: Server
  let missing: Server
  let hang: Server
  let closed: Server
  const port = (s: Server) => (s.address() as AddressInfo).port
  let closedPort = 0

  function listen(handler: Parameters<typeof createServer>[1]): Promise<Server> {
    return new Promise((res) => {
      const s = createServer(handler)
      s.listen(0, '127.0.0.1', () => res(s))
    })
  }

  beforeAll(async () => {
    ok = await listen((req, res) => {
      res.statusCode = req.url === '/api/health' ? 200 : 404
      res.end('{"status":"ok"}')
    })
    bad = await listen((_req, res) => {
      res.statusCode = 503
      res.end('down')
    })
    // A server without the route (a 4xx is not healthy either).
    missing = await listen((_req, res) => {
      res.statusCode = 404
      res.end('not found')
    })
    // Accepts the connection and never answers: a hung event loop.
    hang = await listen(() => {})
    closed = await listen(() => {})
    closedPort = port(closed)
    await new Promise<void>((r) => closed.close(() => r()))
  })

  afterAll(async () => {
    for (const s of [ok, bad, missing, hang]) {
      s.closeAllConnections()
      await new Promise<void>((r) => s.close(() => r()))
    }
  })

  function run(p: number): Promise<{ code: number | null; ms: number }> {
    return new Promise((res) => {
      const t0 = Date.now()
      const child = spawn(process.execPath, ['-e', script], {
        env: { ...process.env, PORT: String(p) },
        stdio: 'ignore',
        // Hard bound for a probe that never gives up; SIGKILL leaves nothing behind.
        timeout: 12000,
        killSignal: 'SIGKILL',
      })
      child.on('close', (code) => res({ code, ms: Date.now() - t0 }))
    })
  }

  it('exits 0 on a 200 from /api/health', async () => {
    expect((await run(port(ok))).code).toBe(0)
  })

  it('exits 1 on a non-2xx answer', async () => {
    expect((await run(port(bad))).code).toBe(1)
  })

  it('exits 1 on a 404 (a 4xx is not healthy)', async () => {
    expect((await run(port(missing))).code).toBe(1)
  })

  it('exits 1 when nothing listens', async () => {
    expect((await run(closedPort)).code).toBe(1)
  })

  it('exits 1 when the server accepts but never answers, within the docker timeout', async () => {
    const r = await run(port(hang))
    expect(r.code).toBe(1)
    // Docker kills the check after the 5s compose timeout; the probe has to
    // end itself earlier.
    expect(r.ms).toBeLessThan(5000)
  }, 15000)
})

describe('Makefile docker targets', () => {
  const lines = readFileSync(resolve(ROOT, 'Makefile'), 'utf8').split('\n')
  const code = lines.filter((l) => !l.trim().startsWith('#'))
  const def = code.find((l) => l.startsWith('COMPOSE_LOCAL'))

  it('define the compose command once, with the plain file and a fixed project name', () => {
    expect(def).toBeDefined()
    expect(def).toMatch(/\s-f docker-compose\.yml(\s|$)/)
    expect(def).toMatch(/\s-p clawd-monitor-local(\s|$)/)
    expect(def).not.toContain('traefik')
  })

  it('does not use the directory name as project (that is what production runs under)', () => {
    expect(def).not.toMatch(/\s-p clawd-monitor(\s|$)/)
  })

  it('never calls docker compose outside that variable', () => {
    const bare = code.filter((l) => l !== def && /docker[ -]compose/.test(l))
    expect(bare).toEqual([])
  })

  it('docker-up and docker-down go through the variable', () => {
    const recipe = (target: string) => {
      const i = code.findIndex((l) => l.startsWith(`${target}:`))
      return code[i + 1]
    }
    expect(recipe('docker-up')).toBe('\t$(COMPOSE_LOCAL) up -d')
    expect(recipe('docker-down')).toBe('\t$(COMPOSE_LOCAL) down')
  })
})

describe('Docker socket access for the non-root app user', () => {
  const traefik = loadCompose('docker-compose.traefik.yml').services.app
  const plain = loadCompose('docker-compose.yml').services.app
  const isSocketMount = (v: string) => v.startsWith('/var/run/docker.sock:')

  it('traefik compose adds the socket group, configurable through DOCKER_GID', () => {
    // Compose interpolates this to the string "988" unless DOCKER_GID is set
    // (in the shell or in .env); an empty DOCKER_GID falls back to 988 as well.
    expect(traefik.group_add).toEqual(['${DOCKER_GID:-988}'])
  })

  it('the group is never the literal root group', () => {
    for (const g of traefik.group_add ?? []) {
      expect(String(g)).not.toMatch(/^(0|root)$/)
    }
  })

  it('keeps the socket mount read-only', () => {
    const mounts = (traefik.volumes ?? []).filter(isSocketMount)
    expect(mounts).toEqual(['/var/run/docker.sock:/var/run/docker.sock:ro'])
  })

  it('the plain compose file mounts no socket and so adds no group', () => {
    expect((plain.volumes ?? []).filter(isSocketMount)).toEqual([])
    expect(plain.group_add).toBeUndefined()
  })

  it('documents DOCKER_GID in .env.example', () => {
    expect(readFileSync(resolve(ROOT, '.env.example'), 'utf8')).toMatch(/^# DOCKER_GID=988$/m)
  })
})

describe('client address trust for the login rate limiter', () => {
  const envOf = (file: string) => loadCompose(file).services.app.environment ?? []
  const hops = (env: string[]) => env.filter((e) => e.startsWith('TRUSTED_PROXY_HOPS'))

  it('traefik compose trusts exactly one proxy hop (Traefik)', () => {
    expect(hops(envOf('docker-compose.traefik.yml'))).toEqual(['TRUSTED_PROXY_HOPS=1'])
  })

  it('the plain compose file sets none, so X-Forwarded-For is ignored there', () => {
    expect(hops(envOf('docker-compose.yml'))).toEqual([])
  })

  it('traefik compose keeps the other environment entries', () => {
    expect(envOf('docker-compose.traefik.yml')).toEqual(
      expect.arrayContaining(['NODE_ENV=production', 'CLAWD_MONITOR_DATA_DIR=/data']),
    )
  })
})

describe('the listen address the containers are wired to is pinned', () => {
  // The containers are wired to port 3000 (loadbalancer.server.port label in
  // docker-compose.traefik.yml, 127.0.0.1:3000:3000 mapping in
  // docker-compose.yml) and the healthcheck follows $PORT, so a PORT or
  // HOSTNAME from .env (both files load it with env_file) would move the
  // listener while the check stays green. compose environment: wins over
  // env_file, so both files pin the two variables.
  const envOf = (file: string) => loadCompose(file).services.app.environment ?? []
  const pin = (env: string[], key: string) => env.filter((e) => e.startsWith(`${key}=`))

  for (const file of COMPOSE_FILES) {
    it(`${file} pins PORT=3000, so .env cannot move the listener off the wiring`, () => {
      expect(pin(envOf(file), 'PORT')).toEqual(['PORT=3000'])
    })

    it(`${file} pins HOSTNAME=0.0.0.0, so .env cannot bind it somewhere unreachable`, () => {
      expect(pin(envOf(file), 'HOSTNAME')).toEqual(['HOSTNAME=0.0.0.0'])
    })
  }
})

describe('the traefik stack requires DOMAIN', () => {
  interface TraefikDoc {
    services: { app: { labels?: string[] } }
  }
  const doc = yaml.load(
    readFileSync(resolve(ROOT, 'docker-compose.traefik.yml'), 'utf8'),
  ) as TraefikDoc
  const rules = (doc.services.app.labels ?? []).filter((l) =>
    l.startsWith('traefik.http.routers.clawd-monitor.rule='),
  )

  it('has exactly one router rule', () => {
    expect(rules).toHaveLength(1)
  })

  it('interpolates DOMAIN in the required form, so an unset or empty DOMAIN fails the command', () => {
    // ${DOMAIN:?msg} makes any docker compose command on the file exit with
    // the message instead of interpolating an empty Host() that routes nothing.
    expect(rules[0]).toMatch(
      /^traefik\.http\.routers\.clawd-monitor\.rule=Host\(`\$\{DOMAIN:\?[^`]*\}`\)$/,
    )
    expect(rules[0]).toContain('DOMAIN must be set in .env')
  })

  it('names no other interpolated variable in the rule', () => {
    // A bare ${DOMAIN} (optional form) anywhere in the rule would keep the
    // empty-Host deploy; the rule must hold exactly the one ${DOMAIN:?...}.
    const interpolated = (rules[0] ?? '').match(/\$\{[^}]*\}/g) ?? []
    expect(interpolated).toHaveLength(1)
    expect(interpolated[0] ?? '').toMatch(/^\$\{DOMAIN:\?/)
  })
})

describe('Dockerfile data directory', () => {
  const lines = readFileSync(resolve(ROOT, 'Dockerfile'), 'utf8').split('\n')
  const at = (re: RegExp) => lines.findIndex((l) => re.test(l))
  const userIdx = at(/^USER nextjs$/)
  const adduserIdx = at(/adduser .*--uid 1001 nextjs/)
  const dataIdx = at(/^RUN mkdir -p \/data && chown nextjs:nodejs \/data$/)
  const runner = lines.findIndex((l) => /^FROM .* AS runner$/.test(l))

  it('creates /data and gives it to the app user in the runner stage', () => {
    expect(dataIdx).toBeGreaterThan(runner)
  })

  it('does so after the user exists and before the switch to it', () => {
    expect(adduserIdx).toBeGreaterThan(-1)
    expect(dataIdx).toBeGreaterThan(adduserIdx)
    expect(userIdx).toBeGreaterThan(dataIdx)
  })

  it('/data is the directory both compose files point the app at', () => {
    for (const f of COMPOSE_FILES) {
      const text = readFileSync(resolve(ROOT, f), 'utf8')
      expect(text).toContain('CLAWD_MONITOR_DATA_DIR=/data')
      expect(text).toMatch(/- clawd_monitor_data:\/data$/m)
    }
  })
})

describe('Dockerfile .next copy ownership', () => {
  const lines = readFileSync(resolve(ROOT, 'Dockerfile'), 'utf8').split('\n')
  const at = (re: RegExp) => lines.findIndex((l) => re.test(l))
  const runner = lines.findIndex((l) => /^FROM .* AS runner$/.test(l))
  const userIdx = at(/^USER nextjs$/)
  const nextCopy = at(/^COPY --from=builder --chown=nextjs:nodejs \/app\/\.next \.\/\.next$/)

  it('copies .next to the app user, so next start can create and write .next/cache', () => {
    // A plain COPY leaves .next (and a .next/cache already inside it) root-owned.
    // `next start` runs as nextjs and writes the image optimization cache under
    // .next/cache, so without the --chown every /_next/image request fails
    // EACCES. The whole copy goes to the app user (the form that also covers a
    // cache directory shipped by the build), same as the dist copy below it.
    expect(nextCopy).toBeGreaterThan(runner)
    expect(userIdx).toBeGreaterThan(nextCopy)
  })
})

describe('Dockerfile Docker CLI apt source', () => {
  const text = readFileSync(resolve(ROOT, 'Dockerfile'), 'utf8')
  const lines = text.split('\n')
  const runner = lines.findIndex((l) => /^FROM node:22-slim AS runner$/.test(l))
  const aptStart = lines.findIndex((l, i) => i > runner && /^RUN apt-get update/.test(l))

  // The whole RUN instruction the apt source is written in: its first line plus
  // every continuation line, with the trailing backslashes removed and the lines
  // joined, so a guard can be looked for across the step and not just one line.
  const step: string[] = []
  for (let i = aptStart; i >= 0 && i < lines.length; i += 1) {
    const more = /\\\s*$/.test(lines[i])
    step.push(lines[i].replace(/\\\s*$/, ''))
    if (!more) break
  }
  const stepText = step.join(' ')

  // Everything the step runs to get its codename: verbatim from `CODENAME=` up to
  // the `echo` that writes the apt source, so any guard (or anything else) written
  // between them is part of the prefix and is executed below, not just looked for.
  // Which codename reaches apt, and what an unusable one does, is decided by
  // /etc/os-release, so the prefix is run against a stand-in file (that is what
  // tests/fixtures/os-release is for) instead of only being read.
  const deriveStart = stepText.indexOf('CODENAME=$(')
  const echoStart = stepText.search(/&&\s*echo "deb \[arch=/)
  const prefix = deriveStart < 0 || echoStart <= deriveStart ? '' : stepText.slice(deriveStart, echoStart).trim()

  // Returns the codename the step would use, or the exit status it would fail with.
  function deriveFrom(fixture: string): { code: number | null; out: string } {
    const script = `${prefix.replace('/etc/os-release', resolve(ROOT, 'tests/fixtures/os-release', fixture))} && printf %s "$CODENAME"`
    const r = spawnSync('/bin/sh', ['-c', script], { encoding: 'utf8' })
    return { code: r.status, out: r.stdout }
  }

  it('keeps the floating base tags of all three stages', () => {
    expect(lines.filter((l) => /^FROM node:22-slim AS (deps|builder|runner)$/.test(l))).toHaveLength(3)
  })

  it('names no Debian release anywhere in the Dockerfile', () => {
    expect(text).not.toMatch(/\b(buster|bullseye|bookworm|trixie|forky|sid)\b/)
  })

  it('writes docker.list in the runner stage from the derived codename', () => {
    expect(aptStart).toBeGreaterThan(runner)
    expect(stepText).toContain('/etc/apt/sources.list.d/docker.list')
    expect(step.find((l) => l.includes('docker.list')) ?? '').toMatch(/linux\/debian \$CODENAME stable/)
  })

  it('derives the codename from /etc/os-release and guards it as the last thing before apt', () => {
    expect(prefix).toContain('. /etc/os-release && echo "$VERSION_CODENAME"')
    // The non-empty test is the tail of the prefix: nothing (a `|| true`, a `;`)
    // may sit between it and the apt source, or the build would continue on an
    // empty codename.
    expect(prefix).toMatch(/test -n "\$CODENAME"$/)
  })

  it('follows the base image into the next Debian release', () => {
    expect(deriveFrom('trixie.conf')).toEqual({ code: 0, out: 'trixie' })
  })

  it('fails the build when VERSION_CODENAME is set but empty', () => {
    expect(deriveFrom('codename-empty.conf')).toEqual({ code: 1, out: '' })
  })

  it('fails the build when VERSION_CODENAME is absent', () => {
    expect(deriveFrom('codename-absent.conf')).toEqual({ code: 1, out: '' })
  })

  it('purges curl and gnupg in the same RUN, after docker-ce-cli and before the lists are dropped', () => {
    // The two packages exist only to fetch and dearmor the repo key, so the
    // runner must not carry a download or a key tool. The purge has to sit in
    // this same RUN (a later layer only hides the files, it does not remove
    // them) and before `apt-get clean` (after the last apt install, so nothing
    // can pull a tool back in, and the apt lists it needs are still present).
    const install = stepText.search(/apt-get install -y --no-install-recommends\s+ca-certificates curl gnupg\b/)
    const cli = stepText.search(/apt-get install -y --no-install-recommends docker-ce-cli\b/)
    const purge = stepText.search(/apt-get purge -y --auto-remove curl gnupg\b/)
    const clean = stepText.indexOf('apt-get clean')
    expect(install).toBeGreaterThanOrEqual(0)
    expect(cli).toBeGreaterThan(install)
    expect(purge).toBeGreaterThan(cli)
    expect(purge).toBeLessThan(clean)
    expect(stepText.match(/apt-get purge/g) ?? []).toHaveLength(1)
    // --auto-remove also drops the libraries curl pulled in as dependencies;
    // ca-certificates stays because it was installed explicitly.
    expect(stepText).not.toMatch(/apt-get purge[^\n]*ca-certificates/)
  })

  it('keeps the keyring write and the apt source in the runner stage', () => {
    // The purge removes the gnupg binaries, not the keyring file the apt source
    // points at: apt keeps verifying the repo with gpgv from the base image.
    expect(stepText).toContain('signed-by=/etc/apt/keyrings/docker.gpg')
    expect(text).not.toMatch(/(^|[;&|]\s*)rm\s[^&\n]*keyrings/)
  })
})
