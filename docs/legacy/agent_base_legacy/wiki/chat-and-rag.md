# Chat & RAG

## File chiave

- `src/hooks/useChat.ts` — orchestrazione: RAG → contesto → ai-proxy → post-processing.
- `src/lib/ai/prompts.ts` — `buildSystemPrompt()` per ruolo (medico/avvocato).
- `src/config/prompts.ts` — istruzioni trasversali (formato citazioni, dichiarazione persona).
- `src/lib/chat/persona.ts` — estrazione del tag `[[PERSONA: …]]` e mappa colore.
- Edge functions: `rag-search`, `ai-proxy` → `llm-gateway`.

## Flusso di un messaggio

1. **RAG** (`useChat.ts`): POST a `rag-search` con `{ query, patientId, topK: 30, topN: 8 }`.
   Ricerca ibrida pgvector + full-text fusa con RRF su `document_chunks` (niente reranker, vedi issue #20).
   ⚠️ La ricerca è per **patientId**: pesca da TUTTI i documenti del paziente, anche di
   sessioni precedenti — conseguenze sulle citazioni (vedi [citations.md](citations.md)).
2. I chunk vengono iniettati come contesto prioritario (`[NomeDoc (pag. N)]\n…`);
   `citationPages` mappa nomefile→pagina del chunk più rilevante (per aprire i PDF alla
   pagina giusta). `ragInfo` traccia l'esito → badge verde/grigio sotto la risposta
   (`RagBadge` in App.tsx).
3. Esiti RAG: `hit` (chunk trovati) / `empty` / `unavailable` (pipeline non pronta) /
   `off` (nessun paziente). In caso di miss → fallback al contesto completo documenti.
4. **Chiamata AI**: via `ai-proxy` (cascata chiavi, retry, allowlist) → `llm-gateway`
   (Lovable Cloud) → Gemini. Thinking cablato lungo il path (HISTORY §55).
5. **Post-processing risposta**: `extractPersona()` separa il tag `[[PERSONA: …]]` dal
   corpo (il tag RESTA nel `message.text` persistito; lo strip è solo a display);
   `preprocessCitations()` linka le citazioni; `formatMD()` ripara il markdown.

## Personas (EPISTEMIC ROUTER)

Il system prompt istruisce il modello a scegliere una persona e dichiararla in testa a
ogni risposta:
- medico: FRAMEWORK COACH / SOCRATIC GUIDE / RED TEAM PARTNER
- avvocato: CASE COACH / SOCRATIC JURIST / RED TEAM OPPONENT

UI: badge colorato sopra la risposta (COACH→verde, SOCRATIC→giallo, RED TEAM→rosso).

## Coerenza temporale e anti-ancoraggio

- **Cecità temporale** (§45): data/ora corrente iniettata, documenti in ordine
  cronologico, data referto strutturata → il modello può ragionare su "ieri/ultimo referto".
- **Anti-ancoraggio** (§54, commit `75ae57e`): istruzioni per rivalutare le conclusioni
  quando arriva informazione nuova che ribalta quanto detto prima.

## Persistenza e salvataggio

- Messaggi in `sessions.messages` (jsonb), auto-save **debounced 2s** e solo su dirty;
  flush esplicito quando si lascia la sessione (`backToPatientsHome`).
- Feedback 👍/👎 per messaggio → `sessions.feedback`.
- Export/import sessione come ZIP (`lib/chat/sessionZip.ts`) con reidratazione dei file
  da Drive.
- Comandi speciali: RIEPILOGO; pulsanti Riprova/Ricontrolla ora; rigenera ultima risposta.
- Debounce anti doppio-invio: 1.5s (`MIN_SEND_INTERVAL` in ChatPhase).

## Layout della chat (dal 07/07/2026)

In fase chat il contenitore pagina NON scrolla: `.didi-content--chat` è flex-column,
scrolla solo `.didi-chat-scroll` (messaggi) e `.didi-chat-composer` (input) è un fratello
statico fuori dal flusso. NON reintrodurre position:sticky sul composer
(vedi [LESSONS](../LESSONS.md)). CSS in `index.html`.

## Ricerca web

Toggle nel composer: attiva il grounding Google Search lato Gemini
(`GroundingSource` in `types/chat.ts`).
