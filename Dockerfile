# Stage 1: deps
FROM node:22-slim AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci

# Stage 2: builder
FROM node:22-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Build Next.js app + compile custom server
RUN npm run build
# Drop devDependencies after the build: the runner copies this node_modules and
# only needs what `node dist/server.js` and `next` load at runtime.
RUN npm prune --omit=dev

# Stage 3: runner
FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production

# Install docker CLI for LogTail docker source
# Install Docker CLI (official repo for current version compatible with Docker 29.x).
# The apt source uses the codename of the base image itself: node:22-slim follows the
# current Debian release, so a hard-coded codename mismatches once the base moves on.
# curl and gnupg only exist to fetch and dearmor the repo key, so the same RUN purges
# them before the layer closes: the runner keeps no download or key tooling. The
# keyring file stays, apt verifies the docker repo with gpgv from the base image, and
# nothing at runtime asks for curl (the compose healthcheck fetches with node).
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl gnupg && \
    install -m 0755 -d /etc/apt/keyrings && \
    curl -fsSL https://download.docker.com/linux/debian/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg && \
    chmod a+r /etc/apt/keyrings/docker.gpg && \
    CODENAME=$(. /etc/os-release && echo "$VERSION_CODENAME") && \
    test -n "$CODENAME" && \
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/debian $CODENAME stable" > /etc/apt/sources.list.d/docker.list && \
    apt-get update && apt-get install -y --no-install-recommends docker-ce-cli && \
    apt-get purge -y --auto-remove curl gnupg && \
    apt-get clean && rm -rf /var/lib/apt/lists/*

RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# Data directory (CLAWD_MONITOR_DATA_DIR=/data in the compose files). It has to
# exist in the image and belong to the app user BEFORE `USER`: Docker copies the
# ownership of an image directory into a named volume that is still EMPTY when mounted,
# so a fresh volume is writable by the app. Without this line the volume starts
# as root:root 0755 and every write (settings tokens, changed password) fails.
# The directory itself must be writable by the app user, not only the files.
RUN mkdir -p /data && chown nextjs:nodejs /data

# Copy Next.js build output, --chown like dist below (next start writes .next/cache).
COPY --from=builder --chown=nextjs:nodejs /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
# Copy compiled custom server
COPY --from=builder --chown=nextjs:nodejs /app/dist ./dist

USER nextjs
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["node", "dist/server.js"]
