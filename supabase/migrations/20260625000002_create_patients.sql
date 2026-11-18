-- 20260625000002_create_patients.sql
-- Anagrafica pazienti per utente. Soft-delete via archived_at.
-- CASCADE su auth.users per delete account.

CREATE TABLE IF NOT EXISTS public.patients (
  id text PRIMARY KEY,
  user_id uuid REFERENCES auth.users ON DELETE CASCADE NOT NULL,
  patient_name text,
  first_name text,
  last_name text,
  anonymizer_patient_id text,
  archived_at timestamptz DEFAULT NULL,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

COMMENT ON TABLE public.patients IS 'Anagrafica pazienti; soft-delete via archived_at NULL = attivo.';
COMMENT ON COLUMN public.patients.anonymizer_patient_id IS 'ID anonymizer (es. "PZ-A1B2C3D4"); usato per raggruppare sessioni.';
COMMENT ON COLUMN public.patients.archived_at IS 'Soft-delete: NULL = attivo. Il polling della UI esclude archived_at IS NOT NULL.';

-- Indice primario per tutte le query UI (filter per user)
CREATE INDEX IF NOT EXISTS idx_patients_user_id ON public.patients (user_id);

ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "manage own patients" ON public.patients;
CREATE POLICY "manage own patients" ON public.patients FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
