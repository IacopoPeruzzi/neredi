-- 20260625000008_update_updated_at_triggers.sql
-- Trigger generico BEFORE UPDATE per auto-impostare updated_at = NOW()
-- sulle tabelle polled ordinatamente per recency (sessions, patients, patient_documents, document_texts).
-- Senza questo trigger il polling UI vede timestamp stantii e l''ordinamento è scorretto.
-- Idempotente: CREATE OR REPLACE FUNCTION + DROP TRIGGER IF EXISTS.

CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION public.update_updated_at_column() IS
  'Trigger generico BEFORE UPDATE per auto-impostare updated_at = NOW(). Applicato a sessions, patients, patient_documents, document_texts.';

-- Sessions
DROP TRIGGER IF EXISTS update_sessions_updated_at ON public.sessions;
CREATE TRIGGER update_sessions_updated_at
  BEFORE UPDATE ON public.sessions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Patients
DROP TRIGGER IF EXISTS update_patients_updated_at ON public.patients;
CREATE TRIGGER update_patients_updated_at
  BEFORE UPDATE ON public.patients
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Patient documents
DROP TRIGGER IF EXISTS update_patient_documents_updated_at ON public.patient_documents;
CREATE TRIGGER update_patient_documents_updated_at
  BEFORE UPDATE ON public.patient_documents
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Document texts
DROP TRIGGER IF EXISTS update_document_texts_updated_at ON public.document_texts;
CREATE TRIGGER update_document_texts_updated_at
  BEFORE UPDATE ON public.document_texts
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
