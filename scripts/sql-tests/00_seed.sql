-- PRIMA della parte 1: tre utenti «storici» con dati sintetici. u3 ha l'email NON confermata.
\i /sql-tests/helpers.sql
INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('00000000-0000-0000-0000-000000000001', 'u1@test.invalid', now()),
  ('00000000-0000-0000-0000-000000000002', 'u2@test.invalid', now()),
  ('00000000-0000-0000-0000-000000000003', 'u3@test.invalid', NULL);
DO $$ DECLARE u uuid; BEGIN
  FOR u IN SELECT id FROM auth.users LOOP
    INSERT INTO public.patients (id, user_id) VALUES ('p-' || u, u);
    INSERT INTO public.sessions (id, user_id, anonymizer_patient_id, anonymizer_first_name, anonymizer_last_name) VALUES ('s-' || u, u, 'x', 'x', 'x');
    INSERT INTO public.patient_documents (id, patient_id, user_id, file_name) VALUES ('d-' || u, 'p-' || u, u, 'f.pdf');
    INSERT INTO public.document_texts (document_id, user_id, extracted_text) VALUES ('d-' || u, u, 'testo sintetico');
    INSERT INTO public.document_chunks (document_id, patient_id, user_id, chunk_index, content, context_prefix, content_with_context, document_name)
      VALUES ('d-' || u, 'p-' || u, u, 0, 'c', 'p', 'pc', 'f.pdf');
  END LOOP;
  INSERT INTO public.wiki_articles (id, title, content) VALUES ('w1', 'Titolo', 'Contenuto');
END $$;
