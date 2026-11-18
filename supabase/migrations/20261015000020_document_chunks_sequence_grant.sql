-- 20261015000020_document_chunks_sequence_grant.sql
-- T5.12: `index-document` ora scrive in `document_chunks` con il JWT dell'UTENTE (ruolo `authenticated`, RLS attiva) e non più con la
-- service role. Un INSERT su una tabella con colonna BIGSERIAL richiede anche USAGE sulla sua sequenza: nel repository i grant sulle
-- sequenze sono dati solo a `service_role` (grants_final.sql). Su Supabase i privilegi predefiniti di solito li danno già anche ad
-- `authenticated`, ma non è verificabile da qui: questo li rende espliciti.
-- Solo USAGE (basta per nextval): niente SELECT, che esporrebbe lo stato della sequenza. Il nome della sequenza si ricava dalla colonna
-- (pg_get_serial_sequence), non lo si dà per scontato. Idempotente. Non tocca dati, policy RLS né altre tabelle; non concede nulla ad `anon`.
-- Da applicare a mano PRIMA del rideploy di `index-document` (vedi docs/CHECKLIST_PASSAGGIO_PROD.md).
-- Rollback: REVOKE USAGE ON SEQUENCE public.document_chunks_id_seq FROM authenticated;

DO $$
DECLARE
  seq text := pg_get_serial_sequence('public.document_chunks', 'id');
BEGIN
  IF seq IS NULL THEN
    RAISE NOTICE 'document_chunks.id non ha una sequenza: nessun grant necessario';
  ELSE
    EXECUTE format('GRANT USAGE ON SEQUENCE %s TO authenticated', seq);
  END IF;
END
$$;
