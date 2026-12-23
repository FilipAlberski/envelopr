# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# Build: install all deps and build the web app. The result is the same static
# files for every platform, so this stage always runs on the build machine's own.
# ---------------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM node:26.15.1-alpine3.25@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
WORKDIR /app
RUN npm install -g pnpm@12.18.0

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @envelopr/web build

# ---------------------------------------------------------------------------
# Runtime: production deps of the API only. The API runs TypeScript directly
# via Node's built-in type stripping, so there is no compile step.
# ---------------------------------------------------------------------------
FROM node:26.15.1-alpine3.25@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS runtime
WORKDIR /app
# Security fixes released after the base image was built.
RUN apk upgrade --no-cache
RUN npm install -g pnpm@12.18.0

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --prod --filter "@envelopr/api..." \
  && npm uninstall -g pnpm && rm -rf /root/.cache /root/.local/share/pnpm \
  # The app does not need npm at runtime.
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

COPY packages/shared/src packages/shared/src
COPY apps/api/src apps/api/src
COPY apps/api/drizzle apps/api/drizzle
COPY --from=build /app/apps/web/dist apps/web/dist

# `docker exec -it envelopr envelopr reset-password you@example.com`
RUN printf '#!/bin/sh\nexec node /app/apps/api/src/cli.ts "$@"\n' > /usr/local/bin/envelopr \
  && chmod +x /usr/local/bin/envelopr \
  && mkdir -p /data && chown node:node /data

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/data \
    WEB_DIST=/app/apps/web/dist

# UID of the "node" user. Kubernetes can check runAsNonRoot only with a number.
USER 1000
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1

CMD ["node", "apps/api/src/server.ts"]
