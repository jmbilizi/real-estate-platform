# Build context is the workspace root. Same shape as apps/services/property-service/Dockerfile,
# which explains the shared steps.

# Debian, not Alpine: musl fails cluster DNS. node:*-slim ships no CA bundle, so install it in the
# base that the runner also uses (#195).
FROM node:20-slim AS base

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && \
    rm -rf /var/lib/apt/lists/*

ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt

# ── Stage 1: Install workspace dependencies ───────────────────────────────────
FROM base AS deps
ARG COPY_CERTS=false

# Adds the enterprise root, local development only.
RUN --mount=type=bind,source=.workspace-certs,target=/tmp/certs,readonly \
    if [ "$COPY_CERTS" = "true" ] && [ -f /tmp/certs/workspace-enterprise-roots.pem ]; then \
      echo "Installing enterprise CA certificates for local development..." && \
      cp /tmp/certs/workspace-enterprise-roots.pem /usr/local/share/ca-certificates/workspace-roots.crt && \
      update-ca-certificates && \
      echo "Enterprise CA certificates installed successfully"; \
    else \
      echo "Skipping enterprise CA setup (CI/CD mode or certs not available)"; \
    fi

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/services/engagement-service/package.json ./apps/services/engagement-service/
COPY libs/engagement-contracts/package.json ./libs/engagement-contracts/
# The root "preinstall" script needs this file.
COPY tools/node/scripts/ensure-pnpm.js ./tools/node/scripts/ensure-pnpm.js

RUN corepack enable pnpm && pnpm install --frozen-lockfile

# ── Stage 2: Build, then resolve production deps ─────────────────────────────
FROM deps AS builder
WORKDIR /app

COPY nx.json tsconfig.json ./
COPY tools ./tools
COPY apps/services/engagement-service ./apps/services/engagement-service
COPY libs/engagement-contracts ./libs/engagement-contracts

# Nx does not detect podman or BuildKit. Its daemon then breaks the project graph (#69).
ENV NX_DAEMON=false

# `prune` also emits the pruned package.json and lockfile that the production install needs.
RUN pnpm exec nx run engagement-service:prune --skip-nx-cache

# The pruned lockfile needs the workspace `catalog`, or a frozen install fails.
RUN node -e "const y=require('fs').readFileSync('pnpm-workspace.yaml','utf8'); \
      const i=y.indexOf('catalog:'); \
      require('fs').writeFileSync('dist/apps/services/engagement-service/pnpm-workspace.yaml', \
        i === -1 ? 'packages: []\n' : 'packages: []\n' + y.slice(i));" && \
    pnpm --dir dist/apps/services/engagement-service \
      install --prod --frozen-lockfile --ignore-scripts

# ── Stage 3: Production runner ───────────────────────────────────────────────
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production

RUN groupadd --system --gid 1001 nodejs && \
    useradd --system --uid 1001 --gid nodejs nodeapp

COPY --from=builder --chown=nodeapp:nodejs /app/dist/apps/services/engagement-service ./

# Read at runtime and not in the webpack bundle. Without them the migrate initContainer fails.
COPY --from=builder --chown=nodeapp:nodejs /app/apps/services/engagement-service/migrate.js ./migrate.js
COPY --from=builder --chown=nodeapp:nodejs /app/apps/services/engagement-service/db ./db

USER nodeapp

EXPOSE 3003
ENV PORT=3003

CMD ["node", "main.js"]
