# NeReDi MSK — istruzioni per coding agent

NeReDi MSK (Clinical MSK Reasoning Assistant) è un assistente al ragionamento clinico muscoloscheletrico per **fisioterapisti**:
un partner dialogico (non prescrive test né trattamenti) che stimola la riflessione critica nella diagnosi funzionale/differenziale e
mitiga i bias cognitivi. Gestisce pazienti, documenti e chat con citazioni cliccabili.

È una **copia indipendente di DiDi** (baseline: `nexus-didi-lovable-1`, commit `59a7b5b`). Le istruzioni operative di DiDi sono archiviate in
[`docs/legacy/CLAUDE.didi.md`](docs/legacy/CLAUDE.didi.md): ne restano valide le regole di fondo riassunte qui sotto; il resto, in particolare tutto ciò che riguarda
`didi-lovable-2`, Lovable, il backend Supabase di DiDi e il flusso a due repository, **non si applica**. Se un documento e il codice divergono, fa fede il codice.

## 1. Decisioni di progetto (18/11/2026)

- **Repository:** remote `origin` = https://github.com/IacopoPeruzzi/neredi (privato; non renderlo pubblico: `docs/` contiene documenti interni di DiDi). **Push (aggiornato il 07/12/2026):** un agente
  fa `git push origin main` **solo quando la responsabile lo chiede esplicitamente nella conversazione**, dopo la verifica e il merge locale, e solo verso questo `origin`;
  mai di sua iniziativa, mai PR né altri repository. Credenziali: quelle di `gh` già configurate sul computer (account `IacopoPeruzzi`); l'agente non crea, legge né cambia
  credenziali o token, e se l'accesso fallisce si ferma e lo dice. Nessuna GitHub Action: la verifica resta locale. Branch: **`main` è il branch di lavoro e di pubblicazione** (decisione del 18/11/2026; `dev` non si usa più).
  `feat/*`, `fix/*`, `chore/*` partono da `main`. Un task = un branch; il merge in `main` è locale con `--no-ff` dopo la verifica. Commit in Conventional Commits, in italiano.
  Il commit di baseline da DiDi è il primo della storia (`857af35`).
  Mai force-push, rebase o amend di commit già pubblicati.
- **Flusso dell'interfaccia (18/11/2026):** Paziente (si seleziona o si crea, con i dati anagrafici) → Documenti → Validazione → Chat dedicata al paziente. I **documenti sono facoltativi**:
  da «Documenti» il pulsante «Prosegui senza documenti» apre la chat sul caso (`startChat` in `src/hooks/useSessionWorkflow.ts`), e i referti si possono aggiungere in qualsiasi momento dalla chat. **La validazione resta**
  come fase separata per i documenti caricati (evita che estrazioni errate entrino nel ragionamento senza essere viste). Le etichette «Fase 2/3/4» (Documenti/Validazione/Chat) contano la scelta del paziente come Fase 1.
  Il primo messaggio della chat segue la Fase 0 del prompt NeReDi (presentazione e invito a presentare il caso) e cambia se ci sono documenti validati o no.
- **Cartella clinica del paziente (18/11/2026):** modello «Cartella clinica dello sportivo» (Master Ma.S.F., Università di Siena), **sul paziente** e richiamata in ogni sessione. Cinque sezioni: anagrafica,
  anamnesi recente, anamnesi remota, esame fisico (con le tabelle dei movimenti), diagnosi/prognosi/piano. Una sola definizione dichiarativa in `src/lib/clinicalRecord/schema.ts` guida form, riepilogo per l'AI e conteggi
  (aggiungere un campo lì lo fa comparire ovunque). Salvataggio: colonna `patients.clinical_record` (jsonb, migrazione `20261118000070`), letta solo per il paziente aperto (`src/hooks/usePatientRecord.ts`, salvataggio automatico).
  Schermata: `src/components/patients/ClinicalRecordPage.tsx`, voce «Cartella clinica» nella sidebar e nella scheda paziente; l'anagrafica si inserisce anche alla creazione (`NewPatientForm`).
  **All'AI arriva solo `clinicalRecordForModel`**: niente indirizzo, telefono, medico referente (campi `ai: false`), la data di nascita diventa l'età, nome e cognome non sono nella cartella. Il blocco `[SCHEDA CLINICA DEL PAZIENTE]`
  entra in `useChat.ts` anche senza documenti; nel prompt si cita come «(scheda clinica)» in testo semplice, senza parentesi quadre (non è un file citabile: non toccare la pipeline delle citazioni).
