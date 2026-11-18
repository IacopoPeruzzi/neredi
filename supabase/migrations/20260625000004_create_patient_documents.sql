-- 20260625000004_create_patient_documents.sql (REVISED)
-- Metadati documenti per paziente: Drive (5TB account admin) + content_hash dedup
-- + PDF background checkpoint + denormalizzazione patient_name + JSONB parametri.
-- Testo massimo in tabella separata (document_texts).
--
-- REVISIONI 25/06/2026:
--   - title → file_name (era usato dal frontend come `fileName` nei mappers)
--   - + patient_name (denormalizzato da patients, per bucketing UI senza join)
--   - + document_data jsonb (parametri clinici estratti, fase sensing)
--   - + file_data jsonb (metadati file: size, mime, name, drive refs)
--   - + idx_patient_documents_user_id_updated_at composite per polling UI

CREATE TABLE IF NOT EXISTS public.patient_documents (
  id text PRIMARY KEY,
  patient_id text REFERENCES public.patients ON DELETE CASCADE NOT NULL,
  user_id uuid REFERENCES auth.users ON DELETE CASCADE NOT NULL,

  -- Identificazione
  file_name text NOT NULL,                     -- era title; rinominato per matchare il client
  doc_type text,
  patient_name text,                            -- denormalizzato da patients.patient_name

  -- Dedup via SHA-256 (per-paziente, partial unique index)
  content_hash text,

  -- Riferimenti Google Drive (account admin 5TB)
  drive_file_id text,
  drive_web_view_link text,
  drive_mime_type text,
  drive_size_bytes bigint,

  -- JSONB payload (separato da testo pesante in document_texts)
  document_data jsonb DEFAULT '{}'::jsonb,      -- parametri clinici estratti (fase sensing)
  file_data jsonb DEFAULT '{}'::jsonb,          -- metadati file: size, mime, name, drive refs

  -- Background checkpoint per PDF grandi (>100 pagine, processing > 150s edge timeout)
  analysis_chunks jsonb DEFAULT NULL,
  chunks_data jsonb DEFAULT NULL,
  analysis_total_chunks integer DEFAULT NULL,
  analysis_progress integer DEFAULT 0,
  analysis_status text DEFAULT NULL,
  analysis_error text DEFAULT NULL,
  analysis_started_at timestamptz,
  analysis_updated_at timestamptz,

  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

COMMENT ON TABLE public.patient_documents IS 'Metadati documenti: Drive refs, content_hash dedup, PDF checkpoint, parametri sensing in JSONB. Testo pesante in document_texts separato per ridurre egress UI.';
COMMENT ON COLUMN public.patient_documents.file_name IS 'Nome file originale (rinominato da title). Mostrato in UI e usato per identificazione.';
COMMENT ON COLUMN public.patient_documents.patient_name IS 'Denormalizzato da patients.patient_name per bucketing UI senza join.';
COMMENT ON COLUMN public.patient_documents.document_data IS 'JSONB: parametri clinici estratti (fase sensing), summary, tipo documento. Mai in polling.';
COMMENT ON COLUMN public.patient_documents.file_data IS 'JSONB: metadati file (size, mime, name). Escluso dal polling.';
COMMENT ON COLUMN public.patient_documents.content_hash IS 'SHA-256 del file binario; partial UNIQUE index (patient_id, content_hash) previene duplicati per-paziente.';
COMMENT ON COLUMN public.patient_documents.drive_file_id IS 'Google Drive file ID del TUO account admin (5TB). NULL = upload Drive non riuscito o pre-Drive.';
COMMENT ON COLUMN public.patient_documents.analysis_status IS 'pending | processing | completed | partial | failed. NULL = studio sincrono (PDF piccoli).';
COMMENT ON COLUMN public.patient_documents.analysis_progress IS 'Atomic counter: numero di chunk completati con successo (vedi edge fn process-pdf-chunk).';

-- Indici essenziali (ridotti al minimo per non spendere storage/write cost)
-- Partial UNIQUE index: dedup SHA-256 per paziente (record NULL legacy non confliggono)
CREATE UNIQUE INDEX IF NOT EXISTS uq_patient_documents_content_hash
  ON public.patient_documents (patient_id, content_hash)
  WHERE content_hash IS NOT NULL;

-- Composite index per polling UI ordinato per recency (filter per user + order by updated_at desc)
CREATE INDEX IF NOT EXISTS idx_patient_documents_user_id_updated_at
  ON public.patient_documents (user_id, updated_at DESC);

-- Partial index: lookup rapido dei documenti in stato processing (utile per UI "X/N chunks in corso")
CREATE INDEX IF NOT EXISTS idx_patient_documents_analysis_status_processing
  ON public.patient_documents (user_id, analysis_updated_at DESC)
  WHERE analysis_status IN ('pending', 'processing', 'partial');

-- Partial index: lookup per drive_file_id (debug e admin)
CREATE INDEX IF NOT EXISTS idx_patient_documents_drive_file_id
  ON public.patient_documents (drive_file_id)
  WHERE drive_file_id IS NOT NULL;

ALTER TABLE public.patient_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "manage own docs" ON public.patient_documents;
CREATE POLICY "manage own docs" ON public.patient_documents FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
