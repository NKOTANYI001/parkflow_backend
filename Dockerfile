# ParkFlow API - Railway / any Docker host.
# SQLite lives on a persistent volume mounted at /app/data (see railway.toml notes).
FROM node:22-bookworm-slim

WORKDIR /app

# Native build fallback for better-sqlite3 (prebuilt binaries are used when available).
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
 && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY migrations ./migrations
COPY seeds ./seeds
COPY src ./src

ENV NODE_ENV=production \
    DB_PATH=/app/data/parkflow.db \
    PORT=4000

EXPOSE 4000

# Migrations + idempotent seeds run before the server on every start.
CMD ["sh", "-c", "node src/db/seed.js && node src/server.js"]
