-- 20261016000060_access_open_switch.sql
-- T7.12 — Interruttore «accesso aperto»: finché è acceso, ogni utente con email confermata e NON rifiutato risulta approvato (is_approved()).
-- PREREQUISITO: parte 1 degli accessi (20261015000030_access_requests.sql), già applicata. Indipendente dalla parte 2 (RLS): quando ci sarà,
-- le sue policy useranno la stessa is_approved() e quindi rispetteranno l'interruttore.
-- Da applicare a mano nel SQL Editor di Supabase. Idempotente. Rollback in fondo.
--
-- Cosa cambia:
--  * nuova tabella `access_settings` (UNA riga): open, open_until. Nessun accesso per authenticated/anon; scrive solo service_role (e il
--    ruolo `postgres` del SQL Editor, che è il proprietario).
--  * `is_approved()` è riscritta: true se email confermata E non rifiutato E (richiesta approvata OPPURE accesso aperto effettivo).
--    Con l'interruttore SPENTO (stato iniziale) il risultato è IDENTICO a prima per ogni utente (approvato, in attesa, rifiutato, email non
--    confermata, senza riga).
--  * `access_open()`: l'accesso aperto è effettivo se open = true E (open_until è nullo OPPURE nel futuro). La scadenza si valuta col
--    now() del database a ogni chiamata: nessun job. Riga mancante = chiuso.
--  * `access_status()`: {approved, rejected} per l'utente corrente (la usa il frontend, che prima leggeva la propria riga e non conosceva l'interruttore).
--  * `access_settings_state()`: {open, open_until, effective, revision} in UNA sola lettura (un solo snapshot, ora del database): la usa admin-access.
--  * `set_access_open(open, hours, by, expected_revision)`: unico modo di scrivere l'interruttore (solo service_role / postgres). hours: NULL =
--    a tempo indeterminato, 24 = per 24 ore; altri valori → errore. Usa l'ora del database. `expected_revision` è la REVISIONE che il chiamante
--    ha visto quando ha deciso: se nel frattempo lo stato è cambiato (altra operazione, altro admin, intervento manuale) la chiamata NON
--    si applica (applied=false) e restituisce lo stato attuale. Così una richiesta in ritardo o superata non può mai sovrascrivere una scelta
--    più recente, senza confrontare orologi di dispositivi diversi. Dal SQL Editor (senza expected_revision) si applica sempre.
-- Cosa NON cambia: nessun dato, nessuna riga di access_requests, nessuna policy, nessun GRANT esistente.
-- Chi entra durante l'apertura mantiene la propria riga «in attesa»: alla chiusura torna fuori, a meno che l'admin non lo approvi.

BEGIN;

CREATE TABLE IF NOT EXISTS public.access_settings (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),   -- una sola riga
  open        boolean NOT NULL DEFAULT false,
  open_until  timestamptz,                                   -- NULL con open = true: a tempo indeterminato
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid,                                          -- admin che ha cambiato l'interruttore (NULL se da SQL Editor)
  revision    bigint NOT NULL DEFAULT 0                      -- +1 a ogni operazione applicata, assegnata dal database (mai da orologi dei client)
);
ALTER TABLE public.access_settings ADD COLUMN IF NOT EXISTS revision bigint NOT NULL DEFAULT 0;
COMMENT ON TABLE public.access_settings IS 'Interruttore «accesso aperto» (T7.12): una riga. Scrivibile solo da service_role/postgres via set_access_open().';
ALTER TABLE public.access_settings ENABLE ROW LEVEL SECURITY;           -- nessuna policy: i client non leggono né scrivono
REVOKE ALL ON public.access_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.access_settings TO service_role;
INSERT INTO public.access_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;   -- stato iniziale: CHIUSO

-- Accesso aperto effettivo adesso? Chiuso per difetto (riga mancante, open = false, scaduto).
CREATE OR REPLACE FUNCTION public.access_open()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE((SELECT s.open AND (s.open_until IS NULL OR s.open_until > now()) FROM public.access_settings s WHERE s.id), false);
$$;
REVOKE ALL ON FUNCTION public.access_open() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.access_open() TO service_role;

-- is_approved(): stessa firma, stesso modello (SECURITY DEFINER, search_path vuoto). Spento = comportamento di prima.
CREATE OR REPLACE FUNCTION public.is_approved()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT u.email_confirmed_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.access_requests r WHERE r.user_id = u.id AND r.rejected_at IS NOT NULL)
       AND (
         EXISTS (SELECT 1 FROM public.access_requests r WHERE r.user_id = u.id AND r.approved = true AND r.rejected_at IS NULL)
         OR public.access_open()
       )
    FROM auth.users u
    WHERE u.id = (SELECT auth.uid())
  ), false);
$$;
REVOKE ALL ON FUNCTION public.is_approved() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_approved() TO authenticated, service_role;

-- Stato dell'interruttore per admin-access: configurazione ed «effettivo» da UNA sola lettura (mai due snapshot diversi). Riga mancante = chiuso.
CREATE OR REPLACE FUNCTION public.access_settings_state()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'open', COALESCE(s.open, false),
    'open_until', s.open_until,
    'effective', COALESCE(s.open AND (s.open_until IS NULL OR s.open_until > now()), false),
    'revision', COALESCE(s.revision, 0)
  )
  FROM (SELECT 1) AS one LEFT JOIN public.access_settings s ON s.id;
