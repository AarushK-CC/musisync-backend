FROM node:22-alpine

WORKDIR /app

RUN corepack enable

COPY pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY server ./server
COPY packages ./packages

RUN pnpm install --frozen-lockfile=false
RUN pnpm --filter @musisync/server build

EXPOSE 4000

CMD ["pnpm", "--filter", "@musisync/server", "start"]
