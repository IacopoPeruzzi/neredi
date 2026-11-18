# Worklog — diario cross-repo

> Una voce per sessione di lavoro: cosa è stato fatto, commit (stessi hash-coppia sui due
> repo: 1 / 2), cosa resta aperto. Lo storico precedente al 07/07/2026 è in
> `../didi-lovable-1/agent_base/HISTORY.md` (57 sezioni).

---

## 29/09/2026 — Suite di test automatici (fasi 1-3) + CI con soglie di coverage (fase 6)

Il progetto non aveva test: la CI faceva solo typecheck e build. Piano in 6 fasi, tracciato
nell'item "Suite di test automatici + CI" sul board Heart. Guida in `wiki/testing.md`.
- **Fase 1**, unit test di `src/lib`: -1#21 `cac5463` / -2#2 `ab84577`.
- **Fase 2**, hook + `analyzeDocuments` con un Supabase finto che vieta `SELECT *`:
  -1#23 `6589273` / -2#4 `204eab0`. Tre giri di Copilot e una review Gemini.
- **Fase 3**, componenti React + smoke di App: -1#29 `7067937` e il follow-up Gemini
  -1#33 `b87c44c`. **Solo -1**: la UI di -2 è pre-redesign (#25).
- **Fase 6**, CI a due job (`typecheck-and-build`, `unit-test`) con soglie di coverage a
  cricchetto: -1#43 / -2#7. `main` **non si può proteggere** (piano Free, repo privati:
  branch protection e rulesets rispondono 403).
- Coverage: -1 dal 21% al 68%, -2 al 51%. Ogni fase è stata verificata con mutation check a
  mano (rompere il codice, il test deve diventare rosso).
- **Bug trovati dai test**, ciascuno con un test `it.fails` e una issue `bug`: #34-#40,
  -2#6. Due sono P1: "Rigenera" rimanda la vecchia risposta al modello (#35); query senza
  filtro `user_id` (#38).
- **[info], nessuna priorità**: #24 (gate invito solo lato client), #25 (UI divergente fra
  i repo, inclusa la dark mode), commento su #16 (altro codice morto, anche parte dei test
  della fase 1).
- **Da fare**: fase 4, E2E Playwright (#41, con il problema del worker pdf.js caricato da
  unpkg); fase 5, edge function Deno + redeploy (#42).

## 29/09/2026 — Confronto con Lovable sulle migliorie (nessuna modifica al codice)

Chat con Lovable mediata da Gaia: solo discussione, senza build, test o crediti. Resa
modesta: all'inizio Lovable ha lavorato su fatti sbagliati (App.tsx di "1.100 righe",
OCR "da aggiungere", uno streaming SSE che non esiste) e sul reranker ha cambiato idea
appena ha visto i numeri. Salvato solo il poco di nuovo:
- **#10**: commento con pulizia orfani via `NOT EXISTS`, FK `NOT VALID` + `VALIDATE`,
  Drive best-effort.
- **#24**: commento con il design `pending_invite` + RLS + RPC per il login OAuth, e
  fail-closed. Resta [info].
- **#26** (nuova, Backlog P2): timeline del paziente su `documentDate`/`docType`/`esito`,
  con l'azione "cita in chat".
- **#27** (nuova, Backlog P2): filtro esplicito per tipologia di documento nel RAG, mai
  inferito dal modello. Poi corretta nei commenti: `document_chunks.document_type` esiste
  già (solo `tipo`, manca `sottotipo`).
- Secondo giro (25 domande a Lovable, per il bonus crediti) verificato sul codice:
  - **#31** (nuova, Backlog P2): in validazione conservare il valore estratto originale
    quando il medico lo corregge (oggi `updateDocItem` lo sovrascrive).
  - **#32** (nuovo bug, Backlog P2): un documento caricato in conversazione si aggira
    tornando alla chat dallo stepper, senza validarlo. Entra nel contesto non rivisto e
    resta fuori dal RAG.

