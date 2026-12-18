#!/usr/bin/env bash
# Exercise one CI-staged Debian candidate on a fresh GitHub-hosted Ubuntu VM.
# Usage: bash scripts/test-installed-linux.sh CANDIDATE_DIRECTORY ARTIFACT_DIRECTORY
set -euo pipefail

fail() { echo "::error::$*" >&2; exit 1; }

[[ $# == 2 ]] || fail "Expected candidate and artifact directories."
[[ "$(uname -s)" == Linux && "${GITHUB_ACTIONS:-}" == true &&
   "${RUNNER_OS:-}" == Linux && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]] ||
  fail "This package lifecycle exercise requires a disposable GitHub-hosted Linux runner."
# shellcheck source=/dev/null
source /etc/os-release
[[ "$ID" == ubuntu && "$VERSION_ID" == 24.04 && "$EUID" != 0 ]] ||
  fail "Expected a non-root Ubuntu 24.04 runner."
[[ -n "${RUNNER_TEMP:-}" && -n "${GITHUB_SHA:-}" ]] || fail "Runner context missing."

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
candidate=$(realpath -e -- "$1")
runner_temp=$(realpath -e -- "$RUNNER_TEMP")
output=$(realpath -m -- "$2")
[[ "$output" == "$runner_temp/"* && "$output" != "$runner_temp/" ]] ||
  fail "Evidence must be under RUNNER_TEMP."
umask 077
mkdir -p -- "$output"
run=$(mktemp -d -- "$output/run.XXXXXXXX")
echo "Installed Linux rehearsal evidence: $run"
trap 'status=$?; printf "exitCode=%s\n" "$status" >> "$run/status.txt"' EXIT

# Reuse the release candidate integrity checks against the actual source and
# version. The only allowed archive is the matching verified Linux candidate.
shopt -s nullglob
archives=("$candidate"/*.deb)
manifests=("$candidate"/*-candidate.json)
[[ ${#archives[@]} == 1 && ${#manifests[@]} == 1 ]] || fail "Expected one Debian candidate and manifest."
deb=${archives[0]}
manifest=${manifests[0]}
[[ -f "$deb" && ! -L "$deb" && -f "$manifest" && ! -L "$manifest" ]] || fail "Candidate must contain regular files."
version=$(/usr/bin/python3 -c 'import sys,tomllib; print(tomllib.load(open(sys.argv[1], "rb"))["package"]["version"])' "$script_dir/../apps/desktop/Cargo.toml")
[[ "$(git -C "$script_dir/.." rev-parse HEAD)" == "$GITHUB_SHA" ]] || fail "Checkout revision differs from runner revision."
pwsh -NoProfile -File "$script_dir/verify-desktop-candidate.ps1" \
  -CandidateDirectory "$candidate" -ExpectedVersion "$version" \
  -ExpectedCommit "$GITHUB_SHA" -LocalPlatform linux > "$run/candidate-validation.txt"
readarray -t metadata < <(/usr/bin/python3 -c 'import json,sys; m=json.load(open(sys.argv[1], encoding="utf-8-sig")); print(m["package"], m["sha256"], m["architecture"], sep="\n")' "$manifest")
[[ ${#metadata[@]} == 3 && "${metadata[0]}" == "${deb##*/}" ]] || fail "Manifest did not identify the sole Debian package."
digest=${metadata[1]}
case "${metadata[2]}" in
  x64) architecture=amd64 ;;
  arm64) architecture=arm64 ;;
  *) fail "Unexpected candidate architecture." ;;
esac
[[ "$architecture" == "$(dpkg --print-architecture)" ]] || fail "Candidate architecture differs from runner architecture."

# cargo-bundle 0.12 derives the Debian name from the bundle name and the
# expected executable/desktop entry from the Cargo binary name.
package=whatshouldiplay
binary=/usr/bin/pick-a-game-desktop
desktop=/usr/share/applications/pick-a-game-desktop.desktop
[[ "$(dpkg-deb --field "$deb" Package)" == "$package" &&
   "$(dpkg-deb --field "$deb" Version)" == "$version" &&
   "$(dpkg-deb --field "$deb" Architecture)" == "$architecture" ]] || fail "Debian metadata does not match the candidate."
dpkg-deb --info "$deb" > "$run/debian-info.txt"
dpkg-deb --contents "$deb" > "$run/debian-contents.txt"

# Require absence, including residual dpkg configuration, before the first
# install. No unrelated package or installed path may be removed or replaced.
if dpkg-query --show "$package" >/dev/null 2>&1; then
  fail "The candidate package already exists on this runner."
fi
for path in "$binary" "$desktop"; do
  [[ ! -e "$path" && ! -L "$path" ]] || fail "Candidate path already exists: $path"
done

