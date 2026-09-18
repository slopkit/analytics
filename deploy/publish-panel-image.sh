#!/usr/bin/env bash
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT"

runtime="${CONTAINER_RUNTIME:-podman}"
platform="${CONTAINER_PLATFORM:-linux/amd64}"
registry="${DOCKER_REGISTRY:-${CI_REGISTRY_IMAGE:?set DOCKER_REGISTRY or CI_REGISTRY_IMAGE}}"
commit="${CI_COMMIT_SHA:-$(git rev-parse HEAD)}"
image="${registry}/panel:${commit}"
latest="${registry}/panel:latest"

login="${PUSH_CLONE_DIR:-.push}/ci/registry-login.sh"
if [ -f "$login" ]; then
  # shellcheck source=/dev/null
  . "$login"
  login_container_registry
fi

echo "--- Building panel image: $image ---"
"$runtime" build --platform "$platform" -t "$image" -t "$latest" -f deploy/panel.Dockerfile "$ROOT"
"$runtime" push "$image"
"$runtime" push "$latest"
echo "Image ready: $image"
