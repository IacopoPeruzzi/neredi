# NeReDi sul modello locale — come si collega

Dal 07/12/2026 tutta l'AI di NeReDi passa da un **modello locale su un PC**, tramite l'API compatibile OpenAI
(`/v1/chat/completions` e `/v1/embeddings`) offerta da Ollama, LM Studio, llama.cpp server e vLLM. Niente Gemini, niente Lovable:
il ponte `llm-gateway` e il client della ricerca web Gemini sono stati tolti.

## Chi chiama il modello

| Edge Function | Compito | Modello usato |
|---|---|---|
| `ai-proxy` | chat clinica | `LOCAL_LLM_MODEL_CHAT` (se manca, `LOCAL_LLM_MODEL`) |
| `ai-proxy` | estrazione dal testo dei documenti | `LOCAL_LLM_MODEL` |
| `ai-proxy` | lettura delle pagine scansionate e delle foto (OCR, anche «Ri-analizza») | `LOCAL_LLM_MODEL_VISION` (se manca, `LOCAL_LLM_MODEL`, che allora deve leggere le immagini) |
| `contextualize` | contesto dei chunk dei documenti per il RAG | `LOCAL_LLM_MODEL_CONTEXTUALIZE` (se manca, `LOCAL_LLM_MODEL`) |
| `embed` | embedding di domande e documenti | `LOCAL_EMBED_MODEL` (predefinito `bge-m3`) |

Il frontend non è cambiato: manda ancora i nomi dei modelli di DiDi (`src/config/constants.ts`), che per il server sono solo **etichette**
del compito (`supabase/functions/_shared/models.ts`). Le pagine dei PDF arrivano già come immagini JPEG: niente PDF binari al modello.
Codice: `supabase/functions/_shared/local-llm.ts` (chat), `_shared/local-embed.ts` (embedding), `ai-proxy/core.ts`.

## Secret delle Edge Function (Supabase → Edge Functions → Secrets)

| Secret | Obbligatorio | Significato |
|---|---|---|
| `LOCAL_LLM_URL` | sì | base dell'API, es. `https://<indirizzo-del-pc>/v1` |
| `LOCAL_LLM_MODEL` | sì | modello di base |
| `LOCAL_LLM_MODEL_CHAT`, `LOCAL_LLM_MODEL_VISION`, `LOCAL_LLM_MODEL_CONTEXTUALIZE` | no | modelli dedicati per compito |
| `LOCAL_LLM_API_KEY` | consigliato se il PC è raggiungibile da internet | inviata come `Authorization: Bearer` |
| `LOCAL_LLM_JSON_MODE` | no | `json_object` (predefinito) oppure `none` per i server che rifiutano `response_format` (LM Studio) |
| `LOCAL_LLM_TIMEOUT_MS` | no | attesa massima per risposta, predefinita 120000 |
| `LOCAL_LLM_CONTEXTUALIZE_MAX_CHARS` | no | testo del documento passato a `contextualize`, predefinito 24000 caratteri |
| `LOCAL_EMBED_URL`, `LOCAL_EMBED_API_KEY` | no | se mancano si usano `LOCAL_LLM_URL` e `LOCAL_LLM_API_KEY` |
| `LOCAL_EMBED_MODEL` | no | predefinito `bge-m3`; deve produrre **1024 valori** (colonne pgvector) |
| `MODEL_CHAT` | no | etichetta della chat, uguale a `VITE_MODEL_CHAT` del frontend (predefinita `gemini-3.1-flash-lite`) |
| `RAG_WIKI_MIN_SIMILARITY` | no | soglia del RAG sulla wiki: **da ritarare** con `scripts/wiki-index/calibra.ts` |

Non servono più: `LLM_BRIDGE_URL`, `LLM_BRIDGE_SECRET`, `LOVABLE_API_KEY`, `GEMINI_API_KEY_FREE`, `GEMINI_API_KEY_BILLING`, `RAG_EMBED_MODEL`,
`MODEL_AI_PROXY`, `MODEL_FALLBACK_FULL`, `MODEL_LAST_RESORT`, `MODEL_OCR_REANALYZE`, `MODEL_CONTEXTUALIZE`.

## Da decidere e verificare al collegamento

1. **Come Supabase raggiunge il PC.** Le Edge Function nel cloud di Supabase non vedono `localhost` del PC. Strade possibili: esporre il
   server del modello con un indirizzo HTTPS pubblico protetto da chiave (tunnel), oppure far girare Supabase sul PC stesso (in quel caso
   `LOCAL_LLM_URL` punta al PC dalla rete dei container, non a `localhost`).
2. **Durata.** Le Edge Function hanno un limite di durata per richiesta; una chat con un prompt lungo su un modello locale può essere lenta.
   `LOCAL_LLM_TIMEOUT_MS` deve restare sotto quel limite. Su tempo scaduto `ai-proxy` non ritenta e risponde con un errore ritentabile.
3. **Finestra di contesto.** Il prompt della chat (sistema + scheda clinica + documenti + wiki + storia) è lungo. Il server del modello va
   configurato con una finestra ampia: Ollama, se non lo si configura, usa una finestra piccola e **taglia in silenzio** l'inizio del prompt.
4. **Visione.** Per le pagine scansionate serve un modello che legga le immagini (`LOCAL_LLM_MODEL_VISION`), e la sua qualità sui referti
   con caratteri a punti va provata su documenti finti prima dell'uso.
5. **JSON.** L'estrazione dei documenti chiede JSON. Con `json_object` il server lo garantisce; con `none` lo chiede solo il prompt.
6. **Ricerca web.** Era il grounding Google Search di Gemini: non c'è più. Se il fisioterapista la attiva, `ai-proxy` risponde 501
   («La ricerca web non è disponibile con il modello locale»). Il pulsante e la nota del prompt sulla ricerca web sono ancora quelli di DiDi.
7. **Prove sul campo.** Il codice è provato con test offline (server finto); nessuna chiamata a un modello vero è stata fatta.

## Embedding e indice della wiki
Stesso modello ovunque: domande (`embed`), documenti (`index-document` → `embed`) e wiki (`scripts/wiki-index/build.ts`, che usa
`NEREDI_EMBED_URL`/`NEREDI_EMBED_MODEL` dal terminale). Cambiando modello: rifare l'indice della wiki e lanciare `scripts/reembed-chunks.ts`.
