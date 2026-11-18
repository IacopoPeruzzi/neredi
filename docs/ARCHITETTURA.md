# Architettura (stato reale, ottobre 2026)

> **Documento ereditato da DiDi** (copiato il 18/11/2026) e adattato nel nome. ID di progetto, date, misure e stato dei task si riferiscono a DiDi e vanno riverificati per NeReDi. I documenti che cita e che non esistono più in questo repository (ad es. `DIDI2_IMPACT.md`, `REGRESSIONE_T9_5.md`, `PONYTAIL_*`) si trovano nella storia Git, nel commit `857af35`.

Se questo file e il codice divergono, fa fede il codice. Visione d'insieme in [`README.md`](../README.md); regole di lavoro in [`CLAUDE.md`](../CLAUDE.md).

## Componenti

| Parte | Dove | Note |
|---|---|---|
| Frontend (SPA React) | `src/` | Nessun router: `App.tsx` (~2000 righe, da spezzare in T8.1/T8.2) gestisce le fasi `upload → validation → reasoning`. Ospitato su Lovable (sync GitHub). |
| Backend | Supabase **esterno** (`iydnkedpgsmsjlylvgjv`) | Auth, Postgres + pgvector con RLS, 13 Edge Function Deno in `supabase/functions/`, 14 migrazioni in `supabase/migrations/`. Condiviso con DiDi 2. |
| Bridge AI | Progetto Lovable Cloud (`xmouzkcekfehvhwgiotz`) | Solo la function `llm-gateway`, che custodisce la chiave del gateway AI. |
| Originali dei documenti | Google Drive dell'account amministratore | `/DiDi_Next/{userId}/{patientId}/`, mai su Supabase Storage. Accesso con refresh token OAuth lato Edge Function. |

`src/integrations/supabase/external.ts` ha URL e chiave pubblica hardcoded e `Database = any`. `client.ts`/`types.ts` sono artefatti di Lovable Cloud: non rigenerarli.

## Dati

- `patients`, `sessions` (snapshot JSONB: `messages`, `documents_data`, `files`, `feedback`), `patient_documents` (metadati e mapping Drive), `document_texts` (testo estratto), `document_chunks` (chunk con embedding 1024 per il RAG), `wiki_articles` (sola lettura da client), `access_requests` (approvazione dell'accesso), `profiles`, `gemini_logs`.
- RLS: ogni tabella clinica è `auth.uid() = user_id` **e** `is_approved()` (parte 2 della Fase 7, scritta e non ancora applicata: vedi checklist).
- I byte base64 dei file già su Drive non vengono persistiti nella sessione.

## Flusso

1. Login (Google; l'accesso richiede approvazione: `useAccess` + schermata d'attesa).
2. Paziente/sessione → upload su Drive (`drive-upload`).
3. Estrazione testo/OCR e analisi AI (`src/lib/pdf`, `ai-proxy`), validazione umana.
4. Alla validazione: indicizzazione RAG (`index-document` → `contextualize` + `embed` → `document_chunks`).
5. Chat: prompt di sistema + dati validati + chunk (`rag-search`) + citazioni cliccabili.
6. Autosave della sessione.

## Edge Function

| Funzione | Ruolo | Autenticazione |
|---|---|---|
| `ai-proxy` | Router AI (retry solo qui), ricerca web su Gemini nativo | JWT + approvato |
| `embed`, `contextualize` | Embedding e prefisso di contesto via bridge | JWT + approvato |
| `index-document` | Chunk → contesto → embedding → `document_chunks`, con JWT utente (RLS) | JWT + approvato |
| `rag-search` | Ricerca ibrida (`match_chunks_hybrid`) con JWT utente | JWT + approvato |
| `drive-upload` / `drive-download` / `drive-delete` | File su Drive; download e cancellazione verificano il percorso reale in Drive | JWT + approvato |
| `delete-patient-data` | Cancellazione reale di Drive + indice + testi del paziente | JWT |
| `admin-stats`, `admin-conversations`, `admin-access` | Area admin (email admin hardcoded); `admin-access` decide le richieste di accesso | JWT admin |
| `check-invite` | Ritirata (T7.7): inerte, risponde sempre ok; da cancellare quando non ha più chiamanti | — |
| `llm-gateway` | Solo sul progetto Lovable Cloud | secret condiviso |

Controllo di approvazione: `supabase/functions/_shared/access.ts` (chiuso per difetto: errore = nessun accesso). Percorso Drive: `_shared/drive-path.ts`.

## Test e verifica

- Tutto **offline**: Supabase finto (`src/test/fakeSupabase.ts`), `mockFetch` per le Edge Function, rete e credenziali bloccate (`src/test/setup.safety.ts`).
- `scripts/verify.sh` = tipi + test con coverage + build + guardia segreti, in un namespace di rete vuoto. Nessuna CI.
- Test SQL opzionale su Postgres usa-e-getta: `scripts/test-sql-access.sh`.
- Review di correttezza con Codex: `scripts/localreview.sh` (locale, ignorato da git).

## Deploy

A mano, con ordine e guide in [`CHECKLIST_PASSAGGIO_PROD.md`](CHECKLIST_PASSAGGIO_PROD.md): migrazioni nel SQL Editor, `supabase functions deploy <nome>`, publish del frontend da Lovable. Il backend resta retrocompatibile col frontend precedente.
