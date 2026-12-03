# Athleap API image. Build from the repository root:
#   docker build -f apps/api/Dockerfile -t athleap-api .
#
# Run migrations with the same image, as a one-off task:
#   docker run --rm -e DATABASE_URL=... athleap-api node_modules/.bin/prisma migrate deploy

# ---- build: install, compile, then keep only what production needs ----
FROM node:22-bookworm-slim AS build
RUN corepack enable \
 && apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /repo

# Manifests first so the dependency layer is cached until a package.json changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/config/package.json packages/config/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/api-client/package.json packages/api-client/package.json
RUN pnpm install --frozen-lockfile --filter @looma/api...

COPY packages packages
COPY apps/api apps/api
RUN pnpm --filter @looma/shared build \
 && pnpm --filter @looma/api exec prisma generate \
 && pnpm --filter @looma/api build \
 && pnpm --filter @looma/api deploy --legacy --prod /out \
 && rm -rf /out/test /out/src

# ---- runtime ----
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /out ./
# The Prisma client has to be generated for the packages installed in this folder.
RUN node_modules/.bin/prisma generate --schema prisma/schema.prisma
ENV NODE_ENV=production API_PORT=4000
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# With RUN_MIGRATIONS=true (free hosts that have no one-off task) pending migrations are applied before start.
CMD ["sh", "-c", "if [ \"$RUN_MIGRATIONS\" = \"true\" ]; then node_modules/.bin/prisma migrate deploy || exit 1; fi; exec node dist/main.js"]
