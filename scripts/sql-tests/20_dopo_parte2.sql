\i /sql-tests/helpers.sql
\set u1 '''00000000-0000-0000-0000-000000000001'''
\set u2 '''00000000-0000-0000-0000-000000000002'''
\set u3 '''00000000-0000-0000-0000-000000000003'''
\set u4 '''00000000-0000-0000-0000-000000000004'''
-- Approvato: vede solo i propri dati.
SELECT pg_temp.ok(pg_temp.n_as(:u1, t) = 1, 'approvato u1 vede i propri dati in ' || t) FROM unnest(ARRAY['public.patients','public.sessions','public.patient_documents','public.document_texts','public.document_chunks']) t;
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u1, 'INSERT INTO public.patients (id, user_id) VALUES (''nuovo'', ''00000000-0000-0000-0000-000000000001'')')) = '', 'approvato: può creare un proprio paziente');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u1, 'INSERT INTO public.patients (id, user_id) VALUES (''altrui'', ''00000000-0000-0000-0000-000000000002'')')) = '42501', 'approvato: non può creare pazienti a nome di altri');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u1, 'UPDATE public.patients SET user_id = ''00000000-0000-0000-0000-000000000002'' WHERE id = ''nuovo''')) = '42501', 'approvato: non può cedere un paziente a un altro utente');
-- In attesa (nessun dato), email non confermata (con dati), rifiutato (con dati): zero in lettura e scrittura.
SELECT pg_temp.ok(pg_temp.n_as(:u3, t) = 0, 'email non confermata u3: 0 righe in ' || t) FROM unnest(ARRAY['public.patients','public.sessions','public.patient_documents','public.document_texts','public.document_chunks']) t;
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u4, 'INSERT INTO public.patients (id, user_id) VALUES (''x4'', ''00000000-0000-0000-0000-000000000004'')')) = '42501', 'in attesa: non può creare dati');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u3, 'UPDATE public.patients SET id = id')) = '' AND (SELECT count(*) FROM public.patients WHERE user_id = :u3) = 1, 'non approvato: UPDATE non tocca nulla (0 righe visibili), dato integro');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u3, 'DELETE FROM public.patients')) = '' AND (SELECT count(*) FROM public.patients WHERE user_id = :u3) = 1, 'non approvato: DELETE non cancella nulla');
-- Revoca immediata e reversibile.
UPDATE public.access_requests SET rejected_at = now() WHERE user_id = :u2;
SELECT pg_temp.ok(pg_temp.n_as(:u2, t) = 0, 'rifiutato u2: 0 righe in ' || t) FROM unnest(ARRAY['public.patients','public.sessions','public.patient_documents','public.document_texts','public.document_chunks']) t;
UPDATE public.access_requests SET rejected_at = NULL WHERE user_id = :u2;
SELECT pg_temp.ok(pg_temp.n_as(:u2, 'public.patients') = 1, 'riapprovato u2: i dati tornano subito, intatti');
-- Wiki: solo approvati, mai scrittura.
SELECT pg_temp.ok(pg_temp.n_as(:u1, 'public.wiki_articles') = 1, 'wiki: approvato legge');
SELECT pg_temp.ok(pg_temp.n_as(:u4, 'public.wiki_articles') = 0, 'wiki: in attesa non legge');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u1, 'INSERT INTO public.wiki_articles (id, title, content) VALUES (''w2'', ''t'', ''c'')')) = '42501', 'wiki: nemmeno l''approvato scrive (S6)');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u1, 'SET LOCAL ROLE anon; SELECT count(*) FROM public.wiki_articles')) IN ('', '42501'), 'wiki: anon (ok se negato)');
DO $$ DECLARE n bigint; BEGIN
  SET LOCAL ROLE anon; SELECT count(*) INTO n FROM public.wiki_articles; RESET ROLE;
  PERFORM pg_temp.ok(n = 0, 'wiki: anon vede 0 righe');
END $$;
-- service_role bypassa la RLS (seed, Edge Function admin).
DO $$ DECLARE n bigint; BEGIN
  SET LOCAL ROLE service_role; SELECT count(*) INTO n FROM public.patients; RESET ROLE;
  PERFORM pg_temp.ok(n >= 4, 'service_role: vede tutti i pazienti');
END $$;
-- Le uniche policy sulle tabelle protette sono quelle attese (nessun bypass PERMISSIVE).
SELECT pg_temp.ok((SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename IN ('patients','sessions','patient_documents','document_texts','document_chunks','wiki_articles')) = 6, 'esattamente 6 policy sulle tabelle protette');
SELECT pg_temp.ok((SELECT bool_and(qual LIKE '%is_approved%') FROM pg_policies WHERE schemaname='public' AND tablename IN ('patients','sessions','patient_documents','document_texts','document_chunks','wiki_articles')), 'tutte le policy richiamano is_approved()');
