\i /sql-tests/helpers.sql
SELECT pg_temp.ok((SELECT count(*) FROM public.access_requests) = 3 AND (SELECT bool_and(approved) FROM public.access_requests), 'backfill: 3 utenti storici = 3 richieste, tutte approvate');
-- nuovo utente → richiesta in attesa
INSERT INTO auth.users (id, email, email_confirmed_at) VALUES ('00000000-0000-0000-0000-000000000004', 'U4@Test.invalid', now());
SELECT pg_temp.ok((SELECT approved = false AND rejected_at IS NULL AND email = 'u4@test.invalid' FROM public.access_requests WHERE user_id = '00000000-0000-0000-0000-000000000004'), 'nuovo utente: richiesta in attesa, email in minuscolo');
-- il trigger non blocca mai la registrazione, nemmeno se l'inserimento della richiesta fallisce
BEGIN;
ALTER TABLE public.access_requests ADD CONSTRAINT rompi CHECK (false) NOT VALID;
INSERT INTO auth.users (id, email, email_confirmed_at) VALUES ('00000000-0000-0000-0000-000000000099', 'x@test.invalid', now());
SELECT pg_temp.ok(EXISTS (SELECT 1 FROM auth.users WHERE id = '00000000-0000-0000-0000-000000000099') AND NOT EXISTS (SELECT 1 FROM public.access_requests WHERE user_id = '00000000-0000-0000-0000-000000000099'), 'trigger guasto: l''utente viene creato lo stesso (solo WARNING)');
ROLLBACK;
-- is_approved()
CREATE OR REPLACE FUNCTION pg_temp.appr(uid uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE r boolean; BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', uid::text, true);
  SET LOCAL ROLE authenticated; SELECT public.is_approved() INTO r; RESET ROLE; RETURN r; END $$;
SELECT pg_temp.ok(pg_temp.appr('00000000-0000-0000-0000-000000000001'), 'is_approved: utente approvato e confermato = true');
SELECT pg_temp.ok(NOT pg_temp.appr('00000000-0000-0000-0000-000000000004'), 'is_approved: in attesa = false');
SELECT pg_temp.ok(NOT pg_temp.appr('00000000-0000-0000-0000-000000000003'), 'is_approved: approvato ma email NON confermata = false');
SELECT pg_temp.ok(NOT pg_temp.appr('00000000-0000-0000-0000-0000000000aa'), 'is_approved: utente senza riga = false');
UPDATE public.access_requests SET rejected_at = now() WHERE user_id = '00000000-0000-0000-0000-000000000002';
SELECT pg_temp.ok(NOT pg_temp.appr('00000000-0000-0000-0000-000000000002'), 'is_approved: rifiutato (anche con approved=true) = false');
UPDATE public.access_requests SET rejected_at = NULL WHERE user_id = '00000000-0000-0000-0000-000000000002';
-- anon non può nemmeno chiamarla
SELECT pg_temp.ok((SELECT pg_temp.try_as('00000000-0000-0000-0000-000000000001', 'SET LOCAL ROLE anon; SELECT public.is_approved()')) = '42501', 'anon: EXECUTE su is_approved() negato');
-- nessuno si auto-approva né modifica la riga altrui; legge solo la propria
SELECT pg_temp.ok(pg_temp.n_as('00000000-0000-0000-0000-000000000004', 'public.access_requests') = 1, 'utente in attesa legge solo la propria richiesta');
SELECT pg_temp.ok((SELECT pg_temp.try_as('00000000-0000-0000-0000-000000000004', 'UPDATE public.access_requests SET approved = true')) = '42501', 'auto-approvazione negata (nessun GRANT UPDATE)');
SELECT pg_temp.ok((SELECT pg_temp.try_as('00000000-0000-0000-0000-000000000004', 'INSERT INTO public.access_requests (user_id, email, approved) VALUES (gen_random_uuid(), ''z@t.invalid'', true)')) = '42501', 'inserimento di richieste dal client negato');
SELECT pg_temp.ok((SELECT pg_temp.try_as('00000000-0000-0000-0000-000000000004', 'DELETE FROM public.access_requests')) = '42501', 'cancellazione dal client negata');
-- finché la parte 2 non c'è, nessun utente storico perde l'accesso ai propri dati
SELECT pg_temp.ok(pg_temp.n_as('00000000-0000-0000-0000-000000000003', 'public.patients') = 1, 'parte 1 sola: nessun cambiamento per i dati (anche u3 vede ancora i suoi)');
-- cancellare un utente da Auth non è bloccato dalla tabella
DELETE FROM auth.users WHERE id = '00000000-0000-0000-0000-000000000004';
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.access_requests WHERE user_id = '00000000-0000-0000-0000-000000000004'), 'ON DELETE CASCADE: utente cancellato, richiesta rimossa');
INSERT INTO auth.users (id, email, email_confirmed_at) VALUES ('00000000-0000-0000-0000-000000000004', 'u4@test.invalid', now());
