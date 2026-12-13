#!/usr/bin/env bash
# Runs the engine and restarts it if it exits.
#
# This is for the event, where the process has to stay up for hours while other
# people use the product. It is deliberately not silent: every restart prints the
# exit code and how long the engine ran, and if it exits five times in a row it
# stops and shows the log instead of pretending everything is fine.
set -u
cd "$(dirname "$0")"

PORT="${PORT:-8787}"
LOG="data/engine.log"
mkdir -p data

fails=0
while true; do
  started=$(date +%s)
  echo "[start.sh] Karo engine up on http://127.0.0.1:${PORT} at $(date '+%H:%M:%S')"
  node_modules/.bin/tsx src/server.ts >>"$LOG" 2>&1 &
  child=$!
  trap 'kill "$child" 2>/dev/null; echo "[start.sh] stopped"; exit 0' INT TERM
  wait "$child"
  code=$?
  ran=$(( $(date +%s) - started ))

  # A run longer than two minutes resets the count: that was a working engine.
  if [ "$ran" -gt 120 ]; then fails=0; fi
  fails=$((fails + 1))

  echo "[start.sh] engine exited after ${ran}s with code ${code}"
  if [ "$fails" -ge 5 ]; then
    echo "[start.sh] STOPPING: five exits in a row. That is a real crash, not a blip."
    echo "[start.sh] last 20 lines of ${LOG}:"
    tail -n 20 "$LOG"
    exit 1
  fi
  echo "[start.sh] restarting in 2s (restart ${fails})"
  sleep 2
done
