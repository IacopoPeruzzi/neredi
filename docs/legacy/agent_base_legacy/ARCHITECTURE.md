# Architettura

## Stack

- **Frontend**: React 19 + Vite 6 + TypeScript 5.8 + Tailwind 4. SPA singola, nessun router
  (fase gestita a stato in `App.tsx`).
- **Backend**: Supabase — Postgres (+pgvector), Auth, Edge Functions (Deno).
- **File storage**: Google Drive (via edge functions, service account).
- **AI**: Gemini (default `gemini-2.5-flash-lite`) via catena di proxy (sotto).
- **Hosting**: Lovable (entrambe le app pubblicate).

Dipendenze principali: `@supabase/supabase-js`, `pdfjs-dist`/`react-pdf`/`pdf-lib`,
`react-markdown`+`remark-gfm`, `react-force-graph-2d`+`d3-force`, `jszip`, `framer-motion`,
`lucide-react`.

## ⚠️ I DUE progetti Supabase (fonte di confusione №1)

1. **Supabase ESTERNO** (`iydnkedpgsmsjlylvgjv.supabase.co`) — qui vive TUTTO:
   tabelle, auth, RLS, le 13 edge functions. Il client frontend è
   `src/integrations/supabase/external.ts` (esporta `supabase`, `SUPABASE_URL`).
   **Questo è il Supabase con cui lavori.**
2. **Supabase di Lovable Cloud** — usato SOLO dal bridge `llm-gateway` (server-side).
   Il suo client è `src/integrations/supabase/client.ts` e i suoi tipi generati
   (`types.ts`) riflettono uno schema **vuoto**: NON rigenerarli pensando di ottenere
   le tabelle vere. I tipi di dominio stanno in `src/types/*`.

## Il percorso delle chiamate AI (path "bridge")

```
Frontend (useChat / lib/pdf/aiCall)
  → edge fn `ai-proxy`         (Supabase esterno: allowlist modelli, cascata chiavi
  |                             FREE → FREE_2 → FREE_3 → BILLING, retry+backoff)
  → edge fn `llm-gateway`      (Lovable Cloud: bridge verso il gateway AI di Lovable)
  → Gemini
```

- Il **thinking** (reasoning) di Gemini è cablato lungo tutto il path bridge (HISTORY §55).
- Regola costi: `flash-lite` per tutto; `flash` (+ thinking ON) SOLO dove serve davvero —
  oggi: lettura checkbox/moduli (HISTORY §52). `disableThinking: true` per task meccanici.
- Il client NON implementa retry propri: li fa già `ai-proxy`.
- RAG: il frontend chiama `rag-search` prima di `ai-proxy` e inietta i chunk nel contesto
  (vedi [`wiki/chat-and-rag.md`](wiki/chat-and-rag.md)).

## Layout del codice (didi-lovable-1 ≡ didi-lovable-2)

```
src/
  main.tsx                  entry Vite
  App.tsx                   ~3450 righe: auth gate, phase router (upload→validation→
                            reasoning), MOLTI componenti inline (ChatPhase, ChatMessage,
                            CitationBody, DocumentSidePanel, SettingsModal, …)
  hooks/                    useAuth, useProfile, usePatientsAndSessions, useDocuments,
                            useChat, useWiki, useSettings, useUI
  components/               admin/ (AdminPage, AdminConversations), documents/
                            (PdfPreview, DocumentValidation), wiki/ (WikiForceGraph),
                            shared/ (FileConflictDialog)
  config/                   constants (modelli, soglie), prompts (istruzioni citazioni/persona)
  integrations/supabase/    external.ts (client VERO) + client.ts/types.ts (Lovable Cloud)
  lib/
    ai/                     buildSystemPrompt (medico/avvocato), citationParser
    chat/                   citations.ts (preprocess citazioni), persona.ts, sessionZip,
                            markdown, contents
    pdf/                    estrazione, OCR (vision), chunking, analisi documenti
    utils/                  cn, ids, hash, format, parsing, sanitize, text
    wiki.ts                 loadLibrary, buildWikiGraph
  types/                    domain types (Message, FileData, DocumentAnalysis, …)

index.html                  ⚠️ ~800 righe: contiene TUTTO il CSS dell'app in <style>
                            (design tokens e classi .didi-*). Non esistono .css bundlati
                            se non styles.css (tokens Tailwind).

supabase/
  functions/                13 edge functions Deno + _shared:
                            ai-proxy, llm-gateway, admin-stats, admin-conversations,
                            check-invite, contextualize, embed, index-document,
                            process-pdf-chunk, rag-search, drive-upload, drive-download,
                            drive-delete
  migrations/               SQL in ordine cronologico (profiles, patients, sessions,
                            patient_documents, document_texts, RAG/pgvector, wiki+logs,
                            trigger, grants)

wiki/ (159 md), wiki_legal/ (11 md)    contenuti knowledge base (seed via scripts/seed-wiki.ts)
scripts/                    seed-wiki.ts, reembed-chunks.ts
agent_base/                 documentazione storica interna al repo (HISTORY.md ecc.)
.github/workflows/ci.yml    CI: npm ci + tsc --noEmit + build + verifica dist
```

## Modello dati (tabelle principali, Supabase esterno)

| Tabella | Contenuto | Note |
|---|---|---|
| `profiles` | profilo utente (ruolo medico/avvocato) | trigger su signup |
| `patients` | anagrafica pazienti | soft-delete, `anonymizer_*` |
| `sessions` | sessioni di lavoro | jsonb pesanti: `messages`, `documents_data`, `files` (**senza base64**, vedi sotto) |
| `patient_documents` | metadati documento + Drive (`drive_file_id`, `drive_web_view_link`, `content_hash`) | dedup per contenuto per-paziente |
| `document_texts` | testo estratto/OCR completo per documento | cache: evita ri-OCR; sorgente full-text per RAG |
| `document_chunks` | chunk RAG con embedding pgvector | indicizzati da `index-document` |
| `wiki_articles` | knowledge base per ruolo | seed da `wiki/` e `wiki_legal/` |
| `gemini_logs` | log chiamate AI | |

Decisioni strutturali importanti:
- **RLS attiva su tutto** — ogni query è filtrata per `auth.uid()`; le funzioni admin
  usano service role dentro le edge functions con scope espliciti.
- **Il base64 dei file NON è più persistito** in `sessions.files` (HISTORY §53): i byte
  si ri-scaricano da Drive on-demand (`fetchDriveFileBase64`) per preview/export/analisi.
- **Egress**: mai `SELECT *`; i jsonb pesanti si caricano solo aprendo la singola
  sessione; polling leggero (colonne minime) con cadenza adattiva su `visibilitychange`.

## Approfondimenti

Vedi la wiki tematica: [chat & RAG](wiki/chat-and-rag.md) ·
[pipeline documenti](wiki/documents-pipeline.md) · [citazioni](wiki/citations.md) ·
[Drive](wiki/drive-integration.md) · [database](wiki/database.md) ·
[deploy & CI](wiki/deploy-and-ci.md)
