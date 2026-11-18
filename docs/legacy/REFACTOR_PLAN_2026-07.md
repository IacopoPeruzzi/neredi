# Allineamento DiDi_Cloud_Clouflare_Next a didi_allcloud_cloudflare

> Documento di conoscenza condivisa tra utente e coding agent.
> Sorgente di verità: `../didi_allcloud_cloudflare` (SOLO lettura, mai modificare).
> Regole: commit atomici, `npx tsc --noEmit` + `npm run build` verdi a ogni step,
> HISTORY.md aggiornato a ogni step completato (AGENT_INSTRUCTIONS §1.2/§1.3).

## Avanzamento (legenda: ⬜ da fare · 🔄 in corso · ✅ fatto)

- ✅ **1. Prompt/config**: temp chat → 0.1, rimozione riferimenti Drive nel prompt medico
- ✅ **2. Validazione documenti**: estrazione role-aware (classify+extract) + UI split-view + fase `validation`
- ✅ **3. Salvataggio chat**: auto-save debounced ~2s su messaggi/documenti + resume in `reasoning`
- ✅ **4. Separazione ruoli**: estrazione legale + query wiki per ruolo + dati estratti/wiki nel contesto chat + label UI
- ✅ **5. Wiki**: copia contenuti (159+11) + seed-wiki.ts (170 articoli seedati) + load on mount + query per ruolo
- ✅ **6. UI fondamentali**: citazioni cliccabili+preview, feedback UI, Enter+copia, search pazienti/sessioni+rinomina
- ⬜ **Parità Chat**: Google Search, ZIP export/import, RIEPILOGO, streaming, rigenera/modifica
- ✅ **Parità Documenti**: PdfPreview in preview citazioni ✅, re-analisi ✅, classificazione/stato ✅, Drive download/delete ✅ (edge fn esistenti, no redeploy)
- ✅ **Parità Pazienti**: cancellazione definitiva paziente (cascade)
- ✅ **Parità Wiki**: grafo D3 ✅, ricerca wiki ✅, modifica articolo ✅, RAG search ✅ (rag-search integrata in chat)
- ✅ **Parità Auth/Altro**: link Google ✅, indicatori stato documento ✅; trascrizione audio: non presente nel vecchio progetto (esclusa)
- ⬜ **Finale**: docs (HISTORY/CODEBASE_STRUCTURE/README) + push

---

## Context

L'utente ha provato l'app refactorata (`DiDi_Cloud_Clouflare_Next`) e ha trovato 6 aree
da sistemare. Il progetto sorgente di verità è `didi_allcloud_cloudflare` (mai modificarlo —
solo leggerlo come riferimento). L'obiettivo è importare nel refactor — in modo più ordinato —
le funzionalità fondamentali già presenti nel vecchio progetto, e produrre una lista del resto
che manca così l'utente decide cosa reintegrare.

Note di esplorazione (verificate sul codice):
- I **system prompt** (`src/lib/ai/prompts.ts`) sono già **byte-identici** tra i due progetti.
  La sola divergenza "prompt" reale è la **generation config** (temperatura) e un riferimento
  Drive obsoleto nel prompt medico.
- Il **bug salvataggio chat** è confermato: `saveCurrentSession` esce se `!isDirty`, e `isDirty`
  viene messo a `true` solo in `startSensing` (upload documenti), mai all'invio di un messaggio.
- La **fase di validazione documenti** (split view documento↔parametri) **non esiste** nel
  refactor; inoltre `analyzeDocuments` produce sempre `data: []` (nessuna estrazione di parametri).
- La **wiki** è vuota: cartelle `wiki/` e `wiki_legal/` esistono ma sono **vuote**, non c'è
  seed script, e `loadLibraryItems` non viene mai chiamato.

---

## Scope di questo intervento (i 6 punti)