- **Nome nell'interfaccia:** «NeReDi» (login «NeReDi MSK», header, chat, schermate admin, `index.html`, nome dello ZIP di sessione `NeReDi_Session_…`). **«Medico» → «fisioterapista» fatto (18/11/2026):** ruolo interno `fisioterapista` (`profiles.role`, `wiki_articles.role`,
  `useAuth`, `useWiki`, `seed-wiki.ts`), intestazioni `[DOCUMENTI NON LETTI, ESCLUSI DAL FISIOTERAPISTA]` e `[DATI VALIDATI DAL FISIOTERAPISTA …]`, commenti e test. Le **migrazioni già esistenti sono state modificate sul posto**
  (default e vincolo del ruolo): è lecito solo perché il database di NeReDi è ancora vuoto e nessuna è stata applicata; dopo la prima applicazione le modifiche allo schema vanno in nuove migrazioni.
  Restano volutamente «medico» il tipo di documento (`docType.tipo`, «documento medico» nell'estrazione PDF) e le voci cliniche della cartella («Medico referente», «richiesta medica»).
- **Anteprima dell'interfaccia:** `preview/` contiene un Supabase finto in memoria (`mockSupabase.ts`) e la config `preview/vite.preview.config.ts` (`vite build -c preview/vite.preview.config.ts`
  → `dist-preview/`, ignorata da Git). Serve solo a vedere le schermate con dati finti; non fa parte dell'app né dei test, non chiama servizi esterni.
- **Prompt di sistema:** stessa struttura di DiDi (persona + prompt principale + appendice di binding). Il contenuto è il prompt NeReDi in
  `src/config/nerediPrompt.ts` (`NEREDI_PROMPT`); l'appendice è in `src/lib/ai/prompts.ts`. Non modificare il testo senza una decisione esplicita e senza aggiornare `prompts.test.ts`.
- **Citazioni:** identiche a DiDi. Documenti caricati `[NomeFile.ext]`, passaggi della libreria `[TITOLO ARTICOLO]`, nessun numero di pagina; la pipeline è in
  `src/lib/chat/citations.ts` (**area fragile**: leggi `docs/legacy/agent_base_legacy/wiki/citations.md` prima di toccarla).
