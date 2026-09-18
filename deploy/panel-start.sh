#!/usr/bin/env bash
set -euo pipefail
mkdir -p /data/cache
exec bun run panel
