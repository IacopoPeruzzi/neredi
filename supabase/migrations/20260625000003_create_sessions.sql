-- 20260625000003_create_sessions.sql (REVISED)
-- + idx_sessions_user_id_updated_at composite per polling UI ordinato per recency.

CREATE TABLE IF NOT EXISTS public.sessions (
  id text PRIMARY KEY,
  user_id uuid REFERENCES auth.users ON DELETE CASCADE NOT NULL,
  patient_id text REFERENCES public.patients ON DELETE CASCADE,
  patient_name text,
  session_name text,
  messages jsonb DEFAULT '[]'::jsonb,
  documents_data jsonb DEFAULT '[]'::jsonb,
  files jsonb DEFAULT '[]'::jsonb,
  feedback jsonb DEFAULT '{}'::jsonb,

  -- Vincolo critico anti-"Senza Nome" (vedi history bug originale)
  anonymizer_patient_id text NOT NULL,
  anonymizer_first_name text NOT NULL,
  anonymizer_last_name text NOT NULL,

  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),

  CONSTRAINT sessions_anonymizer_not_blank CHECK (
    LENGTH(TRIM(anonymizer_patient_id)) > 0
    AND LENGTH(TRIM(anonymizer_first_name)) > 0
    AND LENGTH(TRIM(anonymizer_last_name)) > 0
  )
);

COMMENT ON TABLE public.sessions IS 'Sessioni AI (chat + documenti associati). Payload pesante di messages/documents_data NON incluso nel polling UI.';
COMMENT ON COLUMN public.sessions.anonymizer_patient_id IS 'NOT NULL — auto-popolato da patients.anonymizer_patient_id via trigger se blank.';
COMMENT ON COLUMN public.sessions.anonymizer_first_name IS 'NOT NULL — auto-popolato da patients.first_name via trigger se blank.';
COMMENT ON COLUMN public.sessions.anonymizer_last_name IS 'NOT NULL — auto-popolato da patients.last_name via trigger se blank.';
COMMENT ON COLUMN public.sessions.session_name IS 'Titolo opzionale della sessione (rinominabile da UI).';
COMMENT ON COLUMN public.sessions.feedback IS 'Feedback utente su sessione: { rating, comment, tags }.';

-- Indici: filter per user + composite per polling ordered by recency
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON public.sessions (user_id);
-- Composite per polling: il polling UI fa WHERE user_id=? ORDER BY updated_at DESC LIMIT 50.
-- Senza questo indice il planner fa scan + sort: picco egress inutile (cumulativo).
CREATE INDEX IF NOT EXISTS idx_sessions_user_id_updated_at
  ON public.sessions (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_patient_id ON public.sessions (patient_id);

ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "manage own sessions" ON public.sessions;
CREATE POLICY "manage own sessions" ON public.sessions FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Funzione trigger con TUTTI i fallback (versione 22/06 del progetto legacy).
-- Idempotente: CREATE OR REPLACE.
CREATE OR REPLACE FUNCTION public.sync_session_anonymizer()
RETURNS TRIGGER AS $$
DECLARE
  p_anonymizer_patient_id text;
  p_first_name text;
  p_last_name text;
  v_patient_found boolean := false;
BEGIN
  RAISE LOG '[sync_session_anonymizer] BEFORE: patient_id=%, user_id=%, anon_first=%, anon_last=%, anon_patient_id=%',
    NEW.patient_id, NEW.user_id,
    NEW.anonymizer_first_name, NEW.anonymizer_last_name, NEW.anonymizer_patient_id;

  IF NEW.patient_id IS NOT NULL AND TRIM(NEW.patient_id) <> '' THEN
    SELECT anonymizer_patient_id, first_name, last_name
      INTO p_anonymizer_patient_id, p_first_name, p_last_name
      FROM public.patients
     WHERE id = NEW.patient_id AND user_id = NEW.user_id;

    IF FOUND THEN
      v_patient_found := true;
      IF NEW.anonymizer_patient_id IS NULL OR TRIM(NEW.anonymizer_patient_id) = '' THEN
        NEW.anonymizer_patient_id := COALESCE(NULLIF(TRIM(p_anonymizer_patient_id), ''), NEW.patient_id);
      END IF;
      IF NEW.anonymizer_first_name IS NULL OR TRIM(NEW.anonymizer_first_name) = '' THEN
        NEW.anonymizer_first_name := COALESCE(NULLIF(TRIM(p_first_name), ''), 'Paziente');
      END IF;
      IF NEW.anonymizer_last_name IS NULL OR TRIM(NEW.anonymizer_last_name) = '' THEN
        NEW.anonymizer_last_name := COALESCE(NULLIF(TRIM(p_last_name), ''), SUBSTRING(NEW.patient_id FROM 1 FOR 80));
      END IF;
    ELSE
      RAISE LOG '[sync_session_anonymizer] patient not found, using fallback for patient_id=%', NEW.patient_id;
      IF NEW.anonymizer_patient_id IS NULL OR TRIM(NEW.anonymizer_patient_id) = '' THEN
        NEW.anonymizer_patient_id := NEW.patient_id;
      END IF;
      IF NEW.anonymizer_first_name IS NULL OR TRIM(NEW.anonymizer_first_name) = '' THEN
        NEW.anonymizer_first_name := 'Paziente';
      END IF;
      IF NEW.anonymizer_last_name IS NULL OR TRIM(NEW.anonymizer_last_name) = '' THEN
        NEW.anonymizer_last_name := SUBSTRING(NEW.patient_id FROM 1 FOR 80);
      END IF;
    END IF;
  ELSE
    RAISE LOG '[sync_session_anonymizer] patient_id blank, letting CHECK constraint fail';
  END IF;

  -- SAFETY NET difesa in profondità
  IF NEW.anonymizer_patient_id IS NULL OR TRIM(NEW.anonymizer_patient_id) = '' THEN
    NEW.anonymizer_patient_id := COALESCE(NEW.patient_id, 'unknown');
  END IF;
  IF NEW.anonymizer_first_name IS NULL OR TRIM(NEW.anonymizer_first_name) = '' THEN
    NEW.anonymizer_first_name := 'Paziente';
  END IF;
  IF NEW.anonymizer_last_name IS NULL OR TRIM(NEW.anonymizer_last_name) = '' THEN
    NEW.anonymizer_last_name := COALESCE(SUBSTRING(NEW.patient_id FROM 1 FOR 80), 'sconosciuto');
  END IF;

  RAISE LOG '[sync_session_anonymizer] AFTER: anon_first=%, anon_last=%, anon_patient_id=%, patient_found=%',
    NEW.anonymizer_first_name, NEW.anonymizer_last_name, NEW.anonymizer_patient_id, v_patient_found;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trigger_sync_session_anonymizer ON public.sessions;
CREATE TRIGGER trigger_sync_session_anonymizer
  BEFORE INSERT OR UPDATE ON public.sessions
  FOR EACH ROW EXECUTE FUNCTION public.sync_session_anonymizer();
