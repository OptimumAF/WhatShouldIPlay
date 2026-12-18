#!/usr/bin/env bash
# Run only on the disposable Linux CI host after the native release build.
# Usage: bash scripts/test-native-linux.sh EXE ARTIFACT_DIRECTORY
set -euo pipefail

if [[ $# -ne 2 ]]; then
  echo "Usage: $0 EXE ARTIFACT_DIRECTORY" >&2
  exit 2
fi
if [[ "$(uname -s)" != Linux ]]; then
  echo "The native Linux GUI smoke requires a Linux host." >&2
  exit 2
fi

binary=$(realpath -m -- "$1")
output=$(realpath -m -- "$2")
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
umask 077
mkdir -p -- "$output"
run=$(mktemp -d -- "$output/run.XXXXXXXX")
echo "Linux native smoke evidence: $run"

unavailable() {
  printf '%s\n' "$1" | tee "$run/unavailable.txt" >&2
  printf '{"status":"unavailable","exitCode":2}\n' > "$run/runner-status.json"
  exit 2
}

[[ -f "$binary" && -x "$binary" ]] || unavailable "Native release executable not found: $binary"
for command in xvfb-run Xvfb xauth dbus-run-session gdbus openbox wmctrl timeout; do
  command -v "$command" >/dev/null || unavailable "Required Linux smoke tool unavailable: $command"
done
if ! /usr/bin/python3 -c 'import gi; gi.require_version("Atspi", "2.0"); from gi.repository import Atspi'; then
  unavailable "The distro Python AT-SPI introspection binding is unavailable."
fi

# Only the test process and its children receive these settings. The D-Bus and
# X11 sessions are private to this invocation, and application state uses the
# fresh synthetic directory. No pre-existing launcher, account or library is used.
mkdir -p -- "$run/state" "$run/config" "$run/cache" "$run/data"
# Keep Unix socket paths short even when the checked-out repository path is
# long. These private runner-temporary directories belong to the CI session.
runtime=$(mktemp -d -- "${RUNNER_TEMP:-/tmp}/wsip-gui.XXXXXXXX")
mkdir -p -- "$runtime/runtime" "$runtime/tmp"
chmod 700 "$runtime/runtime"
export WSIP_DATA_DIR="$run/state"
export XDG_CONFIG_HOME="$run/config"
export XDG_CACHE_HOME="$run/cache"
export XDG_DATA_HOME="$run/data"
export XDG_RUNTIME_DIR="$runtime/runtime"
export TMPDIR="$runtime/tmp"
export GSETTINGS_BACKEND=memory
export GDK_BACKEND=x11
export NO_AT_BRIDGE=0
export ACCESSIBILITY_ENABLED=1
export LIBGL_ALWAYS_SOFTWARE=1
export WEBKIT_DISABLE_DMABUF_RENDERER=1
unset WAYLAND_DISPLAY AT_SPI_BUS_ADDRESS WEBKIT_A11Y_BUS_ADDRESS
export http_proxy=http://127.0.0.1:9
export https_proxy="$http_proxy"
export all_proxy="$http_proxy"
export no_proxy=localhost,127.0.0.1,::1
export HTTP_PROXY="$http_proxy" HTTPS_PROXY="$https_proxy" ALL_PROXY="$all_proxy" NO_PROXY="$no_proxy"
export LC_ALL=C.UTF-8
export PYTHONUNBUFFERED=1
export PYTHONDONTWRITEBYTECODE=1

# An outer cap also covers unexpected blocking calls in GLib/WebKit. On normal
# completion the Python runner closes the actual native window via its private
# Openbox session and verifies the release executable exits with code zero.
status=0
timeout --signal=TERM --kill-after=10s 150s \
  xvfb-run -a -s '-screen 0 1280x900x24 -nolisten tcp' \
  dbus-run-session -- /usr/bin/python3 "$script_dir/test-native-linux.py" "$binary" "$run" \
  2>&1 | tee "$run/runner.log" || status=$?

case "$status" in
  0) outcome=pass ;;
  2) outcome=unavailable ;;
  124|137) outcome=timeout ;;
  *) outcome=fail ;;
esac
printf '{"status":"%s","exitCode":%d}\n' "$outcome" "$status" > "$run/runner-status.json"
echo "Linux native smoke: $outcome ($status); artifacts: $run"
exit "$status"