---

## 29/09/2026 — Wiki: tolto il ripiego alfabetico, issue #7 (`eecd005` / `0023344`)

- Rimosso da `useChat.ts` il ripiego che iniettava i primi 6 articoli wiki in ordine
  alfabetico quando il RAG era vuoto. Il commento ora dice il vero: il modello vede solo i
  titoli della wiki. Comportamento invariato in 156/159 risposte reali. PR #28 / #5, Copilot
  senza rilievi, CI verde.
- La ricerca vera nella wiki è rimandata a **#30** (Backlog): cambia le risposte cliniche. Le
  misure (soglia 0.65, escludere `INDEX`, query con messaggio precedente, segnale debole di
  estratti usati fuori contesto) sono nella issue e vanno validate da un medico.
- ⚠️ **Incidente:** l'A/B di valutazione è passato dal bridge `llm-gateway` e ha esaurito i
  crediti Lovable, bloccando chat ed embedding in produzione (402) finché Gaia non li ha
  ricaricati. Regola: **mai valutazioni o giudici LLM sul bridge di produzione**; solo con
  una chiave dedicata e con il via libera esplicito di Gaia.

---

## 29/09/2026 — Pin pre-modifiche + antibiogrammi appiattiti, issue #6 (`8a68cc6`+`936995a` / `03ce263`)

### Pin
Tag annotato `pin-2026-09-29-pre-modifiche-sostanziali` su `lab` prima delle modifiche
sostanziali: repo 1 → `4a53bee`, repo 2 → `2f8637b`.

### Antibiogramma con griglia appiattita (didi-lovable-1#6, PR #18 + #19, repo 2 PR #1)
La issue descriveva il testo PyMuPDF/OnPrem (sigla su una riga a sé). **Qui il bug era più
largo**: `extractPageText` unisce gli item pdf.js con spazi → la pagina arriva su UNA riga,
quindi la regola `^NOME_FARMACO  [SIR]` di `looksLikeSusceptibilityTable` non scattava mai e
il rilevatore viveva solo di titolo + legenda/MIC. Anche la regex proposta nella issue
(`/^\s*[SIR]\s*$/gm`) qui non avrebbe mai fatto match.

Fix in `src/lib/pdf/pdfPreprocess.ts`: `countAntibioticSirPairs` — ≥ 3 farmaci noti
(`ANTIBIOTIC_STEMS`) ciascuno seguito da sigla R/I/S **maiuscola** isolata, senza ancoraggi
di riga (regge riga unica pdf.js e righe separate OCR). Sigla maiuscola da rilievo Copilot:
"ciprofloxacina i …" in una lettera faceva scattare la regola (riprodotto, poi escluso).

Verifica: estrazione pdf.js identica all'app sui 149 PDF di `materiale_test_didi`, prima/dopo.
+6 pagine, tutte antibiogrammi veri, 0 falsi positivi: continuazioni p2 di 4701093,
62129013, 6269173 + tre antibiogrammi **completi** mai mandati alla visione (61399814,
62069110, 62060314 — titolo ma niente legenda/MIC).

**Lezione**: le euristiche su testo estratto vanno provate sul testo che produce *questa*
pipeline (pdf.js, item uniti da spazi), non su quello di altri estrattori.

### Issue #8 (contextualize → intestazione): NON applicata, reranker rotto (#20)
Confronto ripetuto su 10 pazienti "Heart aperte" (109 doc, 406 chunk, 164 domande) con la pipeline
di produzione riprodotta (chunking di `index-document`, BM25 Postgres `italian` su `content`, RRF
k=60 top 30, rerank su `content`). Solo RRF: passaggio@8 LLM 78,0% · intestazione 63,4% · nessun
contesto 67,1% (ΔMRR intestazione−LLM −0,167, IC95% [−0,224, −0,108]). Con reranker funzionante tutte
≈ 84,8%. **Il reranker in produzione non gira mai**: `Supabase.ai.Session` non ha `rerank`, log di
DiDi Cloud del 18/09 = `session.rerank is not a function` su ogni chiamata → issue #20. Rimuovere
`contextualize` ha senso solo DOPO il fix di #20. Bozza del codice in `git stash` di repo 1
("issue8-draft-chunk-header"); script e dati del confronto in `Nexus/issue8-eval/`.

