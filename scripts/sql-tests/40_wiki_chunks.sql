-- Fase 6b: wiki_chunks / wiki_index_state / match_wiki_chunks, dopo la parte 2 (u1, u2 approvati; u3 email non confermata; u4 in attesa).
\i /sql-tests/helpers.sql
\set u1 '''00000000-0000-0000-0000-000000000001'''
\set u3 '''00000000-0000-0000-0000-000000000003'''
\set u4 '''00000000-0000-0000-0000-000000000004'''
-- Due versioni: v1 (vecchia, 2 chunk) e v2 (attiva, 2 chunk). Vettori sintetici: la dimensione 1024 con un solo valore diverso da zero.
CREATE OR REPLACE FUNCTION pg_temp.vec(i int) RETURNS vector LANGUAGE sql AS $$
  SELECT ('[' || array_to_string(ARRAY(SELECT CASE WHEN g = i THEN 1 ELSE 0 END FROM generate_series(1, 1024) g), ',') || ']')::vector $$;
INSERT INTO public.wiki_chunks (version, source, article_id, article_title, chunk_index, content, embedding) VALUES
  ('v1', 'WIKI:a:0', 'a', 'A', 0, 'vecchio a', pg_temp.vec(1)),
  ('v1', 'WIKI:b:0', 'b', 'B', 0, 'vecchio b', pg_temp.vec(2)),
  ('v2', 'WIKI:a:0', 'a', 'A', 0, 'nuovo a', pg_temp.vec(1)),
  ('v2', 'WIKI:b:0', 'b', 'B', 0, 'nuovo b', pg_temp.vec(2));
-- Senza puntatore: la ricerca non restituisce nulla (la chat si comporta come oggi).
SELECT pg_temp.ok((SELECT count(*) FROM public.match_wiki_chunks(pg_temp.vec(1), 5)) = 0, 'senza wiki_index_state: zero risultati');
INSERT INTO public.wiki_index_state (id, active_version) VALUES (true, 'v2');
SELECT pg_temp.ok((SELECT count(*) FROM public.match_wiki_chunks(pg_temp.vec(1), 5)) = 2, 'versione attiva: solo i 2 chunk di v2');
SELECT pg_temp.ok((SELECT content FROM public.match_wiki_chunks(pg_temp.vec(1), 5) ORDER BY similarity DESC LIMIT 1) = 'nuovo a', 'il più vicino è quello giusto, della versione attiva');
SELECT pg_temp.ok((SELECT round(similarity::numeric, 3) FROM public.match_wiki_chunks(pg_temp.vec(1), 5) ORDER BY similarity DESC LIMIT 1) = 1.000, 'somiglianza coseno 1 per vettori uguali');
SELECT pg_temp.ok((SELECT round(similarity::numeric, 3) FROM public.match_wiki_chunks(pg_temp.vec(1), 5) ORDER BY similarity ASC LIMIT 1) = 0.000, 'somiglianza coseno 0 per vettori ortogonali');
SELECT pg_temp.ok((SELECT count(*) FROM public.match_wiki_chunks(pg_temp.vec(1), 1)) = 1, 'match_count rispettato');
-- Spostare il puntatore cambia subito cosa si vede; cancellare la versione vecchia non rompe nulla.
UPDATE public.wiki_index_state SET active_version = 'v1';
SELECT pg_temp.ok((SELECT content FROM public.match_wiki_chunks(pg_temp.vec(1), 1)) = 'vecchio a', 'puntatore su v1: si vede v1');
UPDATE public.wiki_index_state SET active_version = 'v2';
DELETE FROM public.wiki_chunks WHERE version <> 'v2';
SELECT pg_temp.ok((SELECT count(*) FROM public.wiki_chunks) = 2, 'pulizia delle versioni vecchie');
-- Accesso: approvato legge e cerca, non approvato no, nessuno scrive.
SELECT pg_temp.ok(pg_temp.n_as(:u1, 'public.wiki_chunks') = 2, 'approvato legge wiki_chunks');
SELECT pg_temp.ok(pg_temp.n_as(:u1, 'public.wiki_index_state') = 1, 'approvato legge wiki_index_state');
SELECT pg_temp.ok(pg_temp.n_as(:u4, 'public.wiki_chunks') = 0, 'in attesa: 0 righe in wiki_chunks');
SELECT pg_temp.ok(pg_temp.n_as(:u3, 'public.wiki_chunks') = 0, 'email non confermata: 0 righe in wiki_chunks');
DO $$ DECLARE n bigint; BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-000000000004', 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.match_wiki_chunks(pg_temp.vec(1), 5);
  RESET ROLE;
  PERFORM pg_temp.ok(n = 0, 'in attesa: la ricerca restituisce 0 risultati');
END $$;
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u1, 'INSERT INTO public.wiki_chunks (version, source, article_id, article_title, chunk_index, content, embedding) VALUES (''x'',''x'',''x'',''x'',0,''x'',NULL)')) IN ('42501'), 'approvato: non può inserire in wiki_chunks');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u1, 'UPDATE public.wiki_chunks SET content = ''manomesso''')) = '42501', 'approvato: non può modificare wiki_chunks');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u1, 'DELETE FROM public.wiki_chunks')) = '42501', 'approvato: non può cancellare wiki_chunks');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u1, 'UPDATE public.wiki_index_state SET active_version = ''x''')) = '42501', 'approvato: non può spostare il puntatore');
SELECT pg_temp.ok((SELECT content FROM public.wiki_chunks WHERE source = 'WIKI:a:0') = 'nuovo a', 'contenuto integro');
DO $$ DECLARE n bigint; BEGIN
  SET LOCAL ROLE anon;
  BEGIN SELECT count(*) INTO n FROM public.wiki_chunks; EXCEPTION WHEN insufficient_privilege THEN n := -1; END;
  RESET ROLE;
  PERFORM pg_temp.ok(n = -1, 'anon: nessun accesso a wiki_chunks');
END $$;
-- Una sola riga di stato.
DO $$ BEGIN
  BEGIN INSERT INTO public.wiki_index_state (id, active_version) VALUES (false, 'zz'); PERFORM pg_temp.ok(false, 'id=false rifiutato');
  EXCEPTION WHEN check_violation THEN PERFORM pg_temp.ok(true, 'wiki_index_state: id=false rifiutato (una sola riga)'); END;
END $$;
-- service_role scrive.
DO $$ BEGIN
  SET LOCAL ROLE service_role;
  INSERT INTO public.wiki_chunks (version, source, article_id, article_title, chunk_index, content, embedding) VALUES ('v3','WIKI:c:0','c','C',0,'c', pg_temp.vec(3));
  RESET ROLE;
  PERFORM pg_temp.ok((SELECT count(*) FROM public.wiki_chunks WHERE version = 'v3') = 1, 'service_role può scrivere wiki_chunks');
END $$;
