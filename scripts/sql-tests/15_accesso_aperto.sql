-- T7.12: interruttore «accesso aperto». Stato di partenza (dopo parte 1 + migrazione T7.12, parte 2 NON ancora applicata):
-- u1, u2 approvati e confermati; u3 approvato ma email NON confermata; u4 in attesa. Aggiungiamo u5 (in attesa, email non confermata),
-- u6 (confermato, SENZA riga di richiesta) e u7 (confermato, RIFIUTATO).
\i /sql-tests/helpers.sql
\set u1 '''00000000-0000-0000-0000-000000000001'''
\set u3 '''00000000-0000-0000-0000-000000000003'''
\set u4 '''00000000-0000-0000-0000-000000000004'''
\set u5 '''00000000-0000-0000-0000-000000000005'''
\set u6 '''00000000-0000-0000-0000-000000000006'''
\set u7 '''00000000-0000-0000-0000-000000000007'''
CREATE OR REPLACE FUNCTION pg_temp.appr(uid uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE r boolean; BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', uid::text, true);
  SET LOCAL ROLE authenticated; SELECT public.is_approved() INTO r; RESET ROLE; RETURN r; END $$;
CREATE OR REPLACE FUNCTION pg_temp.stat(uid uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb; BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', uid::text, true);
  SET LOCAL ROLE authenticated; SELECT public.access_status() INTO r; RESET ROLE; RETURN r; END $$;

INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('00000000-0000-0000-0000-000000000005', 'u5@test.invalid', NULL),
  ('00000000-0000-0000-0000-000000000006', 'u6@test.invalid', now()),
  ('00000000-0000-0000-0000-000000000007', 'u7@test.invalid', now());
DELETE FROM public.access_requests WHERE user_id = :u6;
UPDATE public.access_requests SET rejected_at = now() WHERE user_id = :u7;

-- ── SPENTO (stato iniziale) = comportamento di prima ────────────────────────────────────────────────────────────
SELECT pg_temp.ok((SELECT open = false AND open_until IS NULL FROM public.access_settings) AND NOT public.access_open(), 'stato iniziale: interruttore SPENTO');
SELECT pg_temp.ok((SELECT count(*) FROM public.access_settings) = 1, 'una sola riga di impostazioni');
SELECT pg_temp.ok(pg_temp.appr('00000000-0000-0000-0000-000000000001'), 'spento: approvato e confermato = true');
SELECT pg_temp.ok(pg_temp.appr('00000000-0000-0000-0000-000000000002'), 'spento: secondo approvato = true');
SELECT pg_temp.ok(NOT pg_temp.appr(:u3), 'spento: approvato ma email non confermata = false');
SELECT pg_temp.ok(NOT pg_temp.appr(:u4), 'spento: in attesa = false');
SELECT pg_temp.ok(NOT pg_temp.appr(:u5), 'spento: in attesa e non confermato = false');
SELECT pg_temp.ok(NOT pg_temp.appr(:u6), 'spento: senza riga = false');
SELECT pg_temp.ok(NOT pg_temp.appr(:u7), 'spento: rifiutato = false');
SELECT pg_temp.ok(NOT pg_temp.appr('00000000-0000-0000-0000-0000000000aa'), 'spento: utente inesistente = false');
SELECT pg_temp.ok(pg_temp.stat(:u1) = '{"approved": true, "rejected": false}'::jsonb, 'access_status: approvato');
SELECT pg_temp.ok(pg_temp.stat(:u4) = '{"approved": false, "rejected": false}'::jsonb, 'access_status: in attesa');
SELECT pg_temp.ok(pg_temp.stat(:u7) = '{"approved": false, "rejected": true}'::jsonb, 'access_status: rifiutato');

SELECT pg_temp.ok(public.access_settings_state() - 'revision' = '{"open": false, "open_until": null, "effective": false}'::jsonb, 'access_settings_state: spento');

-- ── APERTO a tempo indeterminato ────────────────────────────────────────────────────────────────────────────────
SELECT pg_temp.ok((SELECT (public.set_access_open(true, NULL, :u1)) ->> 'effective') = 'true', 'set_access_open(true, NULL) → effettivo');
SELECT pg_temp.ok((SELECT open AND open_until IS NULL AND updated_by = :u1 FROM public.access_settings), 'aperto indeterminato: open_until nullo, updated_by registrato');
SELECT pg_temp.ok(pg_temp.appr(:u4), 'aperto: in attesa = true');
SELECT pg_temp.ok(pg_temp.appr(:u6), 'aperto: confermato senza riga = true');
SELECT pg_temp.ok(NOT pg_temp.appr(:u5), 'aperto: email NON confermata = false (resta richiesta)');
SELECT pg_temp.ok(NOT pg_temp.appr(:u3), 'aperto: approvato ma non confermato = false');
SELECT pg_temp.ok(NOT pg_temp.appr(:u7), 'aperto: RIFIUTATO resta fuori');
SELECT pg_temp.ok(pg_temp.appr(:u1) AND pg_temp.appr('00000000-0000-0000-0000-000000000002'), 'aperto: gli approvati restano approvati');
SELECT pg_temp.ok(pg_temp.stat(:u4) = '{"approved": true, "rejected": false}'::jsonb, 'access_status con accesso aperto: in attesa → approved');
SELECT pg_temp.ok(pg_temp.stat(:u7) = '{"approved": false, "rejected": true}'::jsonb, 'access_status con accesso aperto: rifiutato resta rifiutato');
SELECT pg_temp.ok((SELECT approved = false AND rejected_at IS NULL FROM public.access_requests WHERE user_id = :u4), 'la riga di richiesta di u4 NON viene modificata dall''apertura');

SELECT pg_temp.ok((public.access_settings_state() ->> 'effective')::boolean AND (public.access_settings_state() -> 'open_until') = 'null'::jsonb AND (public.access_settings_state() ->> 'open')::boolean, 'access_settings_state: aperto indeterminato (open vero, open_until nullo, effective vero)');

-- ── CHIUSURA: si torna subito a prima ───────────────────────────────────────────────────────────────────────────
SELECT pg_temp.ok((SELECT (public.set_access_open(false)) ->> 'effective') = 'false', 'set_access_open(false) → chiuso');
SELECT pg_temp.ok(NOT pg_temp.appr(:u4) AND NOT pg_temp.appr(:u6), 'chiuso: in attesa e senza riga tornano fuori');
SELECT pg_temp.ok(pg_temp.appr(:u1), 'chiuso: l''approvato resta approvato');
SELECT pg_temp.ok((SELECT open = false AND open_until IS NULL FROM public.access_settings), 'chiuso: open falso e open_until nullo');

-- ── APERTO PER 24 ORE e scadenza automatica ─────────────────────────────────────────────────────────────────────
SELECT pg_temp.ok((SELECT (public.set_access_open(true, 24)) ->> 'effective') = 'true', 'set_access_open(true, 24) → effettivo');
SELECT pg_temp.ok((SELECT open_until > now() + interval '23 hours 59 minutes' AND open_until < now() + interval '24 hours 1 minute' FROM public.access_settings), 'open_until = ora del database + 24 ore');
SELECT pg_temp.ok(pg_temp.appr(:u4), '24 ore, non scaduto: in attesa = true');
SELECT pg_temp.ok((public.access_settings_state() ->> 'effective')::boolean AND (public.access_settings_state() ->> 'open_until')::timestamptz = (SELECT open_until FROM public.access_settings), 'access_settings_state: 24 ore, la scadenza coincide con la tabella');
UPDATE public.access_settings SET open_until = now() - interval '1 second';
SELECT pg_temp.ok((public.access_settings_state() ->> 'open')::boolean AND NOT (public.access_settings_state() ->> 'effective')::boolean, 'access_settings_state: scaduto = open vero ma effective falso (stessa lettura)');
SELECT pg_temp.ok(NOT public.access_open() AND NOT pg_temp.appr(:u4), 'SCADUTO (open ancora true): chiuso da solo, senza alcun intervento');
SELECT pg_temp.ok(pg_temp.appr(:u1), 'scaduto: gli approvati restano approvati');
UPDATE public.access_settings SET open_until = now() + interval '1 hour';
SELECT pg_temp.ok(pg_temp.appr(:u4), 'riportato nel futuro: di nuovo aperto');
SELECT pg_temp.ok((SELECT (public.set_access_open(true, NULL)) ->> 'open_until') IS NULL, 'passare da 24 ore a indeterminato azzera la scadenza');
SELECT public.set_access_open(false);

-- ── Durate e parametri non validi ───────────────────────────────────────────────────────────────────────────────
DO $$ BEGIN PERFORM public.set_access_open(true, 12); PERFORM pg_temp.ok(false, 'durata 12 rifiutata');
  EXCEPTION WHEN invalid_parameter_value THEN PERFORM pg_temp.ok(true, 'durata non ammessa (12) → errore 22023'); END $$;
DO $$ BEGIN PERFORM public.set_access_open(true, 0); PERFORM pg_temp.ok(false, 'durata 0 rifiutata');
  EXCEPTION WHEN invalid_parameter_value THEN PERFORM pg_temp.ok(true, 'durata 0 → errore 22023'); END $$;
DO $$ BEGIN PERFORM public.set_access_open(true, -24); PERFORM pg_temp.ok(false, 'durata negativa rifiutata');
  EXCEPTION WHEN invalid_parameter_value THEN PERFORM pg_temp.ok(true, 'durata negativa → errore 22023'); END $$;
DO $$ BEGIN PERFORM public.set_access_open(NULL, NULL); PERFORM pg_temp.ok(false, 'open nullo rifiutato');
  EXCEPTION WHEN invalid_parameter_value THEN PERFORM pg_temp.ok(true, 'open nullo → errore 22023'); END $$;
SELECT pg_temp.ok(NOT public.access_open(), 'dopo i rifiuti l''interruttore è ancora chiuso (nessuna scrittura parziale)');

-- ── Revisione + controllo «applica solo se lo stato è quello che hai visto» ──────────────────────────────────────────────────
-- (blocchi DO: in una sola SELECT la lettura di access_open() vedrebbe lo stato di PRIMA della scrittura, stesso snapshot)
UPDATE public.access_settings SET open = false, open_until = NULL, revision = 0;   -- ripartenza
SELECT pg_temp.ok((public.access_settings_state() ->> 'revision')::bigint = 0, 'access_settings_state espone la revisione (0)');
DO $$ DECLARE r jsonb; BEGIN
  r := public.set_access_open(true, NULL, NULL, 0);
  PERFORM pg_temp.ok((r ->> 'applied') = 'true' AND (r ->> 'revision')::bigint = 1 AND public.access_open(), 'attesa 0 = attuale: applicata (apre), revisione 1');
  r := public.set_access_open(false, NULL, NULL, 0);
  PERFORM pg_temp.ok((r ->> 'applied') = 'false' AND (r ->> 'revision')::bigint = 1 AND public.access_open() AND (r ->> 'effective') = 'true', 'attesa 0 ma attuale 1 (richiesta SUPERATA): NON applicata, resta aperto, revisione invariata');
  r := public.set_access_open(false, NULL, NULL, 1);
  PERFORM pg_temp.ok((r ->> 'applied') = 'true' AND (r ->> 'revision')::bigint = 2 AND NOT public.access_open(), 'attesa 1 = attuale: applicata (chiude), revisione 2');
  r := public.set_access_open(true, 24, NULL, 1);
  PERFORM pg_temp.ok((r ->> 'applied') = 'false' AND NOT public.access_open() AND (r ->> 'revision')::bigint = 2, 'un''apertura in RITARDO (decisa alla revisione 1) NON riapre dopo la chiusura');
  r := public.set_access_open(true, NULL);   -- dal SQL Editor (senza attesa): si applica sempre
  PERFORM pg_temp.ok((r ->> 'applied') = 'true' AND (r ->> 'revision')::bigint = 3 AND public.access_open(), 'senza expected_revision (SQL Editor): applicata e revisione +1');
  r := public.set_access_open(false, NULL, NULL, 2);
  PERFORM pg_temp.ok((r ->> 'applied') = 'false' AND public.access_open(), 'dopo un intervento manuale, una richiesta decisa PRIMA (revisione 2) è rifiutata');
  r := public.set_access_open(false, NULL, NULL, 3);
  PERFORM pg_temp.ok((r ->> 'applied') = 'true' AND (r ->> 'revision')::bigint = 4 AND NOT public.access_open(), 'attesa 3 = attuale: applicata');
  r := public.set_access_open(false, NULL, NULL, 99);
  PERFORM pg_temp.ok((r ->> 'applied') = 'false' AND (r ->> 'revision')::bigint = 4, 'attesa nel futuro (99): rifiutata come conflitto, nessuna scrittura');
  PERFORM pg_temp.ok((SELECT revision FROM public.access_settings) = 4, 'la revisione cresce di 1 per ogni operazione APPLICATA e mai per quelle rifiutate');
END $$;
DO $$ BEGIN PERFORM public.set_access_open(true, NULL, NULL, -1); PERFORM pg_temp.ok(false, 'revisione negativa rifiutata');
  EXCEPTION WHEN invalid_parameter_value THEN PERFORM pg_temp.ok(true, 'revisione negativa → errore 22023'); END $$;
DO $$ DECLARE r jsonb; BEGIN
  r := public.set_access_open(true, 12, NULL, 4);   -- durata non valida: errore, la revisione NON si muove
  PERFORM pg_temp.ok(false, 'durata non valida rifiutata');
  EXCEPTION WHEN invalid_parameter_value THEN PERFORM pg_temp.ok((SELECT revision FROM public.access_settings) = 4, 'durata non valida: errore e revisione invariata'); END $$;
SELECT public.set_access_open(false);

-- ── Riga mancante = chiuso; la funzione la ricrea ───────────────────────────────────────────────────────────────
SELECT public.set_access_open(true, NULL);
DELETE FROM public.access_settings;
SELECT pg_temp.ok(NOT public.access_open() AND NOT pg_temp.appr(:u4), 'riga di impostazioni mancante = CHIUSO per difetto');
SELECT pg_temp.ok(public.access_settings_state() = '{"open": false, "open_until": null, "effective": false, "revision": 0}'::jsonb, 'access_settings_state: riga mancante = spento, revisione 0 (non un errore)');
SELECT public.set_access_open(true, NULL);
SELECT pg_temp.ok((SELECT count(*) FROM public.access_settings) = 1 AND public.access_open(), 'set_access_open ricrea la riga mancante e l''interruttore risulta acceso');
SELECT public.set_access_open(false);

-- ── Permessi: i client non toccano l'interruttore ───────────────────────────────────────────────────────────────
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u1, 'SELECT * FROM public.access_settings')) = '42501', 'authenticated non legge access_settings');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u1, 'UPDATE public.access_settings SET open = true')) = '42501', 'authenticated non scrive access_settings (auto-apertura negata)');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u1, 'INSERT INTO public.access_settings (id) VALUES (true)')) = '42501', 'authenticated non inserisce in access_settings');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u4, 'SELECT public.set_access_open(true, NULL)')) = '42501', 'un utente in attesa NON può chiamare set_access_open');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u4, 'SELECT public.access_open()')) = '42501', 'authenticated non chiama access_open() direttamente');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u4, 'SELECT public.access_settings_state()')) = '42501', 'authenticated non chiama access_settings_state()');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u4, 'SET LOCAL ROLE anon; SELECT public.access_settings_state()')) = '42501', 'anon non chiama access_settings_state()');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u4, 'SET LOCAL ROLE anon; SELECT public.access_status()')) = '42501', 'anon non chiama access_status()');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u4, 'SET LOCAL ROLE anon; SELECT public.set_access_open(true, NULL)')) = '42501', 'anon non chiama set_access_open');
SELECT pg_temp.ok((SELECT pg_temp.try_as(:u4, 'SELECT public.access_status()')) = '', 'authenticated chiama access_status()');
SELECT pg_temp.ok(NOT public.access_open(), 'dopo i tentativi dei client l''interruttore è ancora chiuso');
DO $$ BEGIN
  SET LOCAL ROLE service_role; PERFORM public.set_access_open(true, 24); RESET ROLE;
  PERFORM pg_temp.ok(public.access_open(), 'service_role può scrivere l''interruttore (è ciò che fa admin-access)');
END $$;
SELECT public.set_access_open(false);

-- pulizia degli utenti aggiunti qui (le richieste cadono a cascata)
DELETE FROM auth.users WHERE id IN (:u5, :u6, :u7);
SELECT pg_temp.ok(NOT public.access_open(), 'fine: interruttore SPENTO come all''inizio');
