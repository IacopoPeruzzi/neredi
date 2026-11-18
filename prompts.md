# Mappa dei prompt — DiDi Cloud

> Inventario di TUTTI i testi che vengono inviati a un modello Gemini come istruzione
> (system prompt, prompt di estrazione, prompt di classificazione, ecc.), con percorso file e
> riga esatti. Generato leggendo il codice il 06/07/2026 — se il codice cambia, questo file
> **non si aggiorna da solo**: va ripassato a mano.
>
> I prompt sono sparsi su **4 aree del codice** senza un unico modulo condiviso:
> 1. `src/config/prompts.ts` — blocchi riutilizzabili per la chat (citazioni, persona)
> 2. `src/lib/ai/prompts.ts` — system prompt completo della chat assembla i blocchi sopra
> 3. `src/lib/pdf/*.ts` — prompt di estrazione/classificazione documenti (client-side)
> 4. `supabase/functions/*/index.ts` — prompt duplicati lato edge function (Deno, runtime separato: non può importare da `src/`)

---

## 1. Chat — system prompt

| # | Nome / costante | File | Righe | Usato da | Contenuto (riassunto) |
|---|---|---|---|---|---|
| 1.1 | `CITATION_FORMAT_INSTRUCTION` | [src/config/prompts.ts](src/config/prompts.ts#L12-L27) | 12–27 | `buildPrompt` | Istruisce a citare le fonti inline nel formato `[rif:NomeFile.pdf#descrizione]` |
| 1.4 | `PERSONA_DECLARATION_INSTRUCTION` | [src/config/prompts.ts](src/config/prompts.ts#L78-L85) | 78–85 | `buildPrompt` | Chiede il marcatore `[[PERSONA: NOME_RUOLO]]` in testa a ogni risposta |
| 1.5 | `buildPrompt()` (system prompt completo) | [src/lib/ai/prompts.ts](src/lib/ai/prompts.ts#L85-L150) | 85–150 | `buildSystemPrompt(...)`, chiamato da [src/hooks/useChat.ts:53](src/hooks/useChat.ts#L53) | "DiDi" partner di ragionamento clinico (Dialogic Reasoning Framework). Grounding su cartella clinica + linee guida + Google Search. 3 ruoli EPISTEMIC ROUTER (Framework Coach / Socratic Guide / Red Team Partner). Comandi speciali `SALVA SESSIONE`/`RIEPILOGO`, sezione "FINE SESSIONE" |
| 1.7 | `buildSystemPrompt()` (dispatcher) | [src/lib/ai/prompts.ts](src/lib/ai/prompts.ts#L152-L155) | 152–155 | restituisce 1.5 | — |


### Blocchi di contesto iniettati a runtime (non sono "prompt" fissi, ma testo istruzionale dinamico)

| File | Riga | Contenuto |
|---|---|---|
| [src/hooks/useChat.ts](src/hooks/useChat.ts#L226) | 226 | `[CONTESTO TEMPORALE ATTUALE]: Oggi è {data/ora corrente}...` — iniettato ad ogni turno |
| [src/hooks/useChat.ts](src/hooks/useChat.ts#L181-L193) | 181–193 | Blocco `[SINTESI E DATI CLINICI ESTRATTI]` / `[DOCUMENTO: ...]` per documento, con marcatori `[AGGIUNTO ORA IN CONVERSAZIONE]` |

---

## 2. Estrazione dati da documenti (client-side, `src/lib/pdf/`)

| # | Nome / funzione | File | Righe | Trigger | Contenuto (riassunto) |
|---|---|---|---|---|---|
| 2.1 | Prompt OCR pagina scansionata | [src/lib/pdf/index.ts](src/lib/pdf/index.ts#L29-L33) (dentro `ocrImagePage`) | 29–33 | Pagine PDF scansionate senza testo selezionabile | "Trascrivi FEDELMENTE tutto il testo..." — trascrizione pura, no thinking |
| 2.2 | Prompt classificazione documento | [src/lib/pdf/index.ts](src/lib/pdf/index.ts#L125-L130) (dentro `classifyDocument`) | 125–130 | Ogni documento caricato, prima dell'estrazione | Classifica `sottotipo` (cartella_clinica/referto/altro) in JSON, sui primi 3000 caratteri |
| 2.3 | `CHECKBOX_INSTRUCTION` | [src/lib/pdf/index.ts](src/lib/pdf/index.ts#L173-L183) | 173–183 | Allegato solo se il documento ha pagine-modulo con checkbox rilevate | Istruisce a leggere lo stato delle caselle DALL'IMMAGINE (non dedurlo dal testo) |
| 2.5 | Prompt estrazione | [src/lib/pdf/index.ts](src/lib/pdf/index.ts#L235-L267) (dentro `buildExtractionPrompt`) | 235–267 | Ogni documento | Sintesi clinica + estrazione per categorie (Anamnesi, Sintomi, Esami, Terapie, Parametri Vitali, Diagnosi) + `documentDate` + `esito`, output JSON |
| 2.6 | `REDUCE_SYSTEM_INSTRUCTION` + prompt utente in `consolidateSummaries()` | [src/lib/pdf/pdfExtraction.ts](src/lib/pdf/pdfExtraction.ts#L238-L256) | 238–243 (system) / 253–256 (user) | Consolidamento di sintesi multiple (documenti molto grandi, chunk multipli) | Consolida N sintesi parziali in una sola (max 5 frasi) — **⚠️ definito ma nessun call-site attivo trovato in `src/`** (la pipeline PDF grandi in uso oggi passa da `process-pdf-chunk`, vedi §3.1, non da questo modulo) |

---

## 3. Edge functions Supabase (Deno — non importano da `src/`, testo duplicato a mano)

| # | Nome / costante | File | Righe | Funzione | Contenuto (riassunto) |
|---|---|---|---|---|---|
| 3.1 | `EXTRACTION_SYSTEM_INSTRUCTION` + prompt utente | [supabase/functions/process-pdf-chunk/index.ts](supabase/functions/process-pdf-chunk/index.ts#L51-L60) (system) / [riga 158–162](supabase/functions/process-pdf-chunk/index.ts#L158-L162) (user) | 51–60 / 158–162 | Elaborazione di UN chunk di un PDF grande in background (pipeline attiva per documenti voluminosi, orchestrata da `src/lib/pdf/largePdfAnalysis.ts`) | Estrae SOLO i dati della porzione (pagine X-Y) indicata, ignorando il resto; output JSON `{summary, data:[{category,value,source}]}` |
| 3.2 | Prompt di contestualizzazione (Contextual Retrieval) | [supabase/functions/contextualize/index.ts](supabase/functions/contextualize/index.ts#L126-L143) | 126–143 | Genera un contesto di 1-2 frasi per ogni chunk prima dell'embedding (RAG), chiamata da `index-document` | Prompt "Anthropic-style": riceve documento intero + lista chunk, per ognuno scrive dove si trova nel documento e cosa contiene; output JSON array di stringhe |

---

## Non-prompt (per esclusione, verificati e scartati)

- `supabase/functions/rag-search/index.ts` — nessun LLM e nessun reranker: ricerca ibrida (embedding + BM25) fusa con RRF, primi 8 chunk in ordine RRF (issue #20).
- `supabase/functions/embed/index.ts` — genera embedding (bge-m3), nessun prompt.
- `supabase/functions/ai-proxy/index.ts`, `llm-gateway/index.ts`, `_shared/bridge-client.ts` — livelli di **trasporto** (proxy/fallback chiavi, routing bridge), non contengono testo di prompt proprio: inoltrano `contents`/`messages`/`systemInstruction` costruiti altrove (vedi tabelle sopra).
- `src/lib/pdf/pdfExtract.ts` — espone un extractor generico che riceve `prompt: string` come parametro dal chiamante (nessun prompt fisso incorporato); **nessun call-site attivo trovato** in `src/` (probabile modulo legacy/parcheggiato, come `dispatchAndMerge` in `pdfExtraction.ts`).
