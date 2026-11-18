# DiDi Lovable 1 — istruzioni per coding agent

DiDi (Diagnostic Dialogue) è una SPA React/TypeScript per **medici**: un partner di ragionamento
clinico basato su AI (Gemini via gateway Lovable), con gestione pazienti, documenti
(Google Drive + estrazione PDF/OCR + RAG) e chat con citazioni cliccabili.

> Questo file è il documento operativo. Le istruzioni precedenti (workflow a due repo gemelli) sono
> archiviate in [`CLAUDE.legacy.md`](CLAUDE.legacy.md) e `docs/legacy/`: **storia, non regole**.
> Se un documento e il codice divergono, fa fede il codice.

## 1. Identità del progetto

- **`didi-lovable-1` è l'unico repository attivo.** `didi-lovable-2` (arena a 2 bracci) è un progetto
  storico indipendente: **fuori scope, mai modificarlo, mai replicare modifiche lì**. Condivide però lo
  stesso backend Supabase (vedi §6).
- Remote Git: **`lab`** = `unisi-lab305/didi-lovable-1` (oggi `nexus-didi-lovable-1`, repo privato, è quello
  sincronizzato con Lovable). **`origin`** = `Gaia-Cecchi/didi-lovable-1`: fermo a luglio, contiene il branch
  `archive/local-secrets` (storico con segreti): **non usarlo, non pubblicarlo**.
- Baseline di produzione: tag annotato **`didi-v1-pre-refactor-2026-10`** + GitHub Release (su `lab`) =
  commit `59a7b5b`. Verificato il 13/10/2026: è anche il `latest_commit_sha` del progetto Lovable `didi-lovable-1`
  (id `8652a95d-f907-4769-baa5-f69f36ef91fb`). Ogni rollback del frontend riparte da lì.

## 2. Branch e flusso

| Branch | Ruolo |
|---|---|
| `main` | Produzione (sincronizzata con Lovable). **Mai toccarla senza autorizzazione esplicita.** Non è protetta tecnicamente (piano Free): è una regola. |
| `dev` | Integrazione del refactoring. Nata da `59a7b5b`. **Per ora si lavora solo in locale** (decisione del 13/10/2026): niente push su GitHub finché il refactoring non è in uno stato molto avanzato; lo si pubblicherà solo su indicazione della responsabile. |
| `fix/*`, `refactor/*`, `chore/*` | Un task = un branch da `dev`. Senza GitHub, la «PR» è un **merge locale `--no-ff` in `dev`** dopo `scripts/verify.sh` verde e, quando richiesta, la review Codex. |

- **Niente push e niente PR su GitHub** per ora (tutto in locale: i merge in `dev` sono locali). Backup: i commit esistono solo su questo disco; ogni tanto
  `git bundle create ~/backup/didi-dev.bundle --all` (chiedi alla responsabile se vuole automatizzarlo).
- Mai PR verso `main`, mai push su `main`, mai force-push/rebase/amend di commit già pubblicati.
  Il passaggio `dev → main` (PR) e il nuovo publish da Lovable si fanno **solo alla fine**, quando la responsabile lo decide.
- La skill globale `/pr` apre PR su GitHub: **non usarla finché si lavora in locale**; quando si tornerà su GitHub la base è sempre `dev`.
  La skill `/didi-issue` riguarda un altro repository (`unisi-lab305/didi`): non si applica qui.
- **Niente GitHub Actions** (minuti esauriti): tutta la verifica è **locale**. Prima di ogni commit/PR esegui
  `scripts/verify.sh` (tipi → test con coverage sopra soglia → build → guardia segreti, tutto offline). Non dichiarare finito
  un task senza averlo eseguito e senza riportarne l'esito (coverage inclusa). La coverage non si abbassa; se la PR la fa crescere, alza le soglie in `vite.config.ts`.
- Se tocchi `package.json`, rigenera il lockfile e prova `npm ci` (vedi `docs/legacy/agent_base_legacy/LESSONS.md`).
- Commit in Conventional Commits, in italiano come la storia del repo.

## 3. Architettura effettiva (verificata sul codice, ottobre 2026)

