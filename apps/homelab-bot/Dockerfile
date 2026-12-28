FROM node:22-alpine AS builder
WORKDIR /workspace

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/bot-core/package.json packages/bot-core/
COPY apps/homelab-bot/package.json apps/homelab-bot/

RUN pnpm install --frozen-lockfile --filter @homelab-bots/homelab-bot...

COPY packages/bot-core ./packages/bot-core
COPY apps/homelab-bot ./apps/homelab-bot

RUN pnpm --filter @homelab-bots/core build && pnpm --filter @homelab-bots/homelab-bot build
RUN pnpm --filter @homelab-bots/homelab-bot --prod deploy --legacy /prod/homelab-bot

FROM node:22-alpine AS runner
WORKDIR /app

RUN apk add --no-cache tesseract-ocr tesseract-ocr-data-por tzdata

ENV NODE_ENV=production
ENV TZ=America/Sao_Paulo

COPY --from=builder /prod/homelab-bot/package.json ./
COPY --from=builder /prod/homelab-bot/node_modules ./node_modules
COPY --from=builder /prod/homelab-bot/dist ./dist

RUN mkdir -p /data/comprovantes /data/state && chown -R node:node /app /data

USER node

CMD ["node", "dist/index.js"]
