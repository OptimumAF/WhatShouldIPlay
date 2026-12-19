#!/usr/bin/env bash
# Sourced from the private Xvfb session. Only manage jobs this shell started.
stop_orca_helpers() {
    local pid tick running
    local -A owned=()
    for pid in "$@"; do owned[$pid]=1; done
    for tick in {0..50}; do
        running=0
        for pid in $(jobs -pr; jobs -ps); do
            [[ -v owned[$pid] ]] || continue
            running=1
            if (( tick == 0 )); then
                kill -TERM "$pid" 2>/dev/null || true
            elif (( tick == 30 )); then
                echo "Orca test helper $pid did not stop after TERM. Sending KILL." >&2
                kill -KILL "$pid" 2>/dev/null || true
            fi
        done
        if (( ! running )); then
            # A stopped service's exit code is independent of the journey.
            for pid in "$@"; do wait "$pid" 2>/dev/null || true; done
            return 0
        fi
        sleep 0.1
    done
    echo "Orca test helpers still running after cleanup" >&2
    return 1
}

cleanup_orca_session() {
    local status=$?
    # Let the reader disconnect while its speech and audio services still run.
    if [[ -n ${orca_pid:-} ]]; then
        stop_orca_helpers "$orca_pid" || status=1
    fi
    stop_orca_helpers "${children[@]}" || status=1
    exit "$status"
}
