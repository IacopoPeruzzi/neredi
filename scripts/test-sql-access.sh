#!/usr/bin/env bash
# T7.3 — prova le migrazioni di accesso su un Postgres Supabase USA-E-GETTA (container senza rete, rimosso a fine corsa).
# Solo locale e opt-in (non fa parte di verify.sh): richiede Docker e l'immagine public.ecr.aws/supabase/postgres già presente.
# Non tocca nessun servizio reale. Dati sintetici.
set -euo pipefail
cd "$(dirname "$0")/.."
IMG="${SQLTEST_IMAGE:-public.ecr.aws/supabase/postgres:17.6.1.132}"
NAME="didi-sqltest-$$"
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT
docker image inspect "$IMG" >/dev/null 2>&1 || { echo "Immagine $IMG assente: non scarico nulla in automatico." >&2; exit 2; }
docker run -d --rm --name "$NAME" --network none -e POSTGRES_PASSWORD=x -v "$PWD/scripts/sql-tests:/sql-tests:ro" "$IMG" >/dev/null
for _ in $(seq 60); do docker exec "$NAME" pg_isready -U postgres -q 2>/dev/null && break; sleep 1; done
sleep 3
fail=0
run() { echo "── $1"; local out; out=$(docker exec -i "$NAME" psql -U postgres -v ON_ERROR_STOP=1 -q "${@:2}" 2>&1) || fail=1; echo "$out" | grep -E 'ok  -|FALLITO|ERROR|ERRORE' | sed 's/^psql:[^ ]* //' || true; }
# lo stub di auth.users dell'immagine non ha ancora la colonna che GoTrue aggiunge in produzione
docker exec "$NAME" psql -U supabase_admin -d postgres -q -c "ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz" >/dev/null
apply() { docker exec -i "$NAME" psql -U postgres -v ON_ERROR_STOP=1 -q < "$1" >/dev/null 2>"$PWD/.sqltest.err" || { echo "ERRORE applicando $1"; cat .sqltest.err; rm -f .sqltest.err; exit 1; }; }
for f in supabase/migrations/2026062500*.sql supabase/migrations/20260703000009_invite_code.sql supabase/migrations/20261014000010_wiki_sola_lettura.sql supabase/migrations/20261015000020_document_chunks_sequence_grant.sql; do apply "$f"; done
run "dati storici" -f /sql-tests/00_seed.sql
apply supabase/migrations/20261015000030_access_requests.sql
apply supabase/migrations/20261015000030_access_requests.sql   # idempotente
run "dopo la parte 1" -f /sql-tests/10_dopo_parte1.sql
apply supabase/migrations/20261016000060_access_open_switch.sql
apply supabase/migrations/20261016000060_access_open_switch.sql   # idempotente
run "accesso aperto (T7.12)" -f /sql-tests/15_accesso_aperto.sql
# rilanciare la migrazione con l'interruttore ACCESO non lo deve spegnere né azzerare
docker exec "$NAME" psql -U postgres -v ON_ERROR_STOP=1 -q -c "SELECT public.set_access_open(true, NULL)" >/dev/null
apply supabase/migrations/20261016000060_access_open_switch.sql
chk=$(docker exec "$NAME" psql -U postgres -v ON_ERROR_STOP=1 -qtA -c "SELECT CASE WHEN open THEN 'ok  - rilanciare la migrazione con l''interruttore acceso NON lo spegne' ELSE 'FALLITO: la migrazione ha spento l''interruttore' END FROM public.access_settings"); echo "$chk"; case "$chk" in *FALLITO*) fail=1;; esac
docker exec "$NAME" psql -U postgres -v ON_ERROR_STOP=1 -q -c "SELECT public.set_access_open(false)" >/dev/null
apply supabase/migrations/20261015000040_access_enforcement.sql
apply supabase/migrations/20261015000040_access_enforcement.sql   # idempotente
run "dopo la parte 2" -f /sql-tests/20_dopo_parte2.sql
apply supabase/migrations/20261016000050_wiki_chunks.sql
apply supabase/migrations/20261016000050_wiki_chunks.sql   # idempotente
run "wiki_chunks (Fase 6b)" -f /sql-tests/40_wiki_chunks.sql
sed -n '/^-- ── Rollback/,$p' supabase/migrations/20261016000050_wiki_chunks.sql | sed -n '/^-- BEGIN;/,$p' | sed 's/^-- //' > .sqltest-rollback-wiki.sql
apply .sqltest-rollback-wiki.sql
chk=$(docker exec "$NAME" psql -U postgres -v ON_ERROR_STOP=1 -qtA -c "SELECT CASE WHEN to_regclass('public.wiki_chunks') IS NULL AND to_regprocedure('public.match_wiki_chunks(vector,integer)') IS NULL THEN 'ok  - rollback wiki_chunks: tabelle e funzione rimosse' ELSE 'FALLITO: rollback wiki_chunks incompleto' END"); echo "$chk"; case "$chk" in *FALLITO*) fail=1;; esac
rm -f .sqltest-rollback-wiki.sql
run "accesso aperto con RLS (T7.12 + parte 2)" -f /sql-tests/50_accesso_aperto_rls.sql
sed -n '/^-- ── Rollback/,$p' supabase/migrations/20261016000060_access_open_switch.sql | sed -n '/^-- BEGIN;/,$p' | sed 's/^-- //' > .sqltest-rollback-open.sql
apply .sqltest-rollback-open.sql
run "dopo il rollback di T7.12" -f /sql-tests/55_dopo_rollback_accesso_aperto.sql
rm -f .sqltest-rollback-open.sql
# rollback = le righe commentate in fondo alla migrazione, scommentate
sed -n '/^-- ── Rollback/,$p' supabase/migrations/20261015000040_access_enforcement.sql | sed -n '/^-- BEGIN;/,$p' | sed 's/^-- //' > .sqltest-rollback.sql
apply .sqltest-rollback.sql
run "dopo il rollback" -f /sql-tests/30_dopo_rollback.sql
rm -f .sqltest-rollback.sql .sqltest.err
if [ "$fail" = 0 ]; then echo "✔ test SQL superati"; else echo "✘ test SQL FALLITI"; exit 1; fi
