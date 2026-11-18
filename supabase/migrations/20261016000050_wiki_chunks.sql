-- 20261016000050_wiki_chunks.sql
-- Fase 6b — RAG sulla wiki: indice dei chunk della wiki con embedding, ricerca per somiglianza coseno, pubblicazione a versioni.
-- PREREQUISITO: parte 1 degli accessi (20261015000030_access_requests.sql, `is_approved()`), già applicata.
-- Da applicare a mano nel SQL Editor di Supabase. Idempotente. Rollback in fondo. SOLO ADDITIVA: crea 2 tabelle e 1 funzione nuove;
-- non tocca wiki_articles, document_chunks, policy esistenti, né dati. Finché `wiki_chunks` è vuota o `wiki_index_state` non ha righe,
-- la ricerca restituisce zero risultati e la chat si comporta come oggi.
--
-- Scelte:
--  * Scrittura SOLO con la service role (script scripts/wiki-index/publish.ts, lanciato dalla responsabile): nessun INSERT/UPDATE/DELETE
--    per authenticated/anon. La wiki si modifica solo da codice (decisione D1, 16/10/2026).
--  * Lettura solo agli utenti approvati (RLS con is_approved()), come per le altre tabelle dopo la parte 2.
--  * Versioni: i chunk di una versione nuova sono invisibili finché `wiki_index_state.active_version` non punta a loro; la ricerca legge
--    solo la versione attiva. Se una pubblicazione si interrompe a metà, la ricerca continua a usare l'indice precedente.
--  * Nessun indice ANN: ~1000 righe, la scansione esatta è più veloce e dà risultati esatti.
--  * La ricerca è SECURITY INVOKER (RLS attiva) e ritorna la similarità coseno (1 - distanza), non un punteggio RRF: la soglia di
--    pertinenza si calibra su questa scala (scripts/wiki-index/calibra.ts).
--  * Dimensione 1024 e spazio vettoriale come `document_chunks` (gemini-embedding-001 troncato ai primi 1024 valori, non normalizzato).

BEGIN;

CREATE TABLE IF NOT EXISTS public.wiki_chunks (
  id            bigserial PRIMARY KEY,
  version       text    NOT NULL,
  source        text    NOT NULL,            -- WIKI:<id articolo>:<indice>, distinta dalle fonti dei documenti del paziente
  article_id    text    NOT NULL,            -- = wiki_articles.id (senza FK: l'indice è una copia pubblicata, non un vincolo)
  article_title text    NOT NULL,
  chunk_index   integer NOT NULL,
  content       text    NOT NULL,
  embedding     vector(1024) NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (version, source)
);
COMMENT ON TABLE public.wiki_chunks IS 'Indice RAG della wiki (Fase 6b). Scritto solo dalla service role; la ricerca legge la versione di wiki_index_state.';

CREATE TABLE IF NOT EXISTS public.wiki_index_state (
  id             boolean PRIMARY KEY DEFAULT true CHECK (id),   -- una sola riga
  active_version text NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.wiki_index_state IS 'Puntatore alla versione attiva di wiki_chunks (pubblicazione atomica).';

ALTER TABLE public.wiki_chunks      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wiki_index_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read wiki chunks" ON public.wiki_chunks;
CREATE POLICY "read wiki chunks" ON public.wiki_chunks FOR SELECT TO authenticated USING ((SELECT public.is_approved()));
DROP POLICY IF EXISTS "read wiki index state" ON public.wiki_index_state;
CREATE POLICY "read wiki index state" ON public.wiki_index_state FOR SELECT TO authenticated USING ((SELECT public.is_approved()));

REVOKE ALL ON public.wiki_chunks, public.wiki_index_state FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.wiki_chunks, public.wiki_index_state TO authenticated;
GRANT ALL ON public.wiki_chunks, public.wiki_index_state TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.wiki_chunks_id_seq TO service_role;

-- Ricerca per somiglianza coseno sulla versione attiva. match_count limitato a 20 (la chat ne usa ~3).
CREATE OR REPLACE FUNCTION public.match_wiki_chunks (
  query_embedding vector(1024),
  match_count int DEFAULT 5
)
RETURNS TABLE (
  source text,
  article_id text,
  article_title text,
  chunk_index int,
  content text,
  similarity float
)
LANGUAGE sql STABLE
AS $$
  SELECT c.source, c.article_id, c.article_title, c.chunk_index, c.content,
         (1 - (c.embedding <=> query_embedding))::float AS similarity
  FROM public.wiki_chunks c
  JOIN public.wiki_index_state s ON s.id AND s.active_version = c.version
  ORDER BY c.embedding <=> query_embedding
  LIMIT LEAST(GREATEST(match_count, 1), 20);
$$;
REVOKE ALL ON FUNCTION public.match_wiki_chunks(vector, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_wiki_chunks(vector, int) TO authenticated, service_role;

COMMIT;

-- ── Controlli DOPO (sola lettura) ───────────────────────────────────────────────────────────────────────────────────────
-- 1) select count(*) from public.wiki_chunks;            -- 0 finché non lanci scripts/wiki-index/publish.ts --apply
-- 2) select tablename, policyname, cmd, roles from pg_policies where tablename in ('wiki_chunks','wiki_index_state');   -- solo SELECT
-- 3) dopo la pubblicazione: select active_version, (select count(*) from public.wiki_chunks) from public.wiki_index_state;
--
-- ── Rollback (non tocca altro; la chat torna a funzionare come oggi, perché rag-search ignora una wiki senza risultati) ───────
-- BEGIN;
-- DROP FUNCTION IF EXISTS public.match_wiki_chunks(vector, int);
-- DROP TABLE IF EXISTS public.wiki_index_state;
-- DROP TABLE IF EXISTS public.wiki_chunks;
-- COMMIT;
