-- Helper dei test SQL (temporanei: vivono solo nella sessione psql).
CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS DISTINCT FROM true THEN RAISE EXCEPTION 'FALLITO: %', msg; END IF; RAISE NOTICE 'ok  - %', msg; END $$;
-- Conta le righe di una tabella vedendola come utente `uid` (ruolo authenticated + claim JWT), poi torna superuser.
CREATE OR REPLACE FUNCTION pg_temp.n_as(uid uuid, tbl text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', uid::text, true); -- stub di auth.uid() dell'immagine: formato vecchio
  SET LOCAL ROLE authenticated;
  EXECUTE format('SELECT count(*) FROM %s', tbl) INTO n;
  RESET ROLE; RETURN n;
END $$;
-- Esegue `stmt` come utente `uid`; restituisce lo SQLSTATE dell'errore ('' se riesce).
CREATE OR REPLACE FUNCTION pg_temp.try_as(uid uuid, stmt text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', uid::text, true); -- stub di auth.uid() dell'immagine: formato vecchio
  SET LOCAL ROLE authenticated;
  EXECUTE stmt; RESET ROLE; RETURN '';
EXCEPTION WHEN OTHERS THEN RESET ROLE; RETURN SQLSTATE;
END $$;