**Esito #20 (`a427719` / `86f452a`, PR #22 / #3)**: reranker **rimosso**, non sistemato. Il client passa
alla chat tutti gli 8 chunk → conta l'insieme. Su 164 domande con Gemini reale: RRF 78,0%, + rerank
Gemini 3.1-flash-lite 78,0% (p50 1,1 s), + 3.5-flash-lite 78,0% (p50 1,4 s); solo bge-reranker cambia
l'insieme (83,5%) ma è un provider esterno, scartato. `rag-search` v12 deployata su DiDi Cloud. Di
conseguenza #8 resta senza base: in solo-RRF `contextualize` batte l'intestazione (78% vs 63%).
Nota: `gemini-2.5-flash-lite` non è più servito alle chiavi nuove (404); le misure sono su 3.1/3.5.

Accesso Supabase: CLI linkata a DiDi Cloud (`iydnkedpgsmsjlylvgjv`, quello vero; `xmouzkcekfehvhwgiotz`
è Lovable Cloud). Log via `~/.local/bin/supabase-logs "<SQL su tabella logs>" 24 <ref> <giorni_fa>`
(finestra max 24h, API soggetta a throttling).

---

## 18/09/2026 — Ritocchi estetici pre-test stakeholder (`4355737` / `077d289`)

Solo presentazione, nessuna logica toccata (test con gli stakeholder imminente).

### Header "Validazione parametri" scollato (solo repo 1)
Lo sticky in `DocumentValidation.tsx` sembrava staccato e i chip dei documenti ci
passavano sopra. Causa: il contenitore scrollabile in `App.tsx` ha `px-9 py-8` e Chrome
aggancia gli sticky al bordo **interno** del padding → 32px di vuoto sopra la barra.
Fix: `sticky -top-8 -mx-9 px-9 pt-8` (compensa il padding), bordo inferiore + ombra
leggera, etichetta "Fase 3" dentro il blocco sticky. Nel repo 2 l'header non è sticky
(non ha ricevuto il restyle): niente da fare lì.

### Badge RAG con molte fonti
`RagBadge` era una pillola `rounded-full` + `items-center`: con 6 file a capo su 4 righe
gli angoli si deformavano. Ora box `rounded-xl`, icona allineata alla prima riga, testo
"RAG: N passaggi da K documenti" e le fonti come chip troncati (`title` col nome intero).
Repo 1: `src/components/chat/ChatPhase.tsx`; repo 2: `RagBadge` inline in `src/App.tsx`
(stile CSS-var vecchio).

**Nota divergenza**: i repo sono più divergenti di quanto dica la tabella in `CLAUDE.md` —
il 2 non ha `src/components/chat/` e ha un `DocumentValidation.tsx` pre-restyle.

### Secondo giro (`75a856f` / `ae67705`)
- **Elenchi aperti in linea**: il modello scrive "Ecco i pilastri: * **Primo**..." e markdown
  legge l'asterisco come testo. Nuova `breakInlineListStarts()` in `lib/chat/markdown.ts`
  (identica nei due repo), applicata **al render** in `MarkdownBody` così vale anche per i
  messaggi già salvati: `* `/`- ` dopo `:` (anche `:**`) sulla stessa riga → a capo. Testata
  senza falsi positivi su `2 * 3`, `**grassetto**`, `*corsivo*`.
