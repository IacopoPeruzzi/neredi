#!/usr/bin/env bash
# Prove contro uno stack Supabase LOCALE USA-E-GETTA (CLI + Docker), mai contro la produzione.
# Opt-in (non fa parte di verify.sh). Cosa prova, con login e JWT VERI: migrazioni 1-14 su DB vuoto, RLS della parte 2, trigger delle
# richieste, Edge Function `admin-access` (approva/rifiuta/revoca, concorrenza, 401/403/409), `check-invite` inerte e il 403 di approvazione
# in 8 function che lo hanno. NON prova: Drive, gateway AI, OAuth Google .
# Sicurezza: cartella temporanea fuori dal repo, project_id UNICO per corsa e porte proprie (55xxx), chiavi locali di default, dati sintetici; a fine corsa
# `supabase stop --no-backup` e la cartella sparisce. Non esegue login/link/deploy: la CLI non parla con nessun progetto reale.
# LIMITE NOTO sull'uscita di rete: il runtime delle Edge Function scarica i moduli Deno da CDN pubbliche (deno.land, esm.sh) e l'uscita non si può
# chiudere (si rompe l'avvio). Le prove si fermano PRIMA di Drive/AI (utenti in attesa → 403), quindi non partono chiamate a Google/AI; solo se il
# controllo di approvazione fosse ROTTO una function potrebbe tentare un token Drive con credenziali finte (rifiutato da Google, nessun dato).
# Richiede: docker, supabase CLI, node. Le immagini Supabase si scaricano da registri pubblici solo se mancano (nessun dato nostro esce).
set -euo pipefail
cd "$(dirname "$0")/.."
REPO="$PWD"
command -v docker >/dev/null && command -v supabase >/dev/null && command -v node >/dev/null && command -v ss >/dev/null || { echo "servono docker, supabase CLI, node e ss" >&2; exit 2; }
LISTEN="$(ss -ltn)" || { echo "impossibile controllare le porte (ss fallito): non parto" >&2; exit 2; }
for p in 55320 55321 55322 55323 55324 55329 58083; do
  if grep -q ":$p " <<<"$LISTEN"; then echo "porta $p occupata: un altro stack gira già, non lo tocco. Fermalo o cambia le porte." >&2; exit 2; fi
done
WORK="$(mktemp -d)"
FNPID=""
STARTED=""
cleanup() {
  [ -n "$FNPID" ] && kill "$FNPID" 2>/dev/null || true
  if [ -n "$STARTED" ] && ! (cd "$WORK" && supabase stop --no-backup >/dev/null 2>&1); then
    echo "⚠ CLEANUP INCOMPLETO: lo stack usa-e-getta potrebbe essere ancora attivo. Cartella conservata: $WORK" >&2
    echo "  Fermalo con:  cd $WORK && supabase stop --no-backup   (poi rm -rf $WORK)" >&2
    return 0
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT
cd "$WORK"
supabase init --force >/dev/null 2>&1
mkdir -p supabase/migrations && cp "$REPO"/supabase/migrations/*.sql supabase/migrations/
mkdir -p supabase/functions && cp -r "$REPO"/supabase/functions/* supabase/functions/
PID="didiug$(basename "$WORK" | tr -dc 'a-zA-Z0-9' | tr 'A-Z' 'a-z')"
PID="$PID" python3 - <<'PY'
import re,os
PID=os.environ['PID']
p='supabase/config.toml'; s=open(p).read()
s=re.sub(r'project_id = ".*"','project_id = "'+PID+'"',s,count=1)
for sec,key,val in [('api','port',55321),('db','port',55322),('db','shadow_port',55320),('studio','port',55323),('inbucket','port',55324),('db.pooler','port',55329),('edge_runtime','inspector_port',58083)]:
    s=re.sub(r'(\['+re.escape(sec)+r'\][^\[]*?'+key+r' = )\d+',r'\g<1>'+str(val),s,count=1,flags=re.S)
s=re.sub(r'(\[analytics\][^\[]*?enabled = )true',r'\g<1>false',s,count=1,flags=re.S)
open(p,'w').write(s)
PY
# segreti FINTI: la verifica di approvazione scatta prima di qualunque chiamata a Drive; nessuna chiave AI è configurata
# Segreti Drive FINTI ma non vuoti: servono perché le function arrivino al controllo di approvazione (che precede ogni chiamata a Drive).
printf 'GOOGLE_DRIVE_CLIENT_ID=finto\nGOOGLE_DRIVE_CLIENT_SECRET=finto\nGOOGLE_DRIVE_REFRESH_TOKEN=finto\n' > supabase/functions/.env
echo "▶ avvio dello stack locale (migrazioni incluse)"
STARTED=1
supabase start -x studio,imgproxy,vector,logflare,realtime,storage-api,mailpit,postgres-meta,supavisor >"$WORK/start.log" 2>&1 || { echo "avvio fallito:" >&2; tail -15 "$WORK/start.log" >&2; exit 1; }
echo "▶ avvio delle Edge Function"
supabase functions serve --env-file supabase/functions/.env >"$WORK/fn.log" 2>&1 &
FNPID=$!
for _ in $(seq 60); do grep -q "Serving functions" "$WORK/fn.log" 2>/dev/null && break; sleep 1; done
sleep 4
unset API_URL ANON_KEY SERVICE_ROLE_KEY   # mai ereditare chiavi/URL dall'ambiente: potrebbero puntare a un altro stack
ENVOUT="$(supabase status -o env)" || { echo "supabase status fallito: non parto" >&2; exit 1; }
eval "$(grep -E '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY)=' <<<"$ENVOUT")"
[ "${API_URL:-}" = "http://127.0.0.1:55321" ] && [ -n "${ANON_KEY:-}" ] && [ -n "${SERVICE_ROLE_KEY:-}" ] || { echo "stack inatteso (URL/chiavi): non parto" >&2; exit 1; }
export API_URL ANON_KEY SERVICE_ROLE_KEY
echo "▶ prove"
node "$REPO/scripts/local-stack/run.mjs"
