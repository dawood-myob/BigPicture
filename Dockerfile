# syntax=docker/dockerfile:1

# ---- build: install, compile the web app and bundle the API ----
FROM node:22-alpine AS build
RUN npm install -g pnpm@12.28.0
WORKDIR /repo

# Manifests first so the dependency layer is cached until they change.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/diagram-model/package.json packages/diagram-model/
COPY packages/llm/package.json packages/llm/
COPY packages/exporters/package.json packages/exporters/
COPY packages/collab/package.json packages/collab/
RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY apps apps
COPY packages packages
RUN pnpm --filter @bigpicture/web build \
 && pnpm --filter @bigpicture/api build \
 && pnpm --filter @bigpicture/api --prod deploy --legacy /out \
 && cp -r apps/api/dist /out/dist \
 && cp -r apps/web/dist /out/web

# ---- runtime: production dependencies, the bundle and the built web app ----
FROM node:22-alpine
ENV NODE_ENV=production \
    API_HOST=0.0.0.0 \
    API_PORT=3000 \
    WEB_DIST=/app/web \
    DATA_DIR=/data
WORKDIR /app
COPY --from=build /out /app
RUN mkdir -p /data && chown -R node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "dist/main.js"]
