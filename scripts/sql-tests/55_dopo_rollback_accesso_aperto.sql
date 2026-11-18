-- Dopo il rollback di T7.12: is_approved() è tornata al corpo della parte 1, l'interruttore non esiste più, nessun dato perso.
\i /sql-tests/helpers.sql
CREATE OR REPLACE FUNCTION pg_temp.appr(uid uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE r boolean; BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', uid::text, true);
  SET LOCAL ROLE authenticated; SELECT public.is_approved() INTO r; RESET ROLE; RETURN r; END $$;
SELECT pg_temp.ok(to_regclass('public.access_settings') IS NULL, 'rollback: tabella access_settings rimossa');
SELECT pg_temp.ok(to_regprocedure('public.access_open()') IS NULL AND to_regprocedure('public.access_status()') IS NULL AND to_regprocedure('public.set_access_open(boolean,integer,uuid,bigint)') IS NULL AND to_regprocedure('public.access_settings_state()') IS NULL, 'rollback: funzioni dell''interruttore rimosse');
SELECT pg_temp.ok(to_regprocedure('public.is_approved()') IS NOT NULL AND (SELECT prosrc NOT LIKE '%access_open%' FROM pg_proc WHERE oid = 'public.is_approved()'::regprocedure), 'rollback: is_approved() esiste ed è tornata al corpo della parte 1');
SELECT pg_temp.ok(pg_temp.appr('00000000-0000-0000-0000-000000000001'), 'rollback: approvato = true');
SELECT pg_temp.ok(NOT pg_temp.appr('00000000-0000-0000-0000-000000000004'), 'rollback: in attesa = false');
SELECT pg_temp.ok(NOT pg_temp.appr('00000000-0000-0000-0000-000000000003'), 'rollback: approvato ma non confermato = false');
SELECT pg_temp.ok((SELECT count(*) FROM public.access_requests) >= 4, 'rollback: access_requests intatta');
SELECT pg_temp.ok(pg_temp.n_as('00000000-0000-0000-0000-000000000001', 'public.patients') >= 1, 'rollback: le policy della parte 2 (che usano is_approved()) funzionano ancora');
