# syntax=docker/dockerfile:1

# ---------- Base ----------
FROM node:22-slim AS base
WORKDIR /app
# OpenSSL is required by the Prisma query engine at runtime.
RUN apt-get update -y \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# ---------- Build ----------
FROM base AS build
# Toolchain for native modules (argon2, better-sqlite3).
RUN apt-get update -y \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci \
    && node -e "require('sharp'); require('@aws-sdk/client-s3'); require('multer'); console.log('photo upload modules load')"

COPY prisma ./prisma
# tsconfig.json must be present before `prisma generate`: without it the
# prisma-client generator emits relative imports with `.ts` extensions, and
# `tsc` preserves those in require() calls which Node cannot resolve at runtime.
COPY prisma.config.ts tsconfig.json ./
# DATABASE_URL is only needed so Prisma can load prisma.config.ts during generate.
RUN DATABASE_URL="file:./prisma/dev.db" npx prisma generate \
    && ! grep -R --include='*.ts' -n "from \".*\\.ts\"" generated/prisma >/dev/null \
    && echo "Prisma client imports have no .ts extensions"

COPY server.ts app.ts auth.ts import.ts ./
COPY search ./search
COPY lib ./lib
RUN npx tsc \
    && test -f dist/generated/prisma/internal/class.js \
    && node -e "require('./dist/generated/prisma/client'); console.log('compiled prisma client loads')"

# ---------- Runtime ----------
FROM base AS runtime
ENV NODE_ENV=production
ENV PORT=3001

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY package.json prisma.config.ts ./
COPY docker-entrypoint.sh ./

# Bundle the current SQLite database (if present in the build context) as a
# one-time seed for the volume. If it is missing, the app still boots and
# `prisma migrate deploy` creates an empty schema on first start.
RUN if [ -f ./prisma/dev.db ]; then \
      cp ./prisma/dev.db ./prisma/seed.db && rm -f ./prisma/dev.db && echo "Bundled seed.db from dev.db"; \
    else \
      echo "WARNING: no prisma/dev.db in build context; the volume will start with an empty database"; \
    fi
RUN chmod +x docker-entrypoint.sh

EXPOSE 3001
CMD ["./docker-entrypoint.sh"]
