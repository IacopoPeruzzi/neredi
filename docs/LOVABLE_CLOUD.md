# NeReDi su Lovable Cloud con Lovable AI (Gemini)

Decisione del 15/12/2026: backend ospitato su **Lovable Cloud** e AI sul **gateway Lovable AI** (Gemini). Sostituisce, come predefinito, il modello
locale del 07/12 (`MODELLO_LOCALE.md`), che resta utilizzabile impostando `LOCAL_LLM_URL`.

## Come sceglie il provider

| Condizione | Provider |
|---|---|
| `LOCAL_LLM_URL` impostato | modello locale (secret `LOCAL_*`, vedi `MODELLO_LOCALE.md`) |
| `LOCAL_LLM_URL` assente e `LOVABLE_API_KEY` presente | gateway Lovable AI |

`LOVABLE_API_KEY` la fornisce Lovable Cloud: non va copiata in file o chat. Codice: `supabase/functions/_shared/local-llm.ts` (`localLlmFromEnv`) e
`_shared/local-embed.ts` (`embedFromEnv`). Il gateway è compatibile OpenAI: nessun ponte `llm-gateway`, nessun `LLM_BRIDGE_*`.

## Modelli predefiniti

| Compito | Modello | Come cambiarlo |
|---|---|---|
| estrazione dal testo, contextualize | `google/gemini-2.5-flash-lite` | `LOCAL_LLM_MODEL`, `LOCAL_LLM_MODEL_CONTEXTUALIZE` |
| chat clinica | `google/gemini-3.1-flash-lite` | `MODEL_CHAT` (stesso valore di `VITE_MODEL_CHAT`) o `LOCAL_LLM_MODEL_CHAT` |
| pagine scansionate e foto (OCR) | come il modello di base | `LOCAL_LLM_MODEL_VISION` |
| embedding | `google/gemini-embedding-001`, `dimensions: 1024` | `LOCAL_EMBED_MODEL` |

La scala di escalation di DiDi (`gemini-3-flash-preview` → `gemini-2.5-pro`) **non** è stata ripristinata: su errore transitorio si ritenta lo stesso modello.
Il campo `reasoning` (thinking) inviato dal frontend viene inoltrato al gateway. Con 402 (crediti esauriti) `ai-proxy` risponde 402 non ritentabile.

## Cosa resta da fare (non fatto in questo branch)

1. **Progetto Lovable:** collegare il repository GitHub a un progetto Lovable Cloud (workspace «Interaction Design LAB»).
2. **Schema:** applicare le 17 migrazioni (`supabase/migrations`) e pubblicare le 14 Edge Function. Il progetto Supabase `pmgdvnnfnibvirhetqsn` in `src/config/instance.ts`,
   `supabase/config.toml` e `external.ts` va sostituito con quello di Lovable Cloud.
3. **Login Google** (OAuth) e amministratore (`admin-access`, `admin-stats`, `admin-conversations`) da riconfigurare sul nuovo progetto.
4. **Originali dei documenti:** `drive-upload`/`drive-download`/`drive-delete` usano Google Drive: decidere se restare o passare a Storage.
5. **Indice della wiki:** `scripts/wiki-index/*` e `scripts/reembed-chunks.ts` leggono `NEREDI_EMBED_*` da terminale e non possono usare `LOVABLE_API_KEY` (resta dentro Lovable Cloud).
   Gli embedding della wiki e dei documenti vanno rifatti con `gemini-embedding-001` (spazio vettoriale diverso da bge-m3); serve un percorso che passi dalla Edge Function `embed`.
6. **Soglia RAG** `RAG_WIKI_MIN_SIMILARITY`: da ritarare con il nuovo modello (`scripts/wiki-index/calibra.ts`).
7. **Ricerca web:** il pulsante c'è ancora; `ai-proxy` risponde 501. Il grounding Google Search di DiDi richiedeva una chiave Gemini a parte (`GEMINI_API_KEY_FREE`).

## Dati clinici

Con il gateway, prompt, schede cliniche e pagine dei referti escono verso Lovable AI/Google. Valgono le regole esistenti: all'AI arriva solo `clinicalRecordForModel`
(niente indirizzo, telefono, medico referente). Prima di usare dati reali verificare informativa, consensi e le analisi `AI-ACT-*.md`, da riscrivere per NeReDi.
