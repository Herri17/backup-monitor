# PBS Monitor – published as ghcr.io/herri17/backup-monitor by .github/workflows/release.yml.
# Node runs the TypeScript backend directly (type stripping), so only the
# frontend needs a build step.

# ---- build: frontend bundle ----
FROM node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json vite.config.ts ./
COPY shared ./shared
COPY web ./web
RUN npm run build

# ---- deps: production dependencies only ----
FROM node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# ---- runtime ----
FROM node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e
ENV NODE_ENV=production \
    TZ=UTC \
    PORT=8080
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
COPY shared ./shared
# fixtures for MOCK=1 (demo without live access, ~300 KB)
COPY mock/fixtures ./mock/fixtures
COPY --from=build /app/dist/web ./dist/web

# /data: settings, users, uploaded themes and keys (mount a volume, see compose.yaml)
# /themes: custom designs (read-only volume, optional)
RUN mkdir -p /data /themes && chown node:node /data

# unprivileged user from the base image (uid 1000)
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "server/main.ts"]
