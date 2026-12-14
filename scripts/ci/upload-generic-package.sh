#!/usr/bin/env bash
# Upload files to this project's GitLab generic package registry, once for each
# version.
#
#   upload-generic-package.sh <package> "<version> [<version>...]" <file>...
#
# Each file is looked up as dist/<file>, then <file>; a missing one fails the
# job before anything is uploaded. It is stored under its own name.
#
# Reads: CI_API_V4_URL, CI_PROJECT_ID, CI_JOB_TOKEN.
set -euo pipefail

package="${1:?usage: upload-generic-package.sh <package> \"<versions>\" <file>...}"
versions="${2:?missing versions}"
shift 2
[ "$#" -gt 0 ] || { echo "ERROR: no files to upload" >&2; exit 1; }

sources=()
for name in "$@"; do
  if [ -f "dist/${name}" ]; then
    sources+=("dist/${name}")
  elif [ -f "$name" ]; then
    sources+=("$name")
  else
    echo "ERROR: missing ${name}" >&2
    exit 1
  fi
done

i=0
for name in "$@"; do
  for version in $versions; do
    echo "uploading ${name} → ${version}"
    curl --fail --show-error \
      --retry 5 --retry-delay 5 --retry-all-errors \
      --header "JOB-TOKEN: ${CI_JOB_TOKEN}" \
      --upload-file "${sources[$i]}" \
      "${CI_API_V4_URL}/projects/${CI_PROJECT_ID}/packages/generic/${package}/${version}/${name}"
  done
  i=$((i + 1))
done
