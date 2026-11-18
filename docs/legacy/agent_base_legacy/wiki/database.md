# Database (Supabase esterno)

> Progetto: `iydnkedpgsmsjlylvgjv.supabase.co`. Client: `@/integrations/supabase/external`.
> NON confondere con il Supabase di Lovable Cloud (vedi [ARCHITECTURE](../ARCHITECTURE.md)).

## Tabelle

| Tabella | Chiavi/campi notevoli | Note |
|---|---|---|
| `profiles` | ruolo (medico/avvocato), display_name | creata da trigger `handle_new_user` al signup |
| `patients` | `patient_name`, `anonymizer_patient_id/first_name/last_name` | soft-delete; ID paziente modificabile da scheda info |
| `sessions` | `messages`, `documents_data`, `files`, `feedback` (jsonb), `session_name`, `updated_at` | i jsonb sono PESANTI: caricarli solo aprendo la sessione (`loadSessionFull`) |
| `patient_documents` | `file_name`, `content_hash`, `drive_*`, `analysis_status`, `document_data`/`file_data` (jsonb) | dedup per `(user_id, patient_id, content_hash)` |
| `document_texts` | `document_id` (unique), `extracted_text` | cache OCR/estrazione; sorgente full-text per il RAG |
| `document_chunks` | embedding pgvector, `document_name`, `page_start/end` | popolata da `index-document`; cancellata con il documento |
| `wiki_articles` | `title`, `content`, `role` | seed da `wiki/` (medico) e `wiki_legal/` (avvocato) |
| `gemini_logs` | log chiamate AI | |

Migrations in `supabase/migrations/` (ordine cronologico); trigger `updated_at` su 4
tabelle; grants centralizzati nell'ultima migration.

## RLS

Attiva su tutte le tabelle: ogni query dal client è filtrata per `auth.uid()`.
Le viste admin passano da edge functions con **service role** e scope espliciti
(`admin-conversations`: `patients` / `sessions` / `session` / `drive-folder`) per non
scaricare mai jsonb non richiesti.

## Regole egress (rispettarle sempre)

1. **Mai `SELECT *`** — colonne esplicite, sempre.
2. **Jsonb pesanti** (`messages`, `documents_data`, `files`, `document_data`,
   `file_data`) MAI nel polling o nelle liste: solo nel dettaglio singolo.
3. Polling liste: 15s, colonne minime (`id, patient_name, updated_at`), cadenza adattiva
   con `visibilitychange` (tab in background → stop).
4. Il base64 dei file non transita dal DB (vedi [drive-integration.md](drive-integration.md)).
5. Indici compositi `(user_id, updated_at DESC)` esistono su `sessions` e
   `patient_documents`: ordina su quelli.

## Trappole

- **`ilike`**: `%` e `_` sono wildcard; i nomi file sono pieni di underscore → escape
  con `replace(/([\\%_])/g, "\\$1")` (fatto in `findPatientDocumentByName`).
- **`maybeSingle()`** esplode con più righe: se il vincolo di unicità non è garantito
  (es. nomi file duplicati), usa `.limit(1)` e prendi il primo.
- **Cast di comodo**: righe snake_case castate a interfacce camelCase compilano ma
  mentono a runtime — normalizza i campi nel punto di lettura (lezione
  `loadPatientDocuments`).
- **Tipi generati**: `src/integrations/supabase/types.ts` riflette Lovable Cloud (vuoto),
  NON questo schema. I tipi di dominio vivono in `src/types/*`; il boundary DB usa
  cast espliciti documentati.
- Eliminazione documento: cancellare anche `document_chunks` e `document_texts`
  (`deleteDocumentRecord`), non solo `patient_documents`.
- Eliminazione paziente: cascade completa (sessioni, documenti, chunk, Drive).
