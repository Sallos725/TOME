# syntax=docker/dockerfile:1.7

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@12.23.0 --activate
WORKDIR /app

FROM base AS builder
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json LICENSE THIRD_PARTY_NOTICES.md ./
COPY packages/core/package.json packages/core/package.json
COPY packages/studio/package.json packages/studio/package.json
COPY packages/cli/package.json packages/cli/package.json
RUN pnpm install --frozen-lockfile

COPY packages/ packages/
RUN pnpm build && pnpm prune --prod

FROM node:22-bookworm-slim AS runner
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV TOME_CONFIG_DIR=/home/node/.tome
WORKDIR /app

COPY --from=builder --chown=node:node /app/package.json ./
COPY --from=builder --chown=node:node /app/pnpm-workspace.yaml ./
COPY --from=builder --chown=node:node /app/LICENSE ./
COPY --from=builder --chown=node:node /app/THIRD_PARTY_NOTICES.md ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages/core/package.json ./packages/core/
COPY --from=builder --chown=node:node /app/packages/core/dist ./packages/core/dist
COPY --from=builder --chown=node:node /app/packages/core/node_modules ./packages/core/node_modules
COPY --from=builder --chown=node:node /app/packages/studio/package.json ./packages/studio/
COPY --from=builder --chown=node:node /app/packages/studio/dist ./packages/studio/dist
COPY --from=builder --chown=node:node /app/packages/studio/skills ./packages/studio/skills
COPY --from=builder --chown=node:node /app/packages/studio/node_modules ./packages/studio/node_modules
COPY --from=builder --chown=node:node /app/packages/cli/package.json ./packages/cli/
COPY --from=builder --chown=node:node /app/packages/cli/dist ./packages/cli/dist
COPY --from=builder --chown=node:node /app/packages/cli/node_modules ./packages/cli/node_modules

RUN mkdir -p /workspace /home/node/.tome \
  && chown -R node:node /workspace /home/node/.tome

USER node
EXPOSE 4173
VOLUME ["/workspace", "/home/node/.tome"]

ENTRYPOINT ["node", "/app/packages/cli/dist/bin.js"]
CMD ["studio", "--host", "0.0.0.0", "--port", "4173", "--target", "/workspace"]
