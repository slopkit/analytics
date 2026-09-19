FROM docker.io/oven/bun:1.3
WORKDIR /app
COPY package.json bun.lock ./
COPY collector/package.json collector/
COPY panel/package.json panel/
COPY packages/analytics/package.json packages/analytics/
COPY packages/rat/package.json packages/rat/
COPY packages/web-analytics/package.json packages/web-analytics/
RUN bun install --frozen-lockfile
COPY . .
RUN bun run --filter @slopkit/web-analytics build
EXPOSE 80 9494
CMD ["bun", "run", "collector"]
