#!/usr/bin/env bash
# Esegue un comando SENZA RETE a livello di sistema (namespace di rete vuoto, con il solo loopback).
# Se l'isolamento non è possibile NON esegue nulla (nessun ripiego): i blocchi nei test sono un secondo
# livello, non un sostituto. Uso: scripts/run-offline.sh pytest -q
set -euo pipefail
(($#)) || { echo "Uso: run-offline.sh <comando...>" >&2; exit 2; }
# Il loopback deve funzionare (container locali, TestClient): se non si riesce ad attivarlo ci si ferma.
# RUN_OFFLINE_NO_LOOPBACK=1 per proseguire consapevolmente senza (la rete esterna resta comunque isolata).
inner='if ! ip link set lo up >/dev/null 2>&1; then [ "${RUN_OFFLINE_NO_LOOPBACK:-}" = 1 ] || { echo "run-offline: impossibile attivare il loopback (manca iproute2?)" >&2; exit 3; }; fi; exec "$@"'
if unshare -rn true 2>/dev/null; then
  exec unshare -rn -- bash -c "$inner" bash "$@"
elif sudo -n true 2>/dev/null && sudo -n unshare -n true 2>/dev/null; then  # runner CI con userns ristretti
  exec sudo -n unshare -n -- env "PATH=$PATH" "HOME=$HOME" "RUN_OFFLINE_NO_LOOPBACK=${RUN_OFFLINE_NO_LOOPBACK:-}" bash -c "$inner" bash "$@"
fi
echo "run-offline: impossibile isolare la rete (nessun unshare utilizzabile). NON eseguo il comando." >&2
exit 3
