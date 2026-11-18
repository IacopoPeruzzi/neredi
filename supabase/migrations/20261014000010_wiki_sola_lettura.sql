-- 20261014000010_wiki_sola_lettura.sql
-- S6: la wiki diventa di SOLA LETTURA per gli utenti. Si modifica solo da codice/seed con la service role
-- (scripts/seed-wiki.ts, che bypassa la RLS). Prima, qualunque utente autenticato poteva inserire, modificare e cancellare
-- articoli: i titoli della wiki entrano nel prompt di sistema di tutti, quindi era un vettore di manomissione.
-- Idempotente. Non tocca SELECT (policy "read wiki" e GRANT SELECT restano). Da applicare a mano (vedi docs/deploy-wiki-sola-lettura.md).

BEGIN;

DROP POLICY IF EXISTS "auth write wiki" ON public.wiki_articles;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.wiki_articles FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.wiki_articles FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.wiki_articles FROM PUBLIC;

COMMIT;
