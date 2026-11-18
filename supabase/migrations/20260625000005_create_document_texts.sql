-- 20260625000005_create_document_texts.sql
-- Testo massimo dei documenti (full extracted text, ~10KB per PDF).
-- Separato da patient_documents per non ingigantire payload del polling UI.

CREATE TABLE IF NOT EXISTS public.document_texts (
  document_id text PRIMARY KEY REFERENCES public.patient_documents(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users ON DELETE CASCADE NOT NULL,
  extracted_text text NOT NULL,
  updated_at timestamptz DEFAULT now(),
  created_at timestamptz DEFAULT now()
);

COMMENT ON TABLE public.document_texts IS 'Testo estratto dai documenti (PDF/DOCX/CSV). Caricato on-demand dalla UI, mai in polling.';

ALTER TABLE public.document_texts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "manage own doctexts" ON public.document_texts;
CREATE POLICY "manage own doctexts" ON public.document_texts FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