- **Riga fonti RAG discreta** (feedback Gaia: box verde troppo invasivo, gergo tecnico): ora
  una riga grigia "Basato su 6 documenti del paziente · 8 passaggi" con freccina, cliccabile
  per srotolare i chip dei file; "Nessun documento del paziente pertinente…" / "Documenti non
  ancora consultabili…" restano righe mute. Stato `open` solo locale al badge.

### Terzo giro — chip fonti cliccabili (`4a53bee` / `2f8637b`)
I chip srotolati aprono l'anteprima del documento riusando **lo stesso** `onCitationClick`
delle citazioni nel testo (`openCitation` in App.tsx: stato locale → `documentsData` →
`patient_documents` → Drive). Nessun nuovo lookup: `ragInfo.sources` sono i `documentName`
del RAG, cioè gli stessi nomi che le citazioni già risolvono. `stopPropagation` sul chip
evita di richiudere la riga.
**Test**: il login OAuth dal browser automatizzato è bloccato da Cloudflare (supabase.co),
quindi niente end-to-end con dati reali. Fatto un harness temporaneo (`__ragtest.html` +
`src/__ragtest.tsx`, poi rimossi) che monta `ChatPhase` vero con messaggi finti:
verificati elenco a capo (anche `**grassetto:** - `), `2 * 3` intatto, riga fonti
espandibile, click chip → handler riceve il nome file completo, riga resta aperta,
console pulita. Repo 2 (badge inline in App.tsx): stesso codice, solo tsc+build.

`tsc --noEmit` e `npm run build` verdi su entrambi. Board "Heart": item creato (Done / P1).

## 10/07/2026 — Risposte vuote: deadlock arena, escalation modelli, chat su flash

