FROM node:22-bookworm-slim AS nodebase
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

FROM nodebase AS api
RUN npm run db:generate
EXPOSE 4000
CMD ["npm","run","start","-w","@ytbot/api"]

FROM nodebase AS web
ARG NEXT_PUBLIC_API_URL=/api
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w @ytbot/web
EXPOSE 3000
CMD ["npm","run","start","-w","@ytbot/web"]

FROM mcr.microsoft.com/playwright:v1.61.1-noble AS worker
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
COPY replay.cjs ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
RUN npm run db:generate
CMD ["npm","run","start","-w","@ytbot/worker"]