- **Knowledge Base (07/12/2026):** la cartella `wiki/` del repository, copia del vault `wiki_neredi/wiki` (solo pagine col tag `fisioterapia`; si aggiorna con `scripts/sync-wiki.sh`; gli articoli ereditati da DiDi su bias cognitivi e ragionamento diagnostico stanno in `wiki-metodologia/`, seconda sorgente dell'indice, non toccata dal sync);
  regole in [`docs/KB_OBSIDIAN.md`](docs/KB_OBSIDIAN.md). Libreria e RAG funzionano come in DiDi (`wiki_articles` per libreria/grafo/citazioni, `wiki_chunks` per il RAG), ma le due copie
  vengono da **un solo lettore** (`scripts/wiki-index/source.ts`, regole in `src/lib/wiki/kb.ts`, usate anche dal grafo in `useWiki.ts`). **L'importazione nel database è rimandata.**
- **Modello AI locale (decisione del 07/12/2026):** niente Gemini né Lovable; tutta l'AI passa da un modello locale su un PC, con l'API compatibile OpenAI.
  `ai-proxy` (chat ed estrazione dei documenti, logica in `ai-proxy/core.ts`), `contextualize` ed `embed` usano `_shared/local-llm.ts` e `_shared/local-embed.ts`;
  il contratto con il frontend è invariato (i nomi Gemini in `src/config/constants.ts` sono solo etichette del compito, `_shared/models.ts`). Tolti `llm-gateway`,
  `_shared/bridge-client.ts`, `_shared/gemini-native.ts`. Ricerca web non disponibile (501). Secret e punti da verificare al collegamento: [`docs/MODELLO_LOCALE.md`](docs/MODELLO_LOCALE.md).
- **Hosting su Lovable Cloud e AI su Lovable AI/Gemini (decisione del 15/12/2026, branch `feat/lovable-cloud-gemini`, non ancora in `main`):** la responsabile ha deciso di ospitare NeReDi su Lovable Cloud
  (workspace «Interaction Design LAB») e di tornare a Lovable AI/Gemini, **superando** la scelta del modello locale del 07/12. Le Edge Function non hanno più bisogno di un ponte: con `LOCAL_LLM_URL` assente e
  `LOVABLE_API_KEY` presente (automatica su Lovable Cloud) `_shared/local-llm.ts` e `_shared/local-embed.ts` parlano direttamente con il gateway `https://ai.gateway.lovable.dev/v1` (chat: `google/gemini-2.5-flash-lite`,
  chat clinica `google/gemini-3.1-flash-lite`; embedding `google/gemini-embedding-001` a 1024 valori). Con `LOCAL_LLM_URL` si torna al modello locale senza toccare il codice. Ricerca web ancora non disponibile (501).
  Dettagli, secret e passi di collegamento: [`docs/LOVABLE_CLOUD.md`](docs/LOVABLE_CLOUD.md). Le regole sui dati clinici (all'AI arriva solo `clinicalRecordForModel`) restano valide.
- **Database:** esiste un progetto Supabase di NeReDi (`pmgdvnnfnibvirhetqsn`, creato il 18/11/2026), **ancora vuoto**: `src/config/instance.ts`, `supabase/config.toml` e `storageKey` in `external.ts`
  puntano a lui (URL e chiave pubblica non sono segreti). Migrazioni, Edge Function, secret e deploy si applicano **a mano dalla responsabile**: gli agenti non toccano il progetto
  (nessuna connessione al database, nessuna chiave `service_role`, nessuna password in file o chat). Lovable non si usa: le chiamate AI andranno riviste (vedi sotto, «Da decidere»).

## 2. Regole che restano valide (ereditate da DiDi)

- **Vietato:** avviare `npm run dev` o pilotare il browser sull'app, chiamare servizi esterni (Supabase, Lovable, Gemini, Google Drive), leggere `.env*` o credenziali,
  eseguire `scripts/seed-wiki.ts` e `scripts/reembed-chunks.ts` (usano la service role), committare dati clinici reali (le fixture restano sintetiche), inserire segreti in file o commit.
- **Test offline e fail-closed** (`src/test/setup.safety.ts`, Supabase finto in `src/test/fakeSupabase.ts`): `scripts/run-offline.sh npm test`. Se `src/test/safety.test.ts` fallisce, i test non sono protetti: fermati.
- **Modifiche piccole e verificabili,** con un test di regressione per ogni modifica non banale. Niente nuove dipendenze senza necessità dimostrata, niente `SELECT *`, niente `as any` nel codice nuovo.
- **Prima di dichiarare finito un task:** `npx tsc --noEmit`, `npm run lint:strict`, test offline, `bash scripts/secrets-guard.sh` (insieme: `scripts/verify.sh`). Riporta l'esito.
- **Decisioni di prodotto o di semantica: chiedi, non scegliere.** Testi dell'interfaccia, comportamenti e policy non si cambiano di tua iniziativa.
- Non alterare i prompt clinici né le euristiche PDF/antibiogramma/checkbox senza fixture che dimostrino il caso.

## Da decidere prima di collegare il backend

1. Intelligenza artificiale: **decisa e collegata nel codice** (07/12/2026) — modello locale su un PC (vedi §1). Restano: come le Edge Function raggiungono il PC
   (nel cloud di Supabase `localhost` non basta: indirizzo pubblico protetto con chiave, oppure Supabase sul PC), quali modelli usare (chat, visione, embedding a 1024),
   la finestra di contesto e la durata massima delle richieste; e cosa fare del pulsante della ricerca web. Dettagli in `docs/MODELLO_LOCALE.md`.
2. Originali dei documenti: Google Drive dell'amministratore (come DiDi) oppure Supabase Storage (attenzione all'egress del piano Free).
3. Amministratore: decisa il 18/11/2026 (`iacopo.peruzzi90@gmail.com`), già sostituita in `src/config/constants.ts`, nelle Edge Function `admin-access`, `admin-stats`, `admin-conversations` e in `scripts/local-stack/run.mjs`. Le Edge Function vanno ancora deployate a mano. Il login è solo Google (serve un OAuth client in Supabase Auth).

## 3. Stato noto

- **Test:** in questo ambiente 25 test falliscono in `src/App.isolamento.test.tsx` (19) e `src/hooks/useDocuments.test.ts` (6) **anche sulla baseline non modificata**
  (scaricamento da Drive/cache): non dipendono dall'adattamento a NeReDi. Gli altri 1182 passano; tipi e `lint:strict` passano.
- **Riferimenti residui a DiDi** (da adattare quando servono, non ora): il nome «DiDi» resta solo in qualche commento nel codice (nell'interfaccia è già «NeReDi»); `package.json` (nome pacchetto);
  prompt duplicati in `contextualize` e in `src/lib/pdf/` (estrazione documenti, lessico medico generale); `scripts/wiki-index/prova-chat.ts` e `valuta-chat.ts`
  (casi di medicina generale e generazione con Gemini, con `_shared/gemini-request.ts`) e `src/test/safety.test.ts` (URL di DiDi usati come bersagli del blocco di rete); `AI-ACT-CONTEXT.md` e `AI-ACT-REPORT.md` (analisi dell'AI Act fatta per DiDi, da riscrivere); in `docs/` i dettagli (ID progetto, date, misure) dei documenti ereditati.
- Documenti di DiDi non più necessari (piani del refactoring, impatto su DiDi 2, `prompts.md`, `CLAUDE.legacy.md`) rimossi il 18/11/2026: restano nella storia Git (commit `857af35`). I documenti ereditati rimasti in `docs/` hanno un avviso in testa.

## 4. Comandi

```bash
npx tsc --noEmit                    # typecheck
npm run lint:strict                 # strictNullChecks sulle cartelle di tsconfig.strict.json
scripts/run-offline.sh npm test     # test (offline di sistema)
scripts/verify.sh                   # verifica completa locale
bash scripts/secrets-guard.sh       # nessun segreto/file sensibile tracciato
```

⚠️ `node_modules` non va dentro `Documents` se la cartella è sincronizzata con iCloud: i file «solo cloud» si leggono male da altri ambienti. Lavora su una copia fuori dalla cartella sincronizzata.
