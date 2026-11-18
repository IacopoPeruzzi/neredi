-- Cartella clinica del paziente (modello «Cartella clinica dello sportivo»): anagrafica, anamnesi recente e remota,
-- esame fisico, diagnosi/prognosi/piano. Un solo oggetto JSON per paziente, tutto testo libero; la forma è
-- `ClinicalRecord` in src/lib/clinicalRecord/schema.ts. NULL = cartella non ancora compilata.
-- La RLS esistente ("manage own patients") copre già la nuova colonna: nessuna policy da aggiungere.
ALTER TABLE public.patients ADD COLUMN IF NOT EXISTS clinical_record jsonb;

COMMENT ON COLUMN public.patients.clinical_record IS 'Cartella clinica compilata dal fisioterapista (JSON, forma ClinicalRecord). Contiene dati personali e sulla salute: non loggare, non inviare all''AI in blocco (l''AI riceve solo la sintesi senza identificativi, vedi clinicalRecordForModel).';