### 1. Prompt — temperatura/config identiche + rimozione riferimenti Drive
- **File**: `src/hooks/useChat.ts`, `src/lib/ai/prompts.ts`, `src/lib/pdf/index.ts`, `src/config/constants.ts`
- Allineare la `generationConfig` della chat ai valori del vecchio progetto:
  `temperature: 0.1` (oggi è `0.7`). Verificare anche `maxOutputTokens` e l'eventuale
  `thinkingConfig` rispetto a `didi_allcloud_cloudflare` (chat: thinking ON; estrazione: OFF).
- I prompt testuali sono già identici → **non toccarli** se non per rimuovere i riferimenti
  a cartelle Drive non più usate: nel prompt medico (`buildMedicoPrompt`, riga ~88) togliere
  l'URL `https://drive.google.com/drive/folders/...` e `[Sito B]`, lasciando intatto il resto.
- Confermare i `MODEL_*` in `constants.ts` corrispondono a quelli del vecchio progetto.

### 2. Fase di validazione documenti (split view editabile)
- **File nuovi/modificati**: `src/lib/pdf/index.ts` (estrazione parametri), `src/App.tsx`
  (nuova fase "validation" nel phase router), nuovo componente
  `src/components/documents/DocumentValidation.tsx`, riuso di
  `src/components/documents/PdfPreview.tsx` (già presente).
- **Estrazione**: portare dal vecchio progetto i prompt role-aware di estrazione che popolano
  `DocumentAnalysis.data: ExtractedItem[]` (`{category, value, source}`), con le categorie
  mediche (Anamnesi, Sintomi, Esami, Terapie, Parametri Vitali, Diagnosi) e legali
  (Parte_Ricorrente, Profilo_Colpa, Danni_Rivendicati, Norme_Citate, ecc.). Mantenere
  `temperature: 0.1` e `disableThinking: true`.
- **UI** (riprodurre il layout del vecchio `index.tsx` ~righe 8233-8452): split orizzontale
  con `react-resizable-panels` (già in dipendenze):
  - SINISTRA: anteprima documento — PDF via `PdfPreview`, immagini via `<img>`, testo/CSV come
    testo estratto. Toggle "Vedi Testo / Vedi Grafica".
  - DESTRA: lista di card parametri editabili (category/value/source), con add/remove/edit.
  - In fondo: pulsante "Conferma e Valida" che fa `isValidated: true` + `lastValidatedAt`
    e sblocca il passaggio alla chat ("sigillatura").
- Phase router: `upload → sensing → validation → reasoning` (la chat richiede i doc validati).

### 3. Fix salvataggio/caricamento chat
- **File**: `src/App.tsx`, eventualmente `src/hooks/useChat.ts`.
- Marcare la sessione "dirty" anche quando cambiano i messaggi chat (e feedback), non solo
  all'upload. Approccio del vecchio progetto: auto-save **debounced ~2s** su variazione di
  `messages / documentsData / feedback`, invece dell'attuale intervallo fisso di 60s gated da
  `isDirty`. Implementare un `useEffect` che osserva `chat.messages` (+ documentsData, feedback)
  e chiama un `saveSession` debounced quando c'è una sessione attiva.
- **Bug correlato**: in `selectPatient`, quando esiste già una sessione con messaggi, oggi
  imposta sempre `phase = "upload"`. Caricare i messaggi e, se presenti, entrare in
  `reasoning`; usare un ordinamento esplicito per scegliere la sessione più recente (non
  affidarsi a `existingSessions[0]`).
- Verificare che `saveSession` scriva davvero su `sessions` (colonne jsonb già fixate).

### 4. Separazione ruoli medico/avvocato (oltre al tema)
- **File**: `src/App.tsx`, `src/lib/pdf/index.ts`, `src/lib/ai/prompts.ts` (già role-aware),
  `src/hooks/useWiki.ts` (già role-filtered), `seed wiki` (punto 5).
