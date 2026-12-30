#!/usr/bin/env bash
# Install the latest rat collector into ~/.local/bin/rat.
# Usage: curl -fsSL https://rat.slopkit.dev/install.sh | bash
set -euo pipefail

rat_cli_artifact() {
  local os="$1"
  local arch="$2"
  case "$os" in
    Linux)
      case "$arch" in
        x86_64|amd64) printf '%s\n' "rat-linux-x64" ;;
        aarch64|arm64) printf '%s\n' "rat-linux-arm64" ;;
        *)
          echo "rat: no Linux binary for ${arch}" >&2
          return 1
          ;;
      esac
      ;;
    Darwin)
      case "$arch" in
        arm64|aarch64) printf '%s\n' "rat-darwin-arm64" ;;
        x86_64) printf '%s\n' "rat-darwin-x64" ;;
        *)
          echo "rat: no macOS binary for ${arch}" >&2
          return 1
          ;;
      esac
      ;;
    *)
      echo "rat: unsupported OS ${os} (need Linux or macOS)" >&2
      return 1
      ;;
  esac
}

GITLAB_HOST="${RAT_GITLAB_HOST:-gitlab.techtailors.net}"
PROJECT="${RAT_GITLAB_PROJECT:-slopkit%2Fanalytics}"
VERSION="${RAT_VERSION:-latest}"
DEST="${RAT_BIN:-$HOME/.local/bin/rat}"
SHARE="${RAT_SHARE:-$HOME/.local/share/rat}"
FILE="$(rat_cli_artifact "$(uname -s)" "$(uname -m)")"
BASE="https://${GITLAB_HOST}/api/v4/projects/${PROJECT}/packages/generic/rat/${VERSION}"

if ! command -v curl >/dev/null 2>&1; then
  echo "rat: curl is required" >&2
  exit 1
fi

mkdir -p "$(dirname "$DEST")" "$SHARE"

tmp="$(mktemp)"
echo "rat: downloading ${FILE}"
curl -fL --retry 5 --retry-delay 2 -o "$tmp" "${BASE}/${FILE}"
chmod 0755 "$tmp"
mv -f "$tmp" "${SHARE}/rat"

runtime_tar="$(mktemp)"
echo "rat: downloading ${FILE}.runtime.tar.gz"
curl -fL --retry 5 --retry-delay 2 -o "$runtime_tar" "${BASE}/${FILE}.runtime.tar.gz"
rm -rf "${SHARE}/runtime"
mkdir -p "${SHARE}/runtime"
tar -xzf "$runtime_tar" -C "${SHARE}/runtime"
rm -f "$runtime_tar"

{
  printf '%s\n' '#!/usr/bin/env bash'
  printf 'export RAT_RUNTIME=%q\n' "${SHARE}/runtime"
  printf 'export LD_LIBRARY_PATH=%q${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}\n' "${SHARE}/runtime"
  printf '%s\n' 'if ! ldconfig -p 2>/dev/null | grep -q "libstdc++.so.6"; then'
  printf '%s\n' '  cxx="$(find /nix/store -name "libstdc++.so.6" -print -quit 2>/dev/null || true)"'
  printf '%s\n' '  if [ -n "${cxx:-}" ]; then'
  printf '%s\n' '    export LD_LIBRARY_PATH="$(dirname "$cxx")${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"'
  printf '%s\n' '  fi'
  printf '%s\n' 'fi'
  printf 'exec %q "$@"\n' "${SHARE}/rat"
} >"$DEST"
chmod 0755 "$DEST"

# `rat panel` starts gawk, which has a build for Linux on x86-64 only. It is kept
# out of PATH, where `gawk` is GNU awk. Without it the collector still works.
if [ "$FILE" = rat-linux-x64 ]; then
  echo "rat: downloading gawk for rat panel"
  if ! curl -fsSL --retry 5 --retry-delay 2 https://gawk.slopkit.dev/install.sh |
    GAWK_INSTALL_DIR="$SHARE" sh >/dev/null; then
    echo "rat: could not install gawk; rat works, and rat panel needs another run of this script" >&2
  fi
fi

echo "rat: installed ${DEST}"
echo "     add $(dirname "$DEST") to PATH if rat is not found"
