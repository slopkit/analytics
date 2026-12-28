#!/usr/bin/env bash
# Test and publish @slopkit/analytics and @slopkit/web-analytics to this
# project's GitLab npm registry. A version that is already published is not an
# error. Needs bun on PATH (scripts/ci/prepare-bun.sh).
#
# Reads: HOME, CI_PROJECT_DIR, CI_API_V4_URL, CI_PROJECT_ID, CI_SERVER_HOST,
# CI_JOB_TOKEN.
set -euo pipefail

node_ver=26.15.1
node_dir="${HOME}/.node-publish/${node_ver}"
if [ ! -x "${node_dir}/bin/npm" ]; then
  mkdir -p "$(dirname "$node_dir")"
  curl -fsSL "https://nodejs.org/dist/v${node_ver}/node-v${node_ver}-linux-x64.tar.gz" \
    | tar -xz -C "$(dirname "$node_dir")"
  mv "$(dirname "$node_dir")/node-v${node_ver}-linux-x64" "$node_dir"
fi
export PATH="${node_dir}/bin:$PATH"
node -v
npm -v

bash scripts/with-libstdcxx bun test packages/analytics packages/web-analytics

registry="${CI_API_V4_URL}/projects/${CI_PROJECT_ID}/packages/npm/"
npmrc="${HOME}/.npmrc-analytics-publish"
{
  printf '@slopkit:registry=%s\n' "$registry"
  printf '//%s/api/v4/projects/%s/packages/npm/:_authToken=%s\n' \
    "$CI_SERVER_HOST" "$CI_PROJECT_ID" "$CI_JOB_TOKEN"
  printf '//%s/api/v4/projects/slopkit%%2Fanalytics/packages/npm/:_authToken=%s\n' \
    "$CI_SERVER_HOST" "$CI_JOB_TOKEN"
} > "$npmrc"

# npm does not resolve the workspace protocol, so name the real version. Not
# with `npm pkg get`: inside a workspace it prints an object, not the version.
cd "${CI_PROJECT_DIR}/packages/analytics"
analytics_version="$(bun -e 'console.log(require("./package.json").version)')"
[[ "$analytics_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || {
  echo "not a version: ${analytics_version}" >&2
  exit 1
}
cd "${CI_PROJECT_DIR}/packages/web-analytics"
npm pkg set "dependencies.@slopkit/analytics=^${analytics_version}"

for package in analytics web-analytics; do
  cd "${CI_PROJECT_DIR}/packages/${package}"
  bun run build
  version="$(bun -e 'console.log(require("./package.json").version)')"
  if out="$(npm publish --ignore-scripts --userconfig "$npmrc" 2>&1)"; then
    printf '%s\n' "$out"
  else
    printf '%s\n' "$out"
    if printf '%s\n' "$out" | grep -q 'cannot publish over the previously published'; then
      echo "already published ${package} ${version}"
    else
      exit 1
    fi
  fi
done