$$;
REVOKE ALL ON FUNCTION public.access_settings_state() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.access_settings_state() TO service_role;

-- Stato dell'utente corrente per il frontend (schermata «accesso in attesa»).
CREATE OR REPLACE FUNCTION public.access_status()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'approved', public.is_approved(),
    'rejected', EXISTS (SELECT 1 FROM public.access_requests r WHERE r.user_id = (SELECT auth.uid()) AND r.rejected_at IS NOT NULL)
  );
$$;
REVOKE ALL ON FUNCTION public.access_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.access_status() TO authenticated, service_role;

-- Unico punto di scrittura dell'interruttore. p_hours: NULL = indeterminato, 24 = per 24 ore. Con p_open = false: chiude (p_hours ignorato).
-- p_expected_revision: la revisione vista dal chiamante; se non coincide con quella attuale la chiamata è un no-op (applied = false).
-- Senza p_expected_revision (SQL Editor) si applica sempre. Ogni operazione applicata porta la revisione a +1.
CREATE OR REPLACE FUNCTION public.set_access_open(p_open boolean, p_hours integer DEFAULT NULL, p_by uuid DEFAULT NULL, p_expected_revision bigint DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  until_ts timestamptz;
  cur bigint;
  applied boolean := true;
BEGIN
  IF p_open IS NULL THEN
    RAISE EXCEPTION 'p_open obbligatorio' USING ERRCODE = '22023';
  END IF;
  IF p_open AND p_hours IS NOT NULL AND p_hours <> 24 THEN
    RAISE EXCEPTION 'durata non ammessa (%): usa NULL (indeterminato) o 24', p_hours USING ERRCODE = '22023';
  END IF;
  IF p_expected_revision IS NOT NULL AND p_expected_revision < 0 THEN
    RAISE EXCEPTION 'revisione non valida (%)', p_expected_revision USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.access_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;   -- riga mancante: si ricrea (chiusa, revisione 0)
  SELECT s.revision INTO cur FROM public.access_settings s WHERE s.id FOR UPDATE;       -- due operazioni insieme si mettono in fila
  IF p_expected_revision IS NOT NULL AND p_expected_revision <> cur THEN
    applied := false;                                                                    -- lo stato è cambiato dopo che il chiamante l'ha visto: non si applica
  ELSE
    until_ts := CASE WHEN p_open AND p_hours = 24 THEN now() + interval '24 hours' ELSE NULL END;
    UPDATE public.access_settings
       SET open = p_open, open_until = until_ts, updated_at = now(), updated_by = p_by, revision = cur + 1
     WHERE id;
  END IF;
  RETURN public.access_settings_state() || jsonb_build_object('applied', applied);
END;
$$;
REVOKE ALL ON FUNCTION public.set_access_open(boolean, integer, uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_access_open(boolean, integer, uuid, bigint) TO service_role;

COMMIT;

-- ── Controlli dopo l'applicazione (sola lettura) ────────────────────────────────────────────────────────────────────
-- 1) Interruttore spento e nessun dato toccato:
--    select open, open_until, public.access_open() as effettivamente_aperto from public.access_settings;       -- atteso: false, NULL, false
--    select (select count(*) from public.access_requests where not approved) as in_attesa, (select count(*) from auth.users) as utenti;   -- invariati
-- 2) Un utente reale risulta approvato come prima (sostituisci l'UUID; non modifica nulla):
--    begin;
--    select set_config('request.jwt.claims', json_build_object('sub', '<UUID-UTENTE>', 'role', 'authenticated')::text, true);
--    set local role authenticated;
--    select public.is_approved(), public.access_status();      -- attesi per un utente approvato: true, {"approved": true, "rejected": false}
--    rollback;
-- 3) Uso manuale (SQL Editor, ruolo postgres):
--    select public.set_access_open(true, 24);      -- apre per 24 ore (dal SQL Editor si applica sempre e porta la revisione a +1)
--    select public.set_access_open(true, null);    -- apre a tempo indeterminato
--    select public.set_access_open(false);         -- chiude subito
--
-- ── Rollback (riporta is_approved() al corpo della parte 1 e toglie l'interruttore; non tocca dati né access_requests) ──────
-- BEGIN;
-- CREATE OR REPLACE FUNCTION public.is_approved()
-- RETURNS boolean
-- LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
-- AS $$
--   SELECT EXISTS (
--     SELECT 1
--     FROM public.access_requests r
--     JOIN auth.users u ON u.id = r.user_id
--     WHERE r.user_id = (SELECT auth.uid())
--       AND r.approved = true
--       AND r.rejected_at IS NULL
--       AND u.email_confirmed_at IS NOT NULL
--   );
-- $$;
-- REVOKE ALL ON FUNCTION public.is_approved() FROM PUBLIC, anon;
-- GRANT EXECUTE ON FUNCTION public.is_approved() TO authenticated, service_role;
-- DROP FUNCTION IF EXISTS public.set_access_open(boolean, integer, uuid, bigint);
-- DROP FUNCTION IF EXISTS public.access_status();
-- DROP FUNCTION IF EXISTS public.access_settings_state();
-- DROP FUNCTION IF EXISTS public.access_open();
-- DROP TABLE IF EXISTS public.access_settings;
-- COMMIT;
