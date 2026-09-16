FROM oven/bun:1.3
WORKDIR /app
COPY package.json bun.lock ./
COPY collector/package.json collector/
COPY panel/package.json panel/
COPY packages/client/package.json packages/client/
RUN bun install --frozen-lockfile
COPY . .
ENV PANEL_REPO=/app/template
RUN bun run --cwd panel build
EXPOSE 80
CMD ["bash", "deploy/panel-start.sh"]
