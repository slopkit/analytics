#!/usr/bin/env bash
# Sourced from before_script: put bun 1.4.0 and its install tools on PATH, then
# install the workspace dependencies. bun's download is patched with the Nix
# runner's ELF interpreter, so it runs on NixOS. Reuses $BUN_INSTALL when it
# already holds 1.4.0.
#
#   . scripts/ci/prepare-bun.sh
#
# Reads: BUN_INSTALL (default $HOME/.bun), HOME.
set -euo pipefail

if ! command -v nix >/dev/null 2>&1; then
  echo "ERROR: nix is required to prepare bun on this runner"
  exit 1
fi

# From the flake registry: not every runner has `<nixpkgs>` in its Nix path.
nix_pkg() {
  nix --extra-experimental-features 'nix-command flakes' build --no-link --print-out-paths "nixpkgs#$1^${2:-out}"
}
unzip_bin="$(nix_pkg unzip)"
patchelf_bin="$(nix_pkg patchelf)"
tar_bin="$(nix_pkg gnutar)"
gzip_bin="$(nix_pkg gzip)"
gcc_lib="$(nix_pkg stdenv.cc.cc lib)/lib"
export PATH="$unzip_bin/bin:$patchelf_bin/bin:$tar_bin/bin:$gzip_bin/bin:$PATH"

export BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"
export PATH="$BUN_INSTALL/bin:$PATH"

if bun --version 2>/dev/null | grep -qx '1.4.0'; then
  echo "reusing bun 1.4.0 at $BUN_INSTALL"
else
  rm -rf "$BUN_INSTALL"
  curl -fsSL https://bun.sh/install | bash -s bun-v1.4.0
  bun_bin="$BUN_INSTALL/bin/bun"
  interp="$(patchelf --print-interpreter "$(command -v nix)")"
  patchelf --set-interpreter "$interp" --set-rpath "$gcc_lib:$(dirname "$interp")" "$bun_bin"
fi
bun --version
bun install --frozen-lockfile --os '*' --cpu '*'
