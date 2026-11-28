# Research Gap Finder Open Source Edition
FROM node:24-alpine
WORKDIR /app
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build && pnpm prune --prod && chown -R node:node /app/.next

ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
EXPOSE 3000
USER node
# Apply pending migrations, then serve. Runs continue in this process, so keep one long-running container.
CMD ["sh", "-c", "node scripts/migrate.mjs && node_modules/.bin/next start -H 0.0.0.0 -p ${PORT}"]
