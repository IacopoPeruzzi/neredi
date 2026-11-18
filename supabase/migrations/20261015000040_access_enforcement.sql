-- 20261015000040_access_enforcement.sql
-- Fase 7, T7.2 PARTE 2 / T7.4 — il blocco vero: le tabelle cliniche e la wiki si leggono/scrivono SOLO se public.is_approved().
-- PREREQUISITO: parte 1 (20261015000030_access_requests.sql) applicata e verificata (utenti = richieste, 0 in attesa).
-- Da applicare a mano nel SQL Editor di Supabase, INSIEME al publish del frontend con la schermata d'attesa (T7.1) e al deploy delle
-- Edge Function con il controllo di approvazione (T7.5). Idempotente. Rollback in fondo.
--
-- Cosa cambia:
--  * patients, sessions, patient_documents, document_texts, document_chunks: la policy «manage own …» (FOR ALL) diventa
--    `auth.uid() = user_id AND is_approved()` sia in lettura (USING) sia in scrittura (WITH CHECK). Solo ruolo `authenticated`.
--  * wiki_articles: la lettura passa da «chiunque» ad «approvati». La scrittura resta chiusa (S6: solo service role / codice).
-- Cosa NON cambia: nessun dato, nessun GRANT, nessuna colonna; profiles e gemini_logs (solo dati propri, nessun contenuto clinico);
--  service_role (bypassa la RLS: scripts di seed e Edge Function admin); `access_requests` (parte 1).
-- `(SELECT …)` attorno alle funzioni: valutate una volta per query, non per riga (indicazione Supabase per le policy).
-- ATTENZIONE: le policy PERMISSIVE si sommano in OR. Se in produzione esistono altre policy sulle stesse tabelle (create a mano o da
-- Lovable), il blocco non vale finché restano: controllo 1 qui sotto, da eseguire PRIMA.

-- ── Controllo 1 (PRIMA, sola lettura): le sole policy attese sono quelle sotto; qualunque altra va portata a me ─────────
--    select tablename, policyname, cmd, roles from pg_policies
--     where schemaname='public' and tablename in ('patients','sessions','patient_documents','document_texts','document_chunks','wiki_articles')
--     order by 1,2;
--    attese: patients/«manage own patients», sessions/«manage own sessions», patient_documents/«manage own docs»,
--            document_texts/«manage own doctexts», document_chunks/«manage own chunks», wiki_articles/«read wiki» (e basta).
-- ── Controllo 2 (PRIMA): tutti gli utenti realmente in uso risultano approvati (se no, dopo il COMMIT restano fuori) ─────
--    select u.email, r.approved, r.rejected_at, u.email_confirmed_at is not null as email_ok
--      from auth.users u left join public.access_requests r on r.user_id = u.id order by 1;   -- attesi: approved = true, email_ok = true

BEGIN;

-- patients
DROP POLICY IF EXISTS "manage own patients" ON public.patients;
CREATE POLICY "manage own patients" ON public.patients FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = user_id AND (SELECT public.is_approved()))
  WITH CHECK ((SELECT auth.uid()) = user_id AND (SELECT public.is_approved()));

-- sessions
DROP POLICY IF EXISTS "manage own sessions" ON public.sessions;
CREATE POLICY "manage own sessions" ON public.sessions FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = user_id AND (SELECT public.is_approved()))
  WITH CHECK ((SELECT auth.uid()) = user_id AND (SELECT public.is_approved()));

-- patient_documents
DROP POLICY IF EXISTS "manage own docs" ON public.patient_documents;
CREATE POLICY "manage own docs" ON public.patient_documents FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = user_id AND (SELECT public.is_approved()))
  WITH CHECK ((SELECT auth.uid()) = user_id AND (SELECT public.is_approved()));

-- document_texts
DROP POLICY IF EXISTS "manage own doctexts" ON public.document_texts;
CREATE POLICY "manage own doctexts" ON public.document_texts FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = user_id AND (SELECT public.is_approved()))
  WITH CHECK ((SELECT auth.uid()) = user_id AND (SELECT public.is_approved()));

-- document_chunks
DROP POLICY IF EXISTS "manage own chunks" ON public.document_chunks;
CREATE POLICY "manage own chunks" ON public.document_chunks FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = user_id AND (SELECT public.is_approved()))
  WITH CHECK ((SELECT auth.uid()) = user_id AND (SELECT public.is_approved()));

-- wiki_articles: lettura solo agli approvati (la scrittura è già chiusa da 20261014000010_wiki_sola_lettura.sql).
DROP POLICY IF EXISTS "read wiki" ON public.wiki_articles;
CREATE POLICY "read wiki" ON public.wiki_articles FOR SELECT TO authenticated
  USING ((SELECT public.is_approved()));

COMMIT;

-- ── Controlli DOPO (sola lettura) ────────────────────────────────────────────────────────────────────────────────────
-- 3) Le policy sono quelle nuove (qual contiene is_approved):
--    select tablename, policyname, qual from pg_policies
--     where schemaname='public' and tablename in ('patients','sessions','patient_documents','document_texts','document_chunks','wiki_articles') order by 1;
-- 4) Prova dal sito con un account approvato: pazienti, sessioni e documenti si vedono come prima. Con un account NON approvato
--    (nuova registrazione): schermata «accesso in attesa» e nessun dato.
--
-- ── Rollback (riporta le policy a quelle di prima; non tocca dati né la parte 1). Se il blocco crea problemi: esegui questo ─────
-- BEGIN;
-- DROP POLICY IF EXISTS "manage own patients" ON public.patients;
-- CREATE POLICY "manage own patients" ON public.patients FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
-- DROP POLICY IF EXISTS "manage own sessions" ON public.sessions;
-- CREATE POLICY "manage own sessions" ON public.sessions FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
-- DROP POLICY IF EXISTS "manage own docs" ON public.patient_documents;
-- CREATE POLICY "manage own docs" ON public.patient_documents FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
-- DROP POLICY IF EXISTS "manage own doctexts" ON public.document_texts;
-- CREATE POLICY "manage own doctexts" ON public.document_texts FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
-- DROP POLICY IF EXISTS "manage own chunks" ON public.document_chunks;
-- CREATE POLICY "manage own chunks" ON public.document_chunks FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
-- DROP POLICY IF EXISTS "read wiki" ON public.wiki_articles;
-- CREATE POLICY "read wiki" ON public.wiki_articles FOR SELECT USING (true);
-- COMMIT;
