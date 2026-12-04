# syntax=docker/dockerfile:1
# vibe-pilot — context optimizer for AI engineers (CLI + stdio MCP server).
#
# Build:  docker build -t vibe-pilot .
# Scan:   docker run --rm -v "$PWD:/workspace" -w /workspace vibe-pilot scan
# Serve:  docker run -i --rm -v "$PWD:/workspace" -w /workspace vibe-pilot mcp
#
# The container is non-root, has no network needs, and only ever writes to
# /workspace/.context/ (and only when write is requested).
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund --omit=dev \
 && addgroup -S app && adduser -S app -G app
COPY --from=build --chown=app:app /app/dist ./dist
USER app
ENTRYPOINT ["node", "dist/cli.js"]
CMD ["mcp"]
