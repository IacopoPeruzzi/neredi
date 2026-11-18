#!/usr/bin/env bash
# Verifica locale completa, SENZA RETE (namespace di rete vuoto): sostituisce la CI (minuti di GitHub Actions esauriti).
# Tipi (anche strictNullChecks sulle cartelle elencate in tsconfig.strict.json) → test con coverage (soglie in vite.config.ts) → build → guardia segreti. Si ferma al primo errore.
# Uso: scripts/verify.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
# Le credenziali elencate in .ai-safety.json sono tolte dall'ambiente PRIMA di avviare tsc/vitest/vite (non solo nel setup dei test).
# Nota: Vite legge comunque un eventuale .env locale (loadEnv in vite.config.ts): niente rete, e dist/ non è tracciato da git.
UNSET=$(python3 -c 'import json;print(" ".join("-u "+n for n in json.load(open(".ai-safety.json")).get("credential_env_to_clear",[])))')
# shellcheck disable=SC2086
scripts/run-offline.sh env $UNSET bash -c '
  set -euo pipefail
  echo "▶ tsc";       npx tsc --noEmit
  echo "▶ tsc (strictNullChecks, cartelle a basso rischio)"; npx tsc --noEmit -p tsconfig.strict.json
  echo "▶ test + coverage"; npx vitest run --coverage
  echo "▶ build";     npm run build >/dev/null
'
echo "▶ secrets-guard"; bash scripts/secrets-guard.sh
echo "✔ verifica locale completata"