**Stack**: React 19.2 · TypeScript 5.8 (`strict:false`) · Vite 6 · Tailwind 4 · `@supabase/supabase-js` 2.110 ·
pdfjs-dist 6 + react-pdf 11 + pdf-lib · jszip + file-saver · react-markdown + remark-gfm · Vitest 5 + Testing Library + jsdom.
Hosting frontend: Lovable (sync GitHub). Nessun router: `App.tsx` gestisce le fasi (`upload → validation → reasoning`).

**Backend** (Supabase **esterno**, progetto `iydnkedpgsmsjlylvgjv`): Auth, Postgres con RLS, 13 Edge Function Deno
in `supabase/functions/` (+ `_shared/`), 14 migrazioni in `supabase/migrations/`. Il progetto Lovable Cloud
(`xmouzkcekfehvhwgiotz`) ospita **solo** il bridge `llm-gateway`, che custodisce la chiave del gateway AI.
Le Edge Function si deployano **a mano** (`supabase functions deploy`), non da Lovable né da CI.
`src/integrations/supabase/external.ts` ha URL e chiave pubblica **hardcoded** (non vengono da `.env`) e
`Database = any`; `client.ts`/`types.ts` sono artefatti di Lovable Cloud, non rispecchiano lo schema reale:
**non rigenerare mai i tipi puntando a Cloud**.

**Documenti**: gli originali stanno su **Google Drive** (account amministratore, cartelle
`/DiDi_Next/{userId}/{patientId}/`, OAuth refresh token lato Edge Function), mai su Supabase Storage.
`patient_documents` tiene i metadati e il mapping Drive, `document_texts` il testo estratto, `document_chunks`
i chunk con embedding (pgvector 1024) per il RAG. Le sessioni (`sessions`) sono snapshot JSONB
(`messages`, `documents_data`, `files`, `feedback`); i byte base64 dei file già su Drive non vengono persistiti.

**Flusso**: login → paziente/sessione → upload (Drive) → estrazione testo/OCR e analisi AI → validazione umana
(`isValidated`) → indicizzazione RAG alla validazione → chat (prompt di sistema + dati validati + chunk RAG +
citazioni cliccabili) → autosave della sessione.

**Mappa rapida** (architettura completa: [`docs/ARCHITETTURA.md`](docs/ARCHITETTURA.md))

- `src/App.tsx` (~930 righe): composizione, router di fase, conflitti, anteprima citazioni; la logica sta in `useDocumentWorkflow` (upload/analisi/validazione) e `useSessionWorkflow` (paziente, ripristino, import/export, autosave).
- `src/hooks/`: `useAuth`, `useChat`, `useDocuments`, `usePatientsAndSessions`, `useProfile`, `useSettings`, `useUI`, `useWiki`.
- `src/components/`: `auth`, `chat`, `citations`, `documents`, `library`, `patients`, `settings`, `shell`, `shared`, `wiki`, `admin`.
- `src/lib/pdf/`: `index.ts` (**`analyzeDocuments`, unica entry point attiva**), `pdfPreprocess.ts` (pdf.js, euristiche
  antibiogramma/checkbox/testo cifrato), `aiCall.ts` (wrapper di `ai-proxy`). Il vecchio flusso a chunk (`largePdfAnalysis`, `pdfExtraction`,
  `pdfExtract`, `pdfChunk`, function `process-pdf-chunk`) è stato **rimosso dal repository** il 14/10/2026 (la function resta deployata finché non la si cancella a mano).
- `src/lib/chat/citations.ts`: pipeline citazioni (**area fragile**, leggi `docs/legacy/agent_base_legacy/wiki/citations.md`).
- `src/lib/ai/prompts.ts`, `src/config/agenticPrompt.ts`: prompt di sistema (il medico usa il prompt "agentic").
- Il CSS è in due posti: variabili/stili legacy nel tag `<style>` di `index.html` e il nuovo design system
  (Tailwind 4, token sotto `.dds`) in `src/styles.css`. Se non trovi una classe in `src/`, guarda anche `index.html`.
- Amministrazione: email admin hardcoded (`src/config/constants.ts` e due Edge Function). Accesso: tabella `access_requests` + `is_approved()` (Fase 7: parte 1 applicata, RLS e controllo nelle Edge Function scritti e da applicare); il codice invito lato client è stato rimosso (T7.6) e l'accesso è solo con Google (T7.10); le decisioni sulle richieste passano dalla scheda «Accessi» dell'area admin (T7.9, `admin-access`, da deployare); lì c'è anche l'interruttore «accesso aperto» (T7.12, guida e SQL in `docs/ACCESSO_APERTO.md`).

