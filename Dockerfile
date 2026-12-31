# The Lora server image (TR43). Production is linux/amd64.
# The base is pinned by the digest of its multi-platform index, so a build for either platform
# gets exactly this release of Node 26 on Debian slim.
ARG NODE_IMAGE=node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
# Only what the server needs: its own workspace and the three packages it imports. A new package
# that the server depends on needs a line here and in the final stage.
COPY package.json package-lock.json ./
COPY packages/rules/package.json packages/rules/
COPY packages/bots/package.json packages/bots/
COPY packages/protocol/package.json packages/protocol/
COPY apps/server/package.json apps/server/
RUN npm ci --omit=dev --workspace=@lora/server --no-audit --no-fund && npm cache clean --force

FROM ${NODE_IMAGE}
ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json ./
COPY packages/rules/package.json packages/rules/
COPY packages/rules/src packages/rules/src
COPY packages/bots/package.json packages/bots/
COPY packages/bots/src packages/bots/src
COPY packages/protocol/package.json packages/protocol/
COPY packages/protocol/src packages/protocol/src
COPY apps/server/package.json apps/server/
COPY apps/server/src apps/server/src
COPY --chmod=0755 infra/image/entrypoint.sh infra/image/healthcheck.sh ./
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=1s --retries=3 \
  CMD ["/app/healthcheck.sh"]
ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["node", "apps/server/src/main.ts"]
