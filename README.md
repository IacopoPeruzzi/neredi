# NeReDi MSK — Clinical MSK Reasoning Assistant

> Copia indipendente di DiDi (Diagnostic Dialogue) adattata a NeReDi MSK, assistente al ragionamento clinico per fisioterapisti. Stato e decisioni: [`CLAUDE.md`](CLAUDE.md). Il resto di questo file descrive ancora DiDi, da cui NeReDi parte, ed è da riscrivere quando il backend sarà definito.

Partner di ragionamento clinico basato su AI per **medici**: gestione pazienti, documenti (Google Drive + estrazione PDF/OCR + RAG) e chat con citazioni cliccabili. Progetto di ricerca, Università di Siena. Licenza proprietaria.

> Documento operativo per chi sviluppa (anche agenti): [`CLAUDE.md`](CLAUDE.md). Se questo file e il codice divergono, fa fede il codice.

## Stack

React 19 · TypeScript 5.8 · Vite 6 · Tailwind 4 · Supabase (Auth, Postgres con RLS, Edge Function Deno) · Gemini tramite gateway Lovable · Google Drive (originali dei documenti) · pdf.js · Vitest.
Il frontend è ospitato su **Lovable** (sync GitHub); il backend è un progetto **Supabase esterno**, condiviso con DiDi 2.

## Flusso dell'app

```
login → paziente/sessione → upload (Drive) → estrazione testo/OCR e analisi AI
      → validazione umana → indicizzazione RAG → chat con citazioni → autosave
```

L'accesso richiede l'approvazione della responsabile (tabella `access_requests`, schermata «accesso in attesa»).

## Sviluppo

```bash
npm ci
npx tsc --noEmit                  # tipi
scripts/run-offline.sh npm test   # test, offline di sistema
scripts/verify.sh                 # verifica completa: tipi + test/coverage + build + guardia segreti
```

- **Non** avviare `npm run dev` per provare con dati reali: l'app parla con il backend di produzione e consuma crediti Lovable condivisi. I test sono offline e usano un Supabase finto.
- `src/integrations/supabase/external.ts` ha URL e chiave pubblica hardcoded (non vengono da `.env`).
- Niente GitHub Actions: la verifica è locale (`scripts/verify.sh`).
- Test SQL opzionali su Postgres usa-e-getta: `scripts/test-sql-access.sh` (richiede Docker e l'immagine Supabase Postgres già presente).

## Architettura AI

L'inferenza passa da un bridge (`llm-gateway`) su Lovable Cloud, che custodisce la chiave del gateway. Le Edge Function del Supabase esterno lo chiamano con un secret condiviso; la ricerca web usa Gemini nativo.

```
Frontend ─▶ Supabase ESTERNO (ai-proxy, embed, contextualize, rag-search, …)
              ├─ ricerca web ─▶ Gemini nativo (GEMINI_API_KEY_FREE)
              └─ resto ─▶ Lovable Cloud: llm-gateway ─▶ gateway AI
```

## Backend (deploy a mano)

Le Edge Function in `supabase/functions/` e le migrazioni in `supabase/migrations/` si applicano **a mano** (`supabase functions deploy <nome>`, SQL Editor): nessun automatismo, nessuna CI. Prima di ogni passaggio in produzione vedi [`docs/CHECKLIST_PASSAGGIO_PROD.md`](docs/CHECKLIST_PASSAGGIO_PROD.md).

Secret sul Supabase esterno: `LLM_BRIDGE_URL`, `LLM_BRIDGE_SECRET`, `GEMINI_API_KEY_FREE`, `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET`, `GOOGLE_DRIVE_REFRESH_TOKEN`. Sul bridge: `LOVABLE_API_KEY` (iniettata da Lovable) e `LLM_BRIDGE_SECRET`.

## Mappa

```
src/App.tsx          composizione e router di fase
src/hooks/           useAuth, useAccess, useChat, useDocuments, usePatientsAndSessions, …
src/components/      auth, chat, citations, documents, library, patients, settings, shell, wiki, admin
src/lib/             pdf (analyzeDocuments), chat (citazioni), ai (prompt), …
supabase/functions/  Edge Function Deno (+ _shared/)
supabase/migrations/ migrazioni SQL
docs/                piano, backlog sicurezza, impatto su DiDi 2, checklist di produzione
scripts/             verify, run-offline, test SQL, guardia segreti
```

## Sicurezza

- RLS su tutte le tabelle cliniche, con isolamento per `user_id` e (dopo la parte 2 della Fase 7) per utente approvato.
- Segreti solo lato server; originali su Drive dell'account amministratore, mai nel bundle.
- Le Edge Function verificano il JWT dell'utente e l'appartenenza dei file sul percorso reale in Drive.
- Backlog aperto: [`docs/SECURITY_BACKLOG.md`](docs/SECURITY_BACKLOG.md).

## Documentazione

[`docs/REFACTORING_PLAN.md`](docs/REFACTORING_PLAN.md) (piano a fasi e decisioni) · [`docs/DIDI2_IMPACT.md`](docs/DIDI2_IMPACT.md) · [`docs/legacy/`](docs/legacy/) (storia, non normativa).