## 4. Regole di sviluppo

- **Modifiche piccole e verificabili.** Nessuna riscrittura senza giustificazione scritta. Preserva i comportamenti
  esistenti: un bug fix è dichiarato come tale e sta in una PR a sé, mai nascosto in un'estrazione "neutra".
- **Ogni modifica non banale ha un test di regressione.** Un bug noto si documenta con `it.fails` e si converte in test
  normale quando lo si corregge.
- Niente `SELECT *` (il Supabase finto dei test fa fallire il test), niente colonne jsonb pesanti nel polling,
  niente `as any` nel codice nuovo (eccezione: boundary DB in `external.ts`).
- Nessuna nuova dipendenza senza necessità dimostrata; nessun nuovo layer di retry sul client (il retry vive in `ai-proxy`: un secondo livello moltiplica i costi).
- Non alterare i prompt clinici né le euristiche PDF/antibiogramma/checkbox senza fixture che dimostrino il caso.
- **Vietato** senza autorizzazione specifica e scritta: modificare Supabase (SQL, migrazioni, Edge Function, secret,
  Auth), modificare Lovable (editor, publish), eseguire deploy, toccare `main`, modificare `didi-lovable-2`.
- **Vietato sempre**: migrare gli originali da Drive a Supabase Storage; committare dati clinici reali nel repository
  (nei test locali sono ammessi, vedi §7; le fixture committate restano sintetiche); leggere `.env*` o credenziali; eseguire `scripts/seed-wiki.ts` e `scripts/reembed-chunks.ts` (usano la service role).
- Nessun segreto o credenziale in documenti, commit, issue o PR.