### Fix: risposta vuota = errore ritentabile, non candidata da votare (`12ba3dc` / `e596446`)
In arena il modello ha prodotto **due risposte vuote**: composer bloccato in attesa di un
voto su due bolle vuote, senza Riprova. Causa: il bridge Lovable può rispondere **HTTP 200
con `content: ""`** (filtro safety, budget di output consumato dal thinking, troncamento);
`ai-proxy` inoltrava la stringa vuota come testo valido e `callAi` restituiva `ok:true,
text:""`, quindi `resA.ok && resB.ok` costruiva il turno di confronto. Il turno degenere
finiva anche in `sessions.messages` (persistito → deadlock permanente).
Fix su tre livelli: **ai-proxy** (contenuto vuoto = fallimento, si sale nella scala dei
modelli; `finishReason`/`blockReason` nei log, anche nel ramo grounding), **useChat/callAi**
(`rawText` vuoto → `ok:false, retryable:true`, così l'arena ricade sui percorsi già previsti:
un solo braccio valido → risposta normale senza voto; entrambi vuoti → errore con Riprova),
**App.tsx** (turno arena votabile solo con entrambe le candidate non vuote; i turni degeneri
già salvati si mostrano come errore ritentabile e Riprova rigenera dall'ultimo messaggio).

### Chat clinica su `gemini-2.5-flash` (`e569d62` / `bd1f237`)
Consumo crediti misurato ampiamente sotto budget; flash-lite col thinking a budget `low` è
anche la configurazione più esposta alle risposte vuote. PDF/OCR restano su flash-lite.
Trappola risolta: `useSettings` leggeva `didi_selected_model` da localStorage, quindi il
vecchio default (lite) sarebbe sopravvissuto per sempre agli utenti esistenti; ora un modello
salvato è accettato solo se ancora fra quelli offerti (`SELECTABLE_MODELS`).

### Scala di escalation dei modelli in ai-proxy (`a0b354a` / `154b887`)
Con la chat su flash, la vecchia catena `[model, FALLBACK_FULL]` lasciava flash **senza
fallback**. Introdotta la scala `lite → flash → pro` (`escalationChain`): dal modello
richiesto si sale di un gradino solo su errore transient (503/429/rete) o su risposta vuota.
`MODEL_LAST_RESORT=gemini-2.5-pro` (secret, default nel codice) **non è richiedibile dal
client**: resta fuori da `ALLOWED_MODELS`, che è la guardia costi. `llm-gateway` mappava già
`gemini-2.5-pro` → nessuna modifica lì.

### Documenti: anteprima sempre visibile, analisi annullabile (`5c59825` / `1de49a2`)
Tre sintomi segnalati, due cause. **(a)** "Anteprima non disponibile" alla riapertura di una
sessione: `saveSession` non persiste il base64 dei file già su Drive (`stripPersistedFileBytes`),
quindi al ripristino `data` è vuoto. L'anteprima citazioni faceva già lazy-load da Drive, la
validazione no → aggiunto `useDocuments.hydrateFileData(file)` (dedup delle richieste in volo
via ref) e stato "Recupero da Drive…" nel pannello; il link Drive resta solo come fallback
d'errore. Corretta anche l'anteprima immagine, che costruiva un `data:` URL vuoto.
**(b)** Banner "Analisi N/N" bloccato dopo l'eliminazione del documento in elaborazione **e**
documento sovrascritto duplicato in validazione: `analyzeDocuments` non era annullabile e i
suoi risultati rientravano nello stato anche per file non più presenti (documento fantasma
senza file). Aggiunto `AnalyzeOptions.isCancelled(fileId)` — interrogato prima di iniziare un
documento, fra i batch OCR (`OcrProgress.shouldAbort`) e prima di emettere il risultato — e
`useDocuments.cancelAnalysis(fileId)`, chiamato da `removeFile` e dal ramo "sovrascrivi".
Limite noto: la chiamata di estrazione già in volo non è abortibile, il banner può sopravvivere
fino alla sua risposta.
Di contorno (`49537e5` / `a5517f4`): il riepilogo diceva "Hai già N documento/documents
analizzati", stringa rimasta a metà fra italiano e inglese → ora concorda al singolare/plurale.

### Deploy e tracking
`supabase functions deploy ai-proxy` sul Supabase esterno (`iydnkedpgsmsjlylvgjv`, DiDi
Cloud). Board Heart: 2 item nuovi (fix arena P0, cambio modello P1), entrambi In review
finché non si verifica Riprova sull'app deployata.

### Aperto
- **Cesura nei dati arena**: i voti raccolti prima del 10/07/2026 sono su flash-lite, quelli
  dopo su flash. Il Sheet logga `model` per riga → segmentare prima di confrontare i prompt.
- Verificare sull'app live (didi-cloud-2) che il turno bloccato mostri Riprova e riparta
  dall'ultimo messaggio utente. Se la causa era un filtro sull'input, il retry rifallisce ma
  il composer resta usabile.
- Da valutare: l'escalation su risposta vuota arriva fino a `pro`; se la causa è un filtro
  safety, `pro` verrà filtrato uguale e la chiamata costosa è sprecata. Se succede spesso,
  limitare l'escalation-su-vuoto a un solo gradino.

---

## 08/07/2026 — Modalità arena: confronto A/B dei prompt del Prof. Rizzo

### Arena a 3 bracci (`1685153` / `bb8fe5a`)
Il prof ha mandato DUE prompt ("Agentic Engineering & Temporal Harness" e "Computational
Logic & Temporal Harness", md nella root del parent): invece di sostituire il prompt su
didi-lovable-2, implementato un confronto A/B blind stile LMArena. In modalità arena ogni
domanda del medico genera **due risposte** da due bracci estratti a caso tra i tre (attuale
+ 2 prof), stesso contesto (RAG eseguito una sola volta), ordine di visualizzazione
randomizzato, marcatore `[[PERSONA:]]` nascosto nelle candidate (rivelerebbe il braccio
"attuale"). L'utente sceglie con "Preferisco questa": la preferita entra nella cronologia,
il composer resta bloccato finché non si sceglie. Solo ruolo medico; avvocato invariato.

**Architettura — niente fork dei repo gemelli**: il codice è identico su entrambi, la
modalità si attiva a runtime via feature flag (`src/lib/arena/flag.ts`): hostname
`didi-cloud-2.lovable.app` → ON di default; override `?arena=1`/`?arena=0` (persistito in
localStorage). Nuovi moduli: `lib/arena/{flag,arms,log}.ts`, `config/arenaPrompts.ts`
(testi del prof + appendice di binding all'ambiente: doc/libreria/citazioni `[NomeFile.ext]`
per non rompere le citazioni cliccabili). `Message.arena` nei tipi; `useChat` con
`chooseArenaResponse`; `MarkdownBody` estratto da `ChatMessage` e riusato dalla vista
sdoppiata (`ArenaChoiceMessage` in App.tsx).

**Logging preferenze su Google Sheet** (scelta deliberata: NON toccare Supabase per dati
sperimentali): POST fire-and-forget `no-cors`/`text/plain` a una Web App Apps Script
(`scripts/arena-logger.gs`, con istruzioni di deploy nei commenti). URL via
`VITE_ARENA_LOG_URL` o `localStorage didi_arena_log_url` (attivabile senza rideploy).
Colonne: timestamp, host, utente, paziente, bracci, vincitore/perdente, domanda, testi.

### Chat a tutta larghezza + dashboard nel foglio arena (`1b82ac7` / `eefd470`)
Su richiesta di Gaia: rimosso `max-width: 880px` da `.didi-chatphase` (CSS in
`index.html`) — la chat occupa tutta la pagina e si restringe da sola quando si apre il
pannello documento (era già un fratello flex). Arena verificata funzionante in produzione
su didi-cloud-2 (screenshot: vista sdoppiata + badge + composer bloccato).
Nel logger Apps Script aggiunta `setupDashboard()`: tab "dashboard" con KPI, classifica,
scontri diretti (colori per-braccio, palette CVD-safe validata), voti/giorno e 3 grafici
auto-aggiornanti; righe di test escluse via REGEXMATCH sui tre bracci. Va eseguita UNA
volta dall'editor Apps Script (non serve nuovo deployment: doPost invariato).

### Fix risposte troncate: solo parts[0] letto dal client (`3f02372` / `de60a7b`)
Bug PRE-esistente scovato grazie all'arena (Gaia: "la prima risposta sembra incompleta",
elenco interrotto con bullet vuoto): `useChat` leggeva solo
`candidates[0].content.parts[0].text`, ma Gemini a volte spezza la risposta in più part
(specie col reasoning attivo) → la coda veniva scartata. Ora si concatenano tutti i part
non-`thought` e si logga in console `finishReason != STOP` per diagnosticare eventuali
troncamenti lato modello (MAX_TOKENS/SAFETY).

### Branding "DiDi Arena" (`0f372f1` / `ac9a3b8`)
Chicca grafica richiesta da Gaia: quando il flag arena è attivo, il chip nell'header e il
titolo della pagina di login diventano "DiDi ARENA" invece di "DiDi CLOUD" (chiamata
diretta a `isArenaMode()` nel render, niente prop drilling).

### CI didi-lovable-1 riabilitata (`9d590fa`)
Il workflow era **disabilitato manualmente** (presumibilmente durante il periodo di CI
rossa pre-fix lockfile): per questo nessun run dal 06/07. Riabilitato dopo conferma CI
**verde** su didi-lovable-2 con codice identico; commit vuoto per triggerare il run.

### Aperto
- Chiude di fatto il punto "Prompt del Prof. Rizzo da inserire su DiDi Lovable 2" del
  07/07 (issue Gaia-Cecchi/didi-lovable-2#1 commentata; item board "Modalità arena" In progress).
- ~~Apps Script~~ FATTO in giornata: Gaia ha deployato lo script, URL cablato in
  `ARENA_LOG_URL` (`ba91322` / `005c444`), test di scrittura sul foglio verificato
  (riga `TEST_RIGA_DI_PROVA`, eliminabile). CI verde su entrambi.
- Publish su Lovable di didi-cloud-2 dal nuovo main.
- A fine raccolta feedback: analisi voti sul foglio e promozione del prompt vincitore.

---

## 07/07/2026 — Fix citazioni, composer chat, CI lockfile; setup project board e agent_base

### Fix citazioni: documenti di sessioni precedenti non risolti (`521e1dc` / `3e7c26f`)
Il RAG indicizza TUTTI i documenti del paziente → la chat citava file assenti dallo stato
locale della sessione e il click mostrava "Riferimento non trovato" **senza traccia in
console** (nessuna chiamata Drive veniva mai fatta). Fix: fallback in `openCitation` su
`patient_documents` (nuovo `findPatientDocumentByName` in `useDocuments.ts`, con escape
dei wildcard ilike) + reidratazione byte da Drive on-demand + `console.warn` sui casi
irrisolti.

### Fix citazioni: target sporco `📎 ` (`db39bf5` / `c752af1`)
Dai log utente: il target era `📎 Anamnesi_...pdf` — l'emoji finiva nel target quando il
modello imitava citazioni già linkate. Strip di `📎 `/`DOCUMENTO:` ecc. sia al click
(copre i messaggi vecchi già salvati) sia alla generazione dei nuovi link
(`citations.ts`).

### Fix layout: composer fuori dallo scroll (`f7f6f16` / `182359e`)
Il fix §51 (sticky+z-index) non bastava: bolle sbucavano sotto l'input (gap del
padding-bottom dello scroll container). Bug **riprodotto** in pagina isolata con Chromium
headless; primo tentativo (margin negativo) smentito dal test e scartato. Fix strutturale:
in fase chat `.didi-content--chat` non scrolla, scrolla `.didi-chat-scroll` (messaggi) e
`.didi-chat-composer` è un fratello statico. CSS in `index.html`.

### Fix CI: lockfile fuori sync (`bad9ea1` / `69dcbe0`)
`npm ci` falliva su entrambi i repo ("Missing @emnapi/* from lock file") → email di run
failed a ogni push. Lockfile rigenerato da zero su Linux x64/npm 11 e verificato con
`npm ci` in container `node:24`. CI di didi-lovable-2 confermata **verde**; la 1 ha lo
stesso identico lockfile.

### Project board "Heart" popolato e ripulito
https://github.com/users/Gaia-Cecchi/projects/2 — prima popolato con lo storico (fix di
oggi, 6 macro-temi, TODO stakeholder, infrastruttura), poi **consolidato a 12 item**:
i 2 fix citazioni accorpati in uno, gli 8 TODO stakeholder accorpati in un item unico con
checklist e commit per punto, aggiunto l'item del fix CI lockfile, riparato un titolo con
artefatto di quoting. Unico item aperto: issue #1 (prompt Rizzo su app 2).
**Regola da qui in avanti: il board si aggiorna a OGNI task** (vedi WORKFLOW.md §Tracking).

### Riorganizzazione repo (fatta da Gaia, fuori sessione)
Rinominati tutti i repo DiDi (org lab + GitHub personale); duplicato il progetto:
DiDi Lovable 1 → creata DiDi Lovable 2; vecchio progetto Lovable riallineato alla 2.
Due app pubblicate.

### Creata questa cartella `agent_base/` cross-repo + `CLAUDE.md`
Documentazione riscritta a livello parent (overview, architettura, workflow dual-repo,
lessons, wiki tematica in 6 file). Gli `agent_base/` interni ai repo restano come archivio
storico (HISTORY.md).

### Aperto
- Prompt del Prof. Rizzo da inserire su DiDi Lovable 2 (quando li fornisce).
- Verifica visiva del fix composer sull'app deployata (chat dietro login: non guidabile
  headless) — al prossimo uso reale, scrollare la chat a metà e confermare.
