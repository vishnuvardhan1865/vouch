# ==========================================
# Multi-Stage Production Dockerfile for Vouch
# ==========================================

# 1. Base Node.js Environment
FROM node:20-alpine AS base
WORKDIR /app
RUN apk add --no-cache curl python3 make g++

# 2. Dependencies
FROM base AS dependencies
COPY node_backend/package.json ./
RUN npm install --omit=dev

# 3. Production Runtime
FROM base AS runner
ENV NODE_ENV=production
ENV PORT=8080

WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY node_backend/ ./node_backend
COPY frontend/ ./frontend
COPY .env.example ./.env

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD curl -f http://localhost:8080/health || exit 1

CMD ["node", "node_backend/src/server.js"]