### Decisioni: chiedi, non scegliere
Quando un task del piano contiene una **scelta di prodotto o di semantica** (es. T4.4: cosa significa «elimina paziente/documento»:
cancellare davvero Drive e indice RAG, oppure rendere veritiero il testo dell'interfaccia?), **fermati e chiedi alla responsabile
prima di implementare**. Non cambiare testi dell'interfaccia, comportamenti o policy per tua scelta. Le decisioni prese vanno
annotate nel task di `docs/REFACTORING_PLAN.md`.

### Review con Codex (obbligatoria)
- Per ogni modifica **media o grande** (indicativamente > ~100 righe di diff, o che tocca sessioni/persistenza, pipeline PDF/OCR,
  autenticazione/accesso, query Supabase, Edge Function) **e ogni volta che la responsabile lo chiede**, anche per modifiche piccole.
- Prerequisito: `scripts/localreview.sh` è **solo locale** (installato dal kit, ignorato da git); in un clone nuovo non esiste: reinstalla il kit (§7). Se manca, non saltare la review: fermati e dillo.
- Come: scrivi i criteri (cosa deve fare la modifica, cosa non deve rompere) in un file temporaneo e lancia
  `scripts/localreview.sh "<titolo>" <criteri.md> <esito.md>`. Il kit usa **`gpt-6.1-sol` con ragionamento `low`** e base `dev`
  (da `.ai-safety.json`). La review è in sola lettura; integra i rilievi validi o motiva per iscritto perché non li accogli.
- **Migrazioni SQL ed Edge Function**: prima che la responsabile le applichi a mano, vanno riviste **sia da te sia da Codex**
  (con la sezione «cosa può andare storto in produzione», incluso: nessun utente o dato viene cancellato o bloccato, backfill corretto,
  rollback). Mai applicarle tu.

## 5. Supabase Free: l'egress è un vincolo di progetto

Ogni modifica che tocca i flussi dati deve scrivere nella PR (sezione «Impatto egress»):
numero di richieste prima/dopo · byte per richiesta · frequenza · se scarica snapshot JSON completi ·
colonne selezionate · duplicazioni · possibilità di cache · effetto con molti pazienti/sessioni.
Non equiparare "meno query" a "meno egress". Niente polling, fetch completi o download ridondanti senza una
giustificazione **misurata**; se non esistono misure, la PR propone come misurarle. Le risposte delle Edge Function
(incluso il download dei file da Drive) contano come egress. Scelte volute da non scambiare per debito: originali
su Drive, byte base64 non persistiti, liste leggere, polling solo su home con tab visibile, `document_texts` separato.

## 6. Backend condiviso e impatto su DiDi 2

**DiDi 2 non si tocca mai**, ma ogni modifica (Edge Function, policy, migrazioni, contratti dati, accesso) che potrebbe cambiarne il funzionamento va
**registrata in [`docs/DIDI2_IMPACT.md`](docs/DIDI2_IMPACT.md)** nello stesso task, con cosa servirebbe per farlo funzionare di nuovo.
Il backend è condiviso con `didi-lovable-2` (se ancora online) e con il bridge. Una modifica a una Edge Function o a
una policy impatta anche lì e **non si annulla con un revert Git**. Il backlog di sicurezza backend è separato:
`docs/SECURITY_BACKLOG.md`. Non intervenire su quei punti senza autorizzazione; segnala subito qualunque vulnerabilità
nuova.

## 7. AI Safe Kit — obbligatorio per sviluppo e test

> **⚠️ CREDITI LOVABLE: regola tassativa.** I crediti Lovable AI sono pochi e **condivisi dal team**. **Non usarli mai**, per nessun
> motivo (test, prove, riproduzione di un bug, «una sola chiamata»), **a meno che la responsabile lo scriva esplicitamente
> in quel messaggio**. Ogni passaggio da `ai-proxy` (salvo la ricerca web), `embed`, `contextualize`, `index-document`,
> `process-pdf-chunk`, `llm-gateway` consuma crediti Lovable **anche con l'app in locale**: `npm run dev`/`preview` parlano con il
> backend di produzione, quindi ogni chat, analisi, OCR o indicizzazione dall'interfaccia li consuma. Gli agenti **non avviano il
> dev server né pilotano il browser sull'app**. Se servono prove "private" con AI, la responsabile scriverà di usare **la sua chiave
> Gemini**: allora si usa solo quella, per quell'azione, **fuori da Lovable e da `ai-proxy`** (serve un harness locale da concordare).
> Stessa severità per Supabase di produzione, Drive e Lovable (editor/publish): nessuna operazione degli agenti.

I test sono **offline per costruzione e fail-closed**: `src/test/setup.safety.ts` (kit) blocca fetch/TCP/DNS/UDP,
rimuove le credenziali elencate in `.ai-safety.json`, e **registra ogni tentativo di rete non simulato**: il test
fallisce anche se il codice sotto test cattura l'errore. Il Supabase è sempre il finto (`src/test/fakeSupabase.ts`);
le Edge Function si simulano con `mockFetch`. `src/test/safety.test.ts` verifica che il blocco sia attivo: se fallisce,
**i test non sono protetti: fermati**. L'assenza di una chiave API non è una protezione.

- Vietate chiamate automatiche, non autorizzate, verso: Supabase di produzione, Lovable AI Gateway, Gemini,
  Google Drive di produzione, unpkg (worker pdf.js) e qualunque servizio a pagamento o che modifichi dati reali.
- Esegui la suite così: `scripts/run-offline.sh npm test` oppure, per la verifica completa, `scripts/verify.sh` (namespace di rete vuoto: garanzia di sistema).
- Le regole complete stanno in `AI-SAFETY.md` e `CLAUDE.local.md` (**solo locali, ignorati da git**). In un clone nuovo
  non esistono: reinstalla con la skill `/nuovo-progetto-sicuro` (modalità `--local`, profilo DiDi) prima di lavorare.
  Se mancano, applica comunque le regole di questa sezione.
- Un test che richieda un servizio reale non esiste in questo progetto: se serve, è un'attività separata, con
  autorizzazione esplicita per volta, mai parte di `npm test`.
- **Dati**: nei test locali sono ammessi dati clinici reali (accordo con il centro chirurgico toscano partner), ma **mai committati**
  né inviati a servizi esterni se non su istruzione esplicita; le fixture nel repo restano sintetiche.
- Il profilo del kit per questo progetto è `didi` (installato con `--local`). Modifiche al kit: solo su autorizzazione.

## 8. Ponytail — come lavorare

Le skill sono globali (`~/.claude/skills`): **`/ponytail`**, **`/ponytail-review`**, **`/ponytail-audit`**, **`/ponytail-debt`**.

- **Implementazione** (`/ponytail`, livello `full`): prima leggi e traccia il flusso reale; poi sali la "scala":
  serve davvero? c'è già nel codice? stdlib? piattaforma nativa? dipendenza già installata? una riga? solo allora il minimo codice.
  Per un bug: cerca **la causa** e tutti i chiamanti della funzione, correggi **una volta** dove passano tutti.
- **Review** (`/ponytail-review`) su ogni diff prima della PR, in aggiunta alla review di correttezza (Copilot/Codex).
- **Audit** (`/ponytail-audit`) a fine fase, per il backlog di cancellazione.
- **Debito intenzionale**: una scorciatoia con limite noto si marca `// ponytail: <limite e via d'uscita>`;
  `/ponytail-debt` le raccoglie a fine fase.
- **Limiti**: la semplicità non vince mai su sicurezza, integrità dei dati, OCR/estrazione completa, validazione umana,
  accessibilità. «Meno codice» non significa «meno controlli» ai confini di fiducia.
- Ogni logica non banale lascia **un** controllo eseguibile (di norma un test Vitest piccolo).

## 9. Comandi

```bash
npm run dev                         # NON dagli agenti: Vite su :3000 con backend di PRODUZIONE (consuma crediti Lovable)
npx tsc --noEmit                    # typecheck
npm run lint:strict                 # strictNullChecks sulle cartelle di tsconfig.strict.json (anche in verify.sh)
scripts/run-offline.sh npm test     # test (offline di sistema)
scripts/test-local-stack.sh         # opt-in: stack Supabase LOCALE usa-e-getta (Docker), prove con JWT veri su RLS e Edge Function; non tocca la produzione
scripts/verify.sh                   # verifica completa locale: tipi + test/coverage + build + guardia segreti
scripts/localreview.sh <titolo> <criteri.md> <esito.md>   # review Codex (gpt-6.1-sol, low), base dev
npm run test:coverage               # come in CI; soglie in vite.config.ts (mai abbassarle)
npm run build                       # build di produzione
bash scripts/secrets-guard.sh       # nessun segreto/file sensibile tracciato
```

⚠️ `npm run dev` e l'app in browser usano dati veri: non provarla con pazienti reali durante il refactoring.

## 10. Dove sta cosa

- `docs/REFACTORING_PLAN.md` — piano operativo a fasi, task assegnabili a un agente.
- `docs/SECURITY_BACKLOG.md` — backlog sicurezza backend (non si interviene senza autorizzazione).
- `docs/DIDI2_IMPACT.md` — registro di cosa le nostre modifiche cambiano per DiDi 2 e cosa servirebbe per rimetterlo in funzione.
- `docs/ai-safe-kit-didi-profile-proposal.md` — modifica proposta al kit (in attesa di autorizzazione).
- `docs/legacy/agent_base_legacy/` — base di conoscenza storica (lezioni, wiki per sottosistema): utile per capire il
  "perché", **non normativa**. In particolare `LESSONS.md` e `wiki/citations.md` vanno letti prima di toccare citazioni,
  layout chat, lockfile o il parser multipart di `drive-upload`.
- Cronologia estesa: `agent_base/HISTORY.md` (locale, ignorata da git).
- **Promemoria aperti da ricordare alla responsabile** (vedi anche il piano): al **passaggio in produzione** (non prima, decisione del 15/10/2026) ricordarle di disattivare il provider Email di Supabase Auth
  (oggi ancora attivo di proposito) — dettagli in `docs/REFACTORING_PLAN.md`, riquadro «PROMEMORIA PER L'AGENTE» della Fase 7.
- **Checklist del passaggio in produzione** (migrazioni e deploy da fare a mano, es. S6 wiki in sola lettura): [`docs/CHECKLIST_PASSAGGIO_PROD.md`](docs/CHECKLIST_PASSAGGIO_PROD.md). Ricordarla alla responsabile quando si parla di publish/passaggio in prod, e aggiornarla a ogni task che richiede un'azione manuale.
- Tracciamento: il progetto GitHub "Heart" (https://github.com/users/Gaia-Cecchi/projects/2) era la regola precedente;
  finché non è confermato, segna l'avanzamento nelle checkbox di `docs/REFACTORING_PLAN.md` e riporta lo stato nella PR.
