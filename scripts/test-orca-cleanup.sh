#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/orca-cleanup.sh

# The caller provides a disposable directory. Keep failure evidence for CI.
out=${1:?expected a temporary directory}
mkdir -p "$out"

if [[ ${2:-} == session ]]; then
    children=()
    trap cleanup_orca_session EXIT
    sleep 45 &
    children+=("$!")
    echo "$!" > "$out/helper"
    # This child belongs to the shell but not to the Orca harness.
    sleep 45 &
    echo "$!" > "$out/unrelated"
    (
        trap '' TERM
        echo ready > "$out/ready"
        exec sleep 45
    ) &
    orca_pid=$!
    echo "$orca_pid" > "$out/reader"
    for _ in {1..100}; do
        if [[ -s $out/ready ]]; then exit "$3"; fi
        sleep 0.02
    done
    exit 2
fi

for expected in 0 17; do
    dir=$(mktemp -d "$out/session.XXXXXX")
    actual=0
    timeout 15 bash "$0" "$dir" session "$expected" > "$dir/session.log" 2>&1 || actual=$?
    cat "$dir/session.log"
    # Check the unrelated process before stopping our fixture.
    other=$(<"$dir/unrelated")
    kill -0 "$other"
    kill "$other"
    [[ $actual == "$expected" ]]
    for label in reader helper; do
        pid=$(<"$dir/$label")
        if kill -0 "$pid" 2>/dev/null; then
            echo "$label $pid survived cleanup" >&2
            exit 1
        fi
    done
    grep -q 'did not stop after TERM' "$dir/session.log"
    echo "Orca cleanup preserved status $actual and the unregistered process"
done
