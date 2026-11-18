-- 20261015000030_access_requests.sql
-- Fase 7, T7.2 — PARTE 1 (solo additiva): tabella delle richieste di accesso, funzione is_approved(), trigger che crea una
-- richiesta «in attesa» per ogni NUOVO utente, e BACKFILL: tutti gli utenti già esistenti risultano approvati.
-- NON cambia nessuna policy esistente e nessuna Edge Function: il frontend/backend attuali non leggono questa tabella,
-- quindi nessun utente perde l'accesso. L'applicazione del blocco (RLS con is_approved(), controllo nelle Edge Function) è la PARTE 2.
-- Da applicare a mano nel SQL Editor di Supabase. Idempotente (si può rilanciare). Rollback in fondo.
--
-- Scelte:
--  * PK = user_id (non l'email): lo stesso indirizzo può avere due account (es. password + Google): con email UNIQUE il backfill fallirebbe.
--  * ON DELETE CASCADE: cancellare un utente da Auth non deve essere bloccato dalla tabella.
--  * Stati: in attesa (approved=false, rejected_at nullo) · rifiutato (rejected_at valorizzato) · approvato (approved=true).
--  * L'utente può solo LEGGERE la propria riga; nessun INSERT/UPDATE/DELETE per authenticated/anon: la riga la crea il trigger,
--    la decide l'admin (Table Editor o, in futuro, la Edge Function admin-access con service role).
--  * Il trigger non può mai bloccare una registrazione: ogni errore diventa un WARNING.

BEGIN;

CREATE TABLE IF NOT EXISTS public.access_requests (
  user_id      uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  email        text NOT NULL,
  approved     boolean NOT NULL DEFAULT false,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_at   timestamptz,
  rejected_at  timestamptz
);
COMMENT ON TABLE public.access_requests IS 'Richieste di accesso a DiDi: una riga per utente. Creata dal trigger su auth.users; decisa dall''admin.';
CREATE INDEX IF NOT EXISTS access_requests_email_idx ON public.access_requests (lower(email));

ALTER TABLE public.access_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read own access request" ON public.access_requests;
CREATE POLICY "read own access request" ON public.access_requests
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

-- Nessuna scrittura dal client; sola lettura (della propria riga, per RLS) per gli utenti autenticati.
REVOKE ALL ON public.access_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.access_requests TO authenticated;
GRANT ALL ON public.access_requests TO service_role;

-- is_approved(): true solo se la riga dell'utente corrente è approvata, non rifiutata, e l'email è confermata.
-- SECURITY DEFINER + search_path vuoto: legge auth.users senza esporla. Non modifica nulla.
CREATE OR REPLACE FUNCTION public.is_approved()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.access_requests r
    JOIN auth.users u ON u.id = r.user_id
    WHERE r.user_id = (SELECT auth.uid())
      AND r.approved = true
      AND r.rejected_at IS NULL
      AND u.email_confirmed_at IS NOT NULL
  );
$$;
REVOKE ALL ON FUNCTION public.is_approved() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_approved() TO authenticated, service_role;

-- Trigger: ogni nuovo utente di Auth ottiene una richiesta «in attesa». Mai bloccante.
CREATE OR REPLACE FUNCTION public.handle_new_access_request()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.access_requests (user_id, email)
  VALUES (new.id, lower(coalesce(new.email, '')))
  ON CONFLICT (user_id) DO NOTHING;
  RETURN new;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'handle_new_access_request: richiesta non creata per % : %', new.id, sqlerrm;
  RETURN new;
END;
$$;
REVOKE ALL ON FUNCTION public.handle_new_access_request() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_access_request ON auth.users;
CREATE TRIGGER on_auth_user_access_request
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE PROCEDURE public.handle_new_access_request();

-- BACKFILL: tutti gli utenti già presenti sono approvati (nessuno viene escluso da questa fase). Il CREATE TRIGGER blocca per
-- pochi istanti le registrazioni concorrenti su auth.users fino al COMMIT; i nuovi utenti restano «in attesa» (ON CONFLICT DO NOTHING).
-- Se il file si rilancia DOPO l'attivazione del sistema di accesso, il backfill approverebbe anche chi è rimasto senza riga: non rilanciarlo.
INSERT INTO public.access_requests (user_id, email, approved, decided_at)
SELECT u.id, lower(coalesce(u.email, '')), true, now()
FROM auth.users u
ON CONFLICT (user_id) DO NOTHING;

COMMIT;

-- ── Controlli dopo l'applicazione (sola lettura) ─────────────────────────────────────────────────────────────────────
-- 1) Nessun utente senza riga e nessuno in attesa tra i vecchi:
--    select (select count(*) from auth.users) as utenti, (select count(*) from public.access_requests) as richieste,
--           (select count(*) from public.access_requests where not approved) as in_attesa;   -- attesi: utenti = richieste, in_attesa = 0
-- 2) Utenti con email NON confermata (is_approved() li escluderebbe nella PARTE 2, anche se approvati):
--    select id, email from auth.users where email_confirmed_at is null;                      -- atteso: nessuna riga (altrimenti dimmelo)
--
-- ── Rollback (solo se serve; con il frontend T7.1 già pubblicato, eliminare la tabella chiude l'accesso a tutti: ripristina prima il frontend; la tabella non contiene altro che queste decisioni) ─────────────────────────────────────
-- BEGIN;
-- DROP TRIGGER IF EXISTS on_auth_user_access_request ON auth.users;
-- DROP FUNCTION IF EXISTS public.handle_new_access_request();
-- DROP FUNCTION IF EXISTS public.is_approved();
-- DROP TABLE IF EXISTS public.access_requests;
-- COMMIT;