- Confermare e completare il flusso del `role` end-to-end:
  - **Prompt**: già differenziati (ok).
  - **Estrazione documenti**: usare prompt/categorie legali quando `userRole === "avvocato"`
    e `docType.tipo === "legale"` (oggi `analyzeDocuments` non distingue le categorie).
  - **Wiki**: medico vede `['both','medico']`, avvocato vede `['both','medico','avvocato']`
    (allineare `useWiki` alla logica di `didi_allcloud_cloudflare/src/lib/wiki.ts`; oggi il
    refactor filtra solo `[role,'both']` → l'avvocato non vede la wiki medica).
  - **Label UI** già parzialmente differenziate (paziente/caso) — verificare coerenza.

### 5. Caricamento elementi wiki (seed + load on mount)
- **File**: `src/hooks/useWiki.ts`, `src/App.tsx`, nuovo `scripts/seed-wiki.ts`, contenuti
  `wiki/` e `wiki_legal/`.
- **Contenuti**: copiare i 159 file `.md` di `wiki/` e gli 11 di `wiki_legal/` da
  `didi_allcloud_cloudflare` nel refactor (sono dati, non codice del vecchio progetto).
- **Seed**: portare `scripts/seed-wiki.ts` (usa `SUPABASE_SERVICE_ROLE_KEY`, upsert batch su
  `wiki_articles` con `role` derivato dalla cartella: `wiki/`→`medico`, `wiki_legal/`→`avvocato`,
  id `wiki-<slug>` / `wiki_legal-<slug>`, `category`). Documentare il comando `npx tsx scripts/seed-wiki.ts`.
- **Load**: aggiungere in `useWiki` un `useEffect` che chiama `loadLibraryItems()` al mount e
  quando cambia `role` (oggi non viene mai invocato). Allineare la query role a quella del punto 4.

### 6. Riprendere gli elementi fondamentali della UI dal vecchio progetto
Confermato con l'utente: includere in questo intervento **tutte e quattro** le UI essenziali:
- **Citazioni cliccabili + preview**: handler su `[rif:File.pdf#...]` (parsing già in
  `src/lib/chat/citations.ts`) che apre l'anteprima documento (riuso `PdfPreview`).
- **Feedback messaggio (UI)**: pollice su/giù + commento sui messaggi AI; `Feedback` type e
  `useChat.sendFeedback` esistono già — collegare la UI e persistere su `sessions.feedback`.
- **Invio con Enter + copia messaggio**: `onKeyDown` (Enter invia, Shift+Enter newline) e
  tasto copia per ogni messaggio.
- **Search pazienti/sessioni + rinomina sessione**: campo ricerca su lista pazienti/sessioni
  (filtro client su nome/ID/anonymizer) e rinomina inline (`session_name` già scrivibile).

---

## OBIETTIVO: parità completa col vecchio progetto

L'utente ha scelto di **puntare alla parità totale** con `didi_allcloud_cloudflare`.
Oltre ai 6 punti sopra, reimplementare nel refactor (in modo ordinato, hook/componenti dedicati
invece del monolite `index.tsx`) anche tutte le feature oggi MISSING/PARTIAL. Da affrontare in
fasi successive, ciascuna con `tsc`+`build` verdi prima di proseguire:

**Chat**
- ✅ Google Search grounding (toggle ricerca web; `tools:[{googleSearch:{}}]` via ai-proxy, **deployato**; fix shape `config`).
- ✅ Export sessione ZIP + import da ZIP (`src/lib/chat/sessionZip.ts`).
- ✅ Comandi speciali RIEPILOGO / SALVA SESSIONE (già nei prompt; output JSON reso da react-markdown).
- ⬜ Streaming risposta — RICHIEDE supporto SSE in ai-proxy (redeploy).
- ✅ Rigenera ultima risposta (`useChat.regenerateLast`).

**Documenti**
- Integrazione `PdfPreview` nel layout chat (split resizable).
- Re-analisi documento on demand.
- Drive download + delete (riuso edge functions `drive-download`, `drive-delete`).
- Classificazione documento + categorie esplicite in UI.

**Pazienti/Sessioni**
- Cancellazione definitiva paziente (cascade su sessioni/documenti) oltre all'archiviazione.

**Wiki / Knowledge**
- Grafo wiki force-directed funzionante (`react-force-graph-2d`+`d3-force`, già in deps) al
  posto del fallback a griglia.
- Ricerca wiki (filtro su `wikiSearchQuery` già in stato).
- Modifica articolo wiki (oggi solo add).
- RAG search semantica via edge function `rag-search` (pgvector) integrata nel contesto chat.

**Auth**
- ✅ Link identità Google a un account email/password esistente (`linkGoogleIdentity` + bottone in Impostazioni).

**Altro**
- Indicatori di stato documento (pending/processing/complete) in UI.
- (Trascrizione audio: non chiaramente presente nemmeno nel vecchio progetto → verificare
  prima se esiste davvero; altrimenti escludere.)

> Nota: questo è un intervento ampio. Verrà eseguito per gruppi tematici, commit atomici, con
> `npx tsc --noEmit` + `npm run build` verdi a ogni step (AGENT_INSTRUCTIONS §1.2/§1.3), e
> aggiornamento di HISTORY/CODEBASE_STRUCTURE/README a fine lavoro.

---

## Inventario di partenza (stato attuale refactor vs vecchio progetto)

Raggruppato per area. PRESENT/PARTIAL/MISSING nel refactor. Tutto ciò che è PARTIAL/MISSING
rientra nell'obiettivo di parità completa qui sopra.

**Chat**
- Google Search grounding / ricerca web — MISSING
- Citazioni cliccabili con preview documento — PARTIAL (parsing sì, click/preview no)
- Feedback messaggio (pollice su/giù + commento) — PARTIAL (type+hook, manca UI)
- Export sessione ZIP (json + documenti) — MISSING (deps presenti)
- Import sessione da ZIP — MISSING
- Comandi speciali RIEPILOGO / SALVA SESSIONE — MISSING
- Streaming risposta — PARTIAL (attende risposta intera)
- Rigenera / Modifica / Copia messaggio — MISSING
- Invio con tasto Enter — MISSING

**Documenti**
- PdfPreview con zoom/navigazione — PRESENT (ma non integrato nella chat)
- Analisi PDF grandi in background (chunk) — PRESENT
- OCR pagine immagine — PRESENT
- Classificazione documento + categorie — PARTIAL
- Re-analisi documento — MISSING
- Drive download/delete — PARTIAL (upload presente)

**Pazienti/Sessioni**
- Rinomina sessione — PARTIAL (campo sì, UI no)
- Più sessioni per paziente — PRESENT
- Ricerca pazienti / sessioni — MISSING
- Cancellazione definitiva paziente — PARTIAL (solo archivia)

**Wiki**
- Grafo wiki force-directed (D3) — MISSING (solo fallback a griglia)
- Ricerca wiki — PARTIAL
- Aggiungi/modifica articolo wiki — PARTIAL (add sì, edit no)
- RAG search (pgvector, rag-search edge fn) — MISSING

**Admin/Settings/Auth** — in gran parte PRESENT
- Link identità Google a account esistente — PARTIAL

**Altro**
- Trascrizione audio — MISSING
- Indicatori stato documento in UI — PARTIAL

---

## Verifica (end-to-end)
- `npx tsc --noEmit` e `npm run build` puliti dopo ogni gruppo di modifiche.
- Seed wiki: eseguire `npx tsx scripts/seed-wiki.ts`, poi login come medico e come avvocato e
  verificare che la libreria si popoli con i set corretti.
- Chat: inviare messaggi, attendere ~2s, controllare riga `sessions` su Supabase
  (`messages` non vuoto); refresh → la conversazione si ricarica entrando in `reasoning`.
- Validazione: caricare un PDF e un CSV → fase validation mostra documento a sinistra e
  parametri editabili a destra → "Conferma e Valida" → si può avviare la chat.
- Ruoli: come avvocato, caricare un documento legale → categorie legali estratte; wiki include
  articoli legali + medici.
