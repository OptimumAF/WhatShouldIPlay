#!/usr/bin/env bash
set -euo pipefail

# Run against the production preview in a disposable Ubuntu CI desktop.
cd "$(dirname "$0")/.."
mkdir -p "$1"
export WSIP_ORCA_EVIDENCE="$(realpath "$1")"
if [[ ${WSIP_ORCA_SESSION:-} != 1 ]]; then
    export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-${XDG_CACHE_HOME:-$HOME/.cache}/ms-playwright}"
    session="$(mktemp -d /tmp/wsip-orca.XXXXXX)"
    export HOME="$session/home"
    export XDG_RUNTIME_DIR="$session/runtime"
    export XDG_CONFIG_HOME="$session/config"
    export XDG_DATA_HOME="$session/data"
    export XDG_CACHE_HOME="$session/cache"
    mkdir -p "$HOME" "$XDG_RUNTIME_DIR" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_CACHE_HOME"
    chmod 700 "$XDG_RUNTIME_DIR"
    unset DBUS_SESSION_BUS_ADDRESS AT_SPI_BUS_ADDRESS PULSE_SERVER SPEECHD_ADDRESS
    export PULSE_RUNTIME_PATH="$XDG_RUNTIME_DIR/pulse"
    export PULSE_SERVER="unix:$PULSE_RUNTIME_PATH/native"
    export GSETTINGS_BACKEND=memory
    export NO_AT_BRIDGE=0
    export LANG=C.UTF-8
    export LC_ALL=C.UTF-8
    export WSIP_ORCA_SESSION=1
    exec xvfb-run -a -s "-screen 0 1440x1000x24 -nolisten tcp" \
        dbus-run-session -- bash "$0" "$WSIP_ORCA_EVIDENCE"
fi

out="$WSIP_ORCA_EVIDENCE"
children=()
cleanup() {
    for pid in "${children[@]}"; do
        kill "$pid" 2>/dev/null || true
    done
    wait || true
}
trap cleanup EXIT

{
    orca --version
    speech-dispatcher --version
    node --version
    dpkg-query -W orca at-spi2-core speech-dispatcher speech-dispatcher-espeak-ng
} > "$out/versions.txt"

openbox > "$out/openbox.log" 2>&1 &
children+=("$!")
bus="$(gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus --method org.a11y.Bus.GetAddress)"
export AT_SPI_BUS_ADDRESS="$(printf '%s' "$bus" | sed -E "s/^\('([^']+)',\)$/\1/")"
[[ "$AT_SPI_BUS_ADDRESS" == unix:* ]]
gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus \
    --method org.freedesktop.DBus.Properties.Set org.a11y.Status IsEnabled '<true>'
gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus \
    --method org.freedesktop.DBus.Properties.Set org.a11y.Status ScreenReaderEnabled '<true>'

# Synthesize using eSpeak NG into a private null audio sink. The speech log
# records the actual utterances handed off by Orca, not the application's DOM.
pulseaudio --daemonize=no --exit-idle-time=-1 > "$out/pulseaudio.log" 2>&1 &
children+=("$!")
for _ in {1..40}; do
    if pactl info >/dev/null 2>&1; then break; fi
    sleep 0.25
done
pactl load-module module-null-sink sink_name=wsip_orca > "$out/pulse-sink.txt"
pactl set-default-sink wsip_orca
export SPEECHD_ADDRESS="unix_socket:$XDG_RUNTIME_DIR/speechd.sock"
speech-dispatcher -s -t 0 -S "$XDG_RUNTIME_DIR/speechd.sock" > "$out/speech-dispatcher.log" 2>&1 &
children+=("$!")
for _ in {1..40}; do
    if [[ -S "$XDG_RUNTIME_DIR/speechd.sock" ]]; then break; fi
    sleep 0.25
done
timeout 15 spd-say --wait -o espeak-ng "Speech synthesis preflight"
printf '%s\n' 'eSpeak NG synthesis preflight completed' >> "$out/versions.txt"

prefs="$XDG_DATA_HOME/orca"
mkdir -p "$prefs"
cp scripts/orca-customizations.py "$prefs/orca-customizations.py"
orca --user-prefs="$prefs" --speech-system=speechdispatcherfactory --debug \
    --debug-file="$out/orca-debug.log" > "$out/orca-process.log" 2>&1 &
orca_pid="$!"
children+=("$orca_pid")
for _ in {1..60}; do
    kill -0 "$orca_pid"
    if grep -q 'SPEECH DISPATCHER: Speaking ' "$out/orca-debug.log" 2>/dev/null; then break; fi
    sleep 0.25
done
kill -0 "$orca_pid"

node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4173 --strictPort > "$out/preview.log" 2>&1 &
children+=("$!")
for _ in {1..40}; do
    if curl -fsS http://127.0.0.1:4173/ >/dev/null; then break; fi
    sleep 0.25
done
curl -fsS http://127.0.0.1:4173/ >/dev/null
node scripts/orca-web.mjs