# Keep a private read-only copy of the exact validated archive outside the
# evidence directory so rollback does not need an upload or another download.
rollback_dir=$(mktemp -d -- "$runner_temp/wsip-rollback.XXXXXXXX")
rollback="$rollback_dir/${deb##*/}"
cp -- "$deb" "$rollback"
chmod 0400 "$rollback"
verify_archive() {
  [[ "$(sha256sum "$1" | cut -d ' ' -f 1)" == "$digest" ]] || fail "Candidate checksum changed: $1"
}
verify_archive "$deb"
verify_archive "$rollback"
extracted="$rollback_dir/extracted"
dpkg-deb --extract "$rollback" "$extracted"
[[ -f "$extracted$binary" && -x "$extracted$binary" &&
   -f "$extracted$desktop" ]] || fail "Expected executable and desktop entry in candidate."
grep -Fx 'Exec=pick-a-game-desktop' "$extracted$desktop" || fail "Desktop entry does not launch the packaged executable."
binary_digest=$(sha256sum "$extracted$binary" | cut -d ' ' -f 1)
printf 'revision=%s\nversion=%s\npackage=%s\narchitecture=%s\narchiveSha256=%s\nbinarySha256=%s\n' \
  "$GITHUB_SHA" "$version" "$package" "$architecture" "$digest" "$binary_digest" > "$run/identity.txt"

verify_install() {
  local stage=$1
  local installed
  installed=$(dpkg-query -W -f='${Status}|${Version}|${Architecture}' "$package")
  [[ "$installed" == "install ok installed|$version|$architecture" ]] || fail "Unexpected installed package state ($stage): $installed"
  dpkg-query --listfiles "$package" > "$run/$stage-files.txt"
  grep -Fx "$binary" "$run/$stage-files.txt" && grep -Fx "$desktop" "$run/$stage-files.txt" ||
    fail "Expected installed files are missing from package manifest ($stage)."
  [[ "$(dpkg-query --search "$binary")" == "$package: $binary" &&
     "$(dpkg-query --search "$desktop")" == "$package: $desktop" ]] || fail "Installed path ownership mismatch ($stage)."
  [[ -x "$binary" && "$(sha256sum "$binary" | cut -d ' ' -f 1)" == "$binary_digest" ]] || fail "Installed binary differs from validated archive ($stage)."
  cmp "$extracted$desktop" "$desktop" || fail "Installed desktop entry differs from validated archive ($stage)."
  dpkg --verify "$package" > "$run/$stage-verify.txt"
  [[ ! -s "$run/$stage-verify.txt" ]] || fail "Installed package verification failed ($stage)."
  printf '%s: %s\n' "$stage" "$installed" | tee -a "$run/status.txt"
}

install_archive() {
  local archive=$1 stage=$2
  verify_archive "$archive"
  # Dependencies were installed by the workflow. dpkg uses only local bytes.
  sudo -n dpkg --install "$archive" 2>&1 | tee "$run/$stage-dpkg.txt"
  verify_install "$stage"
}

install_archive "$deb" initial-install
bash "$script_dir/test-native-linux.sh" "$binary" "$run/gui-initial"
states=("$run/gui-initial"/run.*/state/desktop-state.v4.json)
[[ ${#states[@]} == 1 ]] || fail "Expected exactly one persisted synthetic workspace."
state=${states[0]}
cp -- "$state" "$run/initial-workspace.json"
verify_state() {
  cmp "$state" "$run/initial-workspace.json" || fail "Synthetic workspace changed during $1."
  printf '%s: initial synthetic workspace byte-for-byte preserved\n' "$1" | tee -a "$run/status.txt"
}

install_archive "$deb" same-version-reinstall
verify_state same-version-reinstall

# Removal is scoped to the package proven absent above and installed from
# this exact candidate. No purge or deletion of application data is needed.
verify_install pre-removal
sudo -n dpkg --remove "$package" 2>&1 | tee "$run/removal-dpkg.txt"
status=$(dpkg-query -W -f='${db:Status-Status}' "$package" 2>/dev/null || true)
[[ -z "$status" || "$status" == config-files || "$status" == not-installed ]] || fail "Unexpected removed package status: $status"
[[ ! -e "$binary" && ! -L "$binary" && ! -e "$desktop" && ! -L "$desktop" ]] || fail "Package removal left the installed executable or entry."
verify_state removal

install_archive "$rollback" rollback-reinstall
verify_state rollback-reinstall
bash "$script_dir/test-native-linux.sh" "$binary" "$run/gui-rollback"
verify_state post-rollback-gui
printf '%s\n' 'PASS: installation, same-version reinstall, removal, exact-byte rollback reinstall, and native GUI pick/restart after both installations.' \
  'The initial synthetic state survived the package lifecycle unchanged; the rollback GUI used a second synthetic workspace. Cross-version upgrade/downgrade was not exercised.' | tee -a "$run/status.txt"
