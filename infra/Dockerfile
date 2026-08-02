FROM node:22.19.0-alpine AS base
RUN corepack enable && corepack prepare pnpm@11.9.0 --activate
WORKDIR /app

FROM base AS dependencies
COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/config/package.json packages/config/package.json
COPY packages/database/package.json packages/database/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/ui/package.json packages/ui/package.json
RUN pnpm install --frozen-lockfile=false

FROM dependencies AS builder
ARG NEXT_PUBLIC_API_URL=http://localhost:3001
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
COPY . .
RUN pnpm db:generate && pnpm build

FROM node:22.19.0-alpine AS runner
RUN npm install --global pnpm@11.9.0 \
  && addgroup -S crm -g 1001 \
  && adduser -S crm -u 1001 -G crm
WORKDIR /app
COPY --from=builder --chown=crm:crm /app /app
USER crm
EXPOSE 3000 3001
CMD ["pnpm", "--filter", "@sucupira/api", "start"]
