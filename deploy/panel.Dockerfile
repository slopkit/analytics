FROM docker.io/oven/bun:1.3
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json bun.lock ./
COPY collector/package.json collector/
COPY panel/package.json panel/
COPY packages/analytics/package.json packages/analytics/
COPY packages/rat/package.json packages/rat/
COPY packages/web-analytics/package.json packages/web-analytics/
RUN bun install --frozen-lockfile
COPY . .
RUN bun run --filter @product-analytics/panel build:ui
ENV PANEL_REPO_DIR=/data/panel
EXPOSE 80
CMD ["bash", "deploy/panel-start.sh"]
