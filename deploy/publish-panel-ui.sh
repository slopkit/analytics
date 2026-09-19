#!/usr/bin/env bash
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT"

runtime="${CONTAINER_RUNTIME:-podman}"
registry="${DOCKER_REGISTRY:-${CI_REGISTRY_IMAGE:?set DOCKER_REGISTRY or CI_REGISTRY_IMAGE}}"
commit="${CI_COMMIT_SHA:-$(git rev-parse HEAD)}"
image="${registry}/panel:${commit}"

api="${CI_API_V4_URL:?set CI_API_V4_URL}/projects/${CI_PROJECT_ID:?set CI_PROJECT_ID}/packages/generic/panel-ui"
token="${CI_JOB_TOKEN:?set CI_JOB_TOKEN}"

dest="${ROOT}/panel/dist-ui"
rm -rf "$dest"
cid="$("$runtime" create "$image")"
"$runtime" cp "$cid:/app/panel/dist-ui" "$dest"
"$runtime" rm "$cid"

if [ ! -f "${dest}/importmap.json" ]; then
  echo "ERROR: image ${image} has no panel/dist-ui/importmap.json" >&2
  exit 1
fi

upload_tree() {
  local version="$1"
  local file rel
  while IFS= read -r -d '' file; do
    rel="${file#${dest}/}"
    echo "--- Uploading panel-ui/${version}/${rel} ---"
    curl --fail --silent --show-error \
      --header "JOB-TOKEN: ${token}" \
      --upload-file "$file" \
      "${api}/${version}/${rel}"
    echo
  done < <(find "$dest" -type f -print0)
}

upload_tree latest
upload_tree "$commit"
echo "Published panel-ui ${commit}"
