-- T7.12 con la PARTE 2 (RLS) attiva: l'accesso aperto fa funzionare anche le policy, la chiusura le richiude, nessun dato si perde.
-- u1 approvato con dati; u3 approvato ma email non confermata (con dati); u4 in attesa (nessun dato); u7 rifiutato (creato qui).
\i /sql-tests/helpers.sql
\set u1 '''00000000-0000-0000-0000-000000000001'''
\set u3 '''00000000-0000-0000-0000-000000000003'''
\set u4 '''00000000-0000-0000-0000-000000000004'''
\set u7 '''00000000-0000-0000-0000-000000000007'''
INSERT INTO auth.users (id, email, email_confirmed_at) VALUES ('00000000-0000-0000-0000-000000000007', 'u7@test.invalid', now());
UPDATE public.access_requests SET rejected_at = now() WHERE user_id = :u7;

SELECT pg_temp.ok(pg_temp.n_as(:u4, 'public.wiki_articles') = 0 AND (SELECT pg_temp.try_as(:u4, 'INSERT INTO public.patients (id, user_id) VALUES (''px'', ''00000000-0000-0000-0000-000000000004'')')) = '42501', 'chiuso + parte 2: in attesa non legge la wiki e non crea pazienti');
SELECT public.set_access_open(true, NULL);
SELECT pg_temp.ok(pg_temp.n_as(:u4, 'public.wiki_articles') = 1, 'aperto + parte 2: l''utente in attesa legge la wiki');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u4, 'INSERT INTO public.patients (id, user_id) VALUES (''p-aperto'', ''00000000-0000-0000-0000-000000000004'')')) = '', 'aperto + parte 2: l''utente in attesa crea un proprio paziente');
SELECT pg_temp.ok(pg_temp.n_as(:u4, 'public.patients') = 1, 'aperto + parte 2: lo rilegge');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u4, 'INSERT INTO public.patients (id, user_id) VALUES (''altrui'', ''00000000-0000-0000-0000-000000000001'')')) = '42501', 'aperto + parte 2: NON può creare dati a nome di altri');
SELECT pg_temp.ok(pg_temp.n_as(:u4, 'public.patients') = 1 AND pg_temp.n_as(:u1, 'public.patients') = 2, 'aperto: ognuno vede solo i propri dati (u4 ne ha 1, u1 ne vede 2 con quello creato dal test 20)');
SELECT pg_temp.ok(pg_temp.n_as(:u3, 'public.patients') = 0, 'aperto: email non confermata = nessun dato');
SELECT pg_temp.ok(pg_temp.n_as(:u7, 'public.patients') = 0 AND (SELECT pg_temp.try_as(:u7, 'INSERT INTO public.patients (id, user_id) VALUES (''p-rif'', ''00000000-0000-0000-0000-000000000007'')')) = '42501', 'aperto: il rifiutato resta fuori anche dal database');
SELECT public.set_access_open(false);
SELECT pg_temp.ok(pg_temp.n_as(:u4, 'public.patients') = 0 AND pg_temp.n_as(:u4, 'public.wiki_articles') = 0, 'chiuso: l''utente entrato durante l''apertura non vede più nulla');
SELECT pg_temp.ok((SELECT count(*) FROM public.patients WHERE user_id = :u4) = 1, '…ma i suoi dati ci sono ancora (nulla è stato cancellato)');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u4, 'INSERT INTO public.patients (id, user_id) VALUES (''p2'', ''00000000-0000-0000-0000-000000000004'')')) = '42501', 'chiuso: non può più scrivere');
UPDATE public.access_requests SET approved = true, decided_at = now() WHERE user_id = :u4;
SELECT pg_temp.ok(pg_temp.n_as(:u4, 'public.patients') = 1, 'dopo l''approvazione dell''admin ritrova i dati creati durante l''apertura');
UPDATE public.access_requests SET approved = false, decided_at = NULL WHERE user_id = :u4;
DELETE FROM public.patients WHERE id = 'p-aperto';
DELETE FROM auth.users WHERE id = :u7;
SELECT pg_temp.ok(NOT public.access_open(), 'fine: interruttore SPENTO');
