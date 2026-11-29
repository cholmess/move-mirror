# MoveMirror pilot image: Vite build + Node API + Stockfish in one process.

# ---- build: install everything and build the client ----
FROM node:20-bookworm AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# ---- runtime ----
FROM node:20-bookworm-slim
ENV NODE_ENV=production \
    MOVE_MIRROR_MODE=pilot \
    STOCKFISH_PATH=/usr/games/stockfish \
    PORT=8787 \
    HOST=0.0.0.0
# stockfish from Debian; sharp ships its own libvips for linux-x64/arm64 glibc; tesseract.js is WASM.
RUN apt-get update \
 && apt-get install -y --no-install-recommends stockfish ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
COPY --chown=node:node server ./server
COPY --chown=node:node shared ./shared
COPY --chown=node:node scripts ./scripts
COPY --chown=node:node fixtures ./fixtures
COPY --chown=node:node src/data/generated ./src/data/generated
# Read-only shared data tracked in git; the entrypoint copies it into the data volume when missing.
COPY --chown=node:node data/defense ./data-seed/defense
COPY --chown=node:node data/fase-2 ./data-seed/fase-2
COPY --chown=node:node docker/entrypoint.sh /usr/local/bin/entrypoint.sh
# /app itself is writable so tesseract.js can cache its language data there.
RUN chown node:node /app && mkdir -p /app/data && chown node:node /app/data && chmod +x /usr/local/bin/entrypoint.sh
USER node
VOLUME ["/app/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["node", "server/index.mjs"]
