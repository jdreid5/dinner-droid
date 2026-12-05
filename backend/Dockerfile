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
RUN npm ci

COPY prisma ./prisma
COPY prisma.config.ts ./
# DATABASE_URL is only needed so Prisma can load prisma.config.ts during generate.
RUN DATABASE_URL="file:./prisma/dev.db" npx prisma generate

COPY tsconfig.json server.ts app.ts auth.ts import.ts ./
COPY search ./search
COPY lib ./lib
RUN npx tsc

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
