-- 20260625001000_grants_final.sql
-- Grants canonici centralizzati (DRY pass finale).
-- Esegue DOPO tutte le CREATE TABLE; idempotente (GRANT no-op se esiste).
-- Permessi:
--   - authenticated = CRUD completo sulle tabelle proprie (RLS filtra)
--   - gemini_logs: solo INSERT + SELECT (no UPDATE/DELETE via RLS, no DELETE in grants = log immutabili)
--   - service_role = ALL (per edge functions e admin scripts)
--   - anon = solo SELECT su wiki_articles (utile per eventuale seed script senza auth)

GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO service_role;

GRANT ALL ON public.profiles             TO service_role;
GRANT ALL ON public.patients             TO service_role;
GRANT ALL ON public.sessions             TO service_role;
GRANT ALL ON public.patient_documents    TO service_role;
GRANT ALL ON public.document_texts       TO service_role;
GRANT ALL ON public.wiki_articles        TO service_role;
GRANT ALL ON public.gemini_logs          TO service_role;
GRANT ALL ON public.document_chunks      TO service_role;

-- Utenti autenticati: CRUD completo sulle proprie tabelle (RLS filtra per user)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles             TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.patients             TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sessions             TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.patient_documents    TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.document_texts       TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.document_chunks      TO authenticated;
-- gemini_logs è immutabile dal client (solo insert + select, niente delete)
GRANT SELECT, INSERT                        ON public.gemini_logs     TO authenticated;

-- Wiki: SELECT a tutti (auth + anon), INSERT/UPDATE/DELETE solo authenticated
GRANT SELECT                                 ON public.wiki_articles   TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE                 ON public.wiki_articles   TO authenticated;

-- RPC functions: esecuzione per authenticated (eccetto handle_new_user, riservata a service_role)
GRANT EXECUTE ON FUNCTION public.match_chunks_hybrid TO authenticated;
GRANT EXECUTE ON FUNCTION public.handle_new_user      TO service_role;
GRANT EXECUTE ON FUNCTION public.sync_session_anonymizer TO service_role, authenticated;
