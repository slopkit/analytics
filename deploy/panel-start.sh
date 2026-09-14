#!/usr/bin/env bash
set -euo pipefail

if [ ! -f /data/panel/pages/infer.mdx ]; then
  mkdir -p /data
  cp -a /app/template /data/panel
fi
mkdir -p /data/cache

exec bun run panel
