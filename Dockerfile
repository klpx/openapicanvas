# syntax=docker/dockerfile:1.7

# ---- Build the SPA ---------------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /app

ARG PNPM_VERSION=10
RUN corepack enable && corepack prepare "pnpm@${PNPM_VERSION}" --activate

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

# ---- Runtime ---------------------------------------------------------------
FROM node:24-alpine AS runtime
WORKDIR /app/server

# The server only needs js-yaml; installing it separately keeps the image
# free of all frontend dependencies.
COPY server/package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server/index.mjs ./

WORKDIR /app
COPY --from=build /app/dist ./dist

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    SPEC_PATH=/spec/openapi.yaml

RUN chown -R node:node /app
USER node

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.mjs"]
