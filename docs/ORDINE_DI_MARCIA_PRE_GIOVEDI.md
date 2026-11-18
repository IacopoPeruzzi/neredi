# Ordine di marcia — passaggio in produzione ridotto, prima di giovedì 22/10/2026

**Chi lo fa**: la responsabile, a mano (gli agenti non toccano Supabase, Lovable né Drive). **Regola d'oro**: un passo alla volta; dopo ogni passo il suo «test da 30 secondi»; se il test non è verde, **si fa il rollback di QUEL passo** e non si va avanti.
**Congelamento**: da mercoledì sera non si cambia più nulla. Meglio fare tutto martedì e usare mercoledì per respirare e rifare le prove.
Guide di dettaglio (SQL completi, controlli): `deploy-fase-7-accesso.md`, `ACCESSO_APERTO.md`, `CHECKLIST_PASSAGGIO_PROD.md`. Prova a mano completa: `REGRESSIONE_T9_5.md`.

## Perimetro (deciso)
| Dentro | Fuori (dopo giovedì) |
|---|---|
| Migrazioni `20261015000020_document_chunks_sequence_grant` e `20261016000060_access_open_switch` | Parte 2 RLS (`20261015000040`) |
| Funzioni `index-document`, `ai-proxy`, `embed`, `contextualize`, `rag-search`, `admin-access`, `check-invite` (inerte) | Funzioni Drive (`drive-upload`, `drive-download`, `drive-delete`) |
| Publish del frontend (include «Ri-analizza» con le pagine, T5.14, elenco sessioni, accesso solo Google) | Migrazione wiki in sola lettura, disattivare provider Email, indice RAG della wiki (`wiki_chunks`) |

Perché è un perimetro sicuro: tutte le funzioni nuove sono **compatibili col frontend vecchio** (per gli utenti già approvati dal backfill non cambia nulla), quindi si possono mettere online e provare **prima** di pubblicare il frontend. Il frontend nuovo ripiega da solo se mancano `access_status()` o `admin-access` (nessuno resta fuori). La chat funziona anche senza l'indice della wiki (`rag-search` registra «wiki non disponibile» e prosegue).

Effetti noti per gli utenti (già concordati): login solo con Google (l'account con password `c.saulle@student.unisi.it` perde l'accesso ai 4 pazienti finché non entra con Google); i nuovi utenti restano «in attesa» finché non li approvi (o finché c'è l'«accesso aperto»); le citazioni aprono la pagina giusta solo dopo il rideploy di `index-document` **e** una nuova validazione/indicizzazione dei documenti.

## Passo 0 — Preparazione e rete di sicurezza (≈ 20 min, nessun rischio)
1. Sei su `dev` aggiornato: `git checkout dev && git log --oneline | head -3`; `supabase projects list` mostra `iydnkedpgsmsjlylvgjv`.
2. **Backup del codice delle funzioni oggi servite** (senza questo il rollback delle funzioni non è eseguibile): il comando completo, in subshell, è nel §1 di `deploy-fase-7-accesso.md`, con le sole funzioni del perimetro:
   `index-document ai-proxy embed contextualize rag-search check-invite`. Aspetta `BACKUP COMPLETO`. (`admin-access` è nuova: il rollback è cancellarla.)
3. **Fotografia dei dati di accesso** (SQL Editor → Run → Export CSV in `~/backup/`; **non** esportare l'intera `auth.users`):
   ```sql
   select * from public.access_requests order by requested_at;                       -- decisioni di accesso (CSV)
   select u.id, u.email, u.email_confirmed_at is not null as confermata, u.last_sign_in_at,
          (select string_agg(i.provider, ',') from auth.identities i where i.user_id = u.id) as provider
     from auth.users u order by u.created_at;                                          -- id, email, conferma, provider (CSV)
   select pg_get_functiondef('public.is_approved'::regproc);                          -- corpo attuale: salvalo in is_approved-prima.sql
   select has_sequence_privilege('authenticated', pg_get_serial_sequence('public.document_chunks','id'), 'USAGE');   -- prima della 20: annota true/false
   ```
4. Elenco degli utenti reali che devono continuare a entrare: per **ciascun UUID** devono valere TUTTE e tre le condizioni di `is_approved()`: `approved = true`, `rejected_at is null`, email confermata (**Controllo 2** in cima a `20261015000040_access_enforcement.sql`). Impostare solo `approved = true` non basta se c'è un rifiuto o l'email non è confermata. Per `c.saulle@student.unisi.it` (account con password): controlla se esiste un'identità Google collegata **allo stesso UUID** (colonna `provider`); se no, con Google entrerà come utente nuovo e non vedrà i 4 pazienti.
5. Prepara **due account Google di prova**: A = il tuo (approvato), B = mai approvato (per vedere il 403 e la schermata «in attesa»). Il token di B serve ai test dei passi 2–3 (§3b di `deploy-fase-7-accesso.md`; è una credenziale: solo nel terminale, mai in chat).
6. Segna l'ora e il commit di `dev` che userai: `git rev-parse --short dev`.
7. **Punti fissi del «torno a com'ero»** (18/10/2026): GitHub `lab/main` = tag `didi-v1-pre-refactor-2026-10` = `59a7b5b` (= commit di Lovable); `dev` locale fissato dal tag `dev-pre-cutover-2026-10-18` e dal bundle `~/backup/didi-dev-pre-cutover.bundle`; Supabase: codice delle funzioni in `~/backup/funzioni-prima-fase7`, elenco versioni in `~/backup/funzioni-versioni-prima.txt`, CSV di `access_requests`/`auth.users` e corpo attuale di `is_approved()` salvato con `select pg_get_functiondef('public.is_approved'::regproc);` (il rollback SQL della parte 60 ripristina il corpo della parte 1: confrontalo con questo prima di usarlo). Il piano Free di Supabase non ha ripristino a un istante: lo **schema** si riporta indietro con gli SQL di rollback (le migrazioni sono additive), ma i **dati** scritti nel frattempo (approvazioni, utenti entrati, sessioni, analisi, chunk RAG) NON si annullano da soli. Quindi: *rollback del codice e della configurazione = sì, in un lampo; ripristino dei dati = no*. Per questo le prove dei passi 2–3 si fanno **solo su un paziente e documenti sintetici creati apposta** (annota cosa crei, così lo cancelli), mai modificando documenti o sessioni esistenti.
8. Backup già fatto il 18/10/2026: `~/backup/funzioni-prima-fase7` (6 funzioni + `_shared`), `~/backup/funzioni-versioni-prima.txt` (versioni: ai-proxy 19, embed 10, contextualize 10, index-document 14, rag-search 12, check-invite 1; `admin-access` non esiste ancora). Il rollback di una funzione si fa **da quella cartella** (contiene anche `_shared`), non dal repository.

**Test 30 s**: `BACKUP COMPLETO` stampato; i due CSV esistono; l'app attuale (frontend vecchio) funziona ancora aprendo un paziente col tuo account.
**Rollback**: nessuno necessario (non è cambiato nulla).

## Passo 1 — Migrazioni SQL (SQL Editor, ≈ 10 min)
Cambiano il database ma sono **additive** e con l'interruttore spento il comportamento è identico a oggi.
1. `supabase/migrations/20261015000020_document_chunks_sequence_grant.sql` (un GRANT di sola USAGE sulla sequenza).
2. `supabase/migrations/20261016000060_access_open_switch.sql` (tabella `access_settings` + `is_approved()` riscritta + `access_status()` ecc.).

**Test 30 s** (sola lettura):
```sql
select open, open_until, public.access_open() as aperto from public.access_settings;      -- atteso: false, NULL, false
select (select count(*) from public.access_requests where not approved) as in_attesa, (select count(*) from auth.users) as utenti;   -- uguali alla fotografia
select has_sequence_privilege('authenticated', pg_get_serial_sequence('public.document_chunks','id'), 'USAGE');   -- atteso: true
```
Poi il controllo 2 di `ACCESSO_APERTO.md` §Controlli (simula un utente approvato: `is_approved()` deve dare `true`). **Poi, nel browser col frontend VECCHIO, entra col tuo account: deve funzionare come prima.** Se `is_approved()` dà `false` a un utente approvato: rollback subito.
**Esegui e annota le due migrazioni separatamente** (può riuscire la 20 e fallire la 60). **Rollback (1 min, non tocca dati)**: per la 20: `REVOKE USAGE ON SEQUENCE public.document_chunks_id_seq FROM authenticated;` **solo se prima della 20 il privilegio era `false`** (Passo 0.3); se era già `true` non revocare. Per la 60: il blocco «Rollback» di `ACCESSO_APERTO.md` §6 (riporta `is_approved()` al corpo di prima e toglie l'interruttore).

## Passo 2 — Funzioni, UNA PER VOLTA (≈ 5 min l'una)
Dal repository, ramo `dev`, controlla `pwd`. **Nomina sempre la funzione** (senza nome ridistribuisce tutto):
`supabase functions deploy <nome> --project-ref iydnkedpgsmsjlylvgjv`

Ordine e test dopo ciascuna (tutti col frontend VECCHIO ancora online):
| # | Funzione | Test 30 s |
|---|---|---|
| 2a ✅ (18/10) | `check-invite` | `K=$(grep -o "sb_publishable_[A-Za-z0-9_-]*" src/config/instance.ts \| head -1)` poi `curl -s -X POST https://iydnkedpgsmsjlylvgjv.supabase.co/functions/v1/check-invite -H "apikey: $K" -H "Authorization: Bearer $K" -H "Content-Type: application/json" -d '{}'` → `{"ok":true,"reason":"ritirata"}` (la chiave va presa dal file, intera: tagliata dà «Invalid API key»). Con la chiave pubblica come Bearer le altre funzioni risponderanno `401` (non è un utente): prova che esistono e rifiutano chi non è loggato, non che il controllo di approvazione sia online |
| 2b | `rag-search` (da **ripetere dopo 2f**, quando embed/contextualize sono già nuove) | Token di B: risposta `403` con `"code":"access_not_approved"`. Poi, col tuo account, una domanda sul **documento sintetico** indicizzato: la risposta deve citarlo (`rag-search` risponde 200 anche con `chunks: []` se la pipeline fallisce: una chat qualunque non basta) |
| 2c | `contextualize` | Token di B → 403. ⚠️ Il 403 NON prova che funzioni: `index-document` ignora un suo errore e usa prefissi vuoti. La prova vera (2e) richiede di **vedere un `context_prefix` non vuoto** nei chunk del documento sintetico (SQL Editor, sola lettura) |
| 2d | `embed` | Token di B → 403 |
| 2e | `index-document` | Token di B → 403. Poi **valida un documento breve di prova** (testo inventato, paziente sintetico) col tuo account: indicizzazione completata, nessun errore sulla sequenza, prefisso di contesto non vuoto |
| 2f | `ai-proxy` | Token di B → 403. Poi **un messaggio di chat breve** col tuo account: risposta normale |
| 2g | `admin-access` (nuova) | Senza token → `401`; col token di B → `403`. La scheda «Accessi» del frontend vecchio non la usa: la prova vera è al passo 4 |

⚠️ Le prove 2b, 2e, 2f **consumano pochi crediti Lovable** (pochi centesimi di credito, ma indicizzazione e chat possono fare più chiamate/fallback: nessuna garanzia): le fai tu e solo se vuoi confermarle a mano; i 403 di B e il resto non ne consumano (il controllo scatta prima di qualunque lavoro).
**Configurazione che il 403 NON prova** (Dashboard › Edge Functions › Secrets, senza copiare valori): `LLM_BRIDGE_URL`, `LLM_BRIDGE_SECRET` e gli altri secret già usati dalle versioni vecchie devono esserci. Il `curl` senza `Origin` non prova il CORS del browser: lo prova la chat dal frontend.
**Rollback di UNA funzione (2 min)**: `cd ~/backup/funzioni-prima-fase7`, poi `supabase functions deploy <nome> --project-ref iydnkedpgsmsjlylvgjv` (ridistribuisce il sorgente di prima). `admin-access`: cancellarla da Dashboard › Edge Functions (la scheda Accessi mostrerà «non disponibile»; l'approvazione si fa dal Table Editor).
Se una funzione fallisce il test: rollback di quella, **ferma tutto** e scrivimi (le altre già a posto restano compatibili col frontend vecchio).

## Passo 3 — Sosta (≥ 1 ora, meglio una notte)
Con migrazioni e funzioni nuove e frontend vecchio: usa l'app **solo sul paziente sintetico** (ogni uso scrive dati e può consumare crediti). Guarda i log delle Edge Function, ma il 403 non è detto compaia nei log: il controllo vero è la risposta che vede il client. Qui si vede se il backend nuovo regge prima di aggiungere il frontend.
**Rollback**: quello dei passi precedenti, in ordine inverso.

## Passo 4 — Publish del frontend (≈ 15 min)
1. Nota il commit attuale di `main`/Lovable (baseline: tag `didi-v1-pre-refactor-2026-10` = `59a7b5b`).
2. Merge `dev → main` **sempre con `--no-ff`** (così `git revert -m 1` è applicabile; niente squash né fast-forward), **annota lo SHA del merge**, sync Lovable, **Publish** e verifica il sito pubblicato.
3. Se cambia un file hardcoded come l'URL Supabase: non è il caso (è già quello esterno).

**Test 30 s**: (a) account A: home con l'elenco pazienti, apri un paziente, Elenco sessioni, anteprima di un documento, chat con citazione cliccabile. (b) Account B: schermata «accesso in attesa». (c) Scheda **Accessi** (admin): compare B in «In attesa» → Approva → B clicca «Ricontrolla» ed entra → Revoca → **B ricarica la pagina** e torna in attesa (l'app non ricontrolla da sola dopo l'ingresso; il server nega comunque le funzioni nuove con 403). (d) **«Ri-analizza»** su un PDF: si apre la finestra con tre scelte e l'avvertenza; «dal testo» funziona come sempre. Il resto è in `REGRESSIONE_T9_5.md`.
**Rollback del frontend (≈ 5 min, non tocca database né funzioni)**: in Lovable ripristina la versione al commit `59a7b5b` (cronologia delle versioni), oppure su `main` `git revert -m 1 <SHA-del-merge>` → sync → **Publish** → verifica del sito pubblicato (il ripristino nell'editor non basta: conta la versione servita). Il frontend vecchio con migrazioni/funzioni nuove **funziona** (è il punto di partenza del passo 3). Attenzione: un'eventuale «Ri-analizza» già confermata da un medico ha sostituito i dati di quel documento (il rollback del frontend non li riporta indietro).

## Passo 5 — Accesso del medico di Tor Vergata (mercoledì)
Due strade (scegli tu): **(a) consigliata**: lei fa il primo login con Google, tu la approvi dalla scheda Accessi (il resto del mondo resta fuori); **(b) interruttore «Accesso aperto»** (scheda Accessi → «Apri per 24 ore»): chiunque abbia un Google entra finché è aperto. Con (b) ricordati di **chiudere** (la chiusura NON espelle chi è già dentro, né chiude le API escluse e le funzioni Drive vecchie; con il provider Email ancora attivo anche un account con password e email confermata può approfittarne: per questo la (a) è preferibile) subito dopo la prova («Chiudi ora»); gli entrati nel frattempo restano «in attesa». Prova entrambe prima (passo 4c).
**Rollback**: «Chiudi ora»; oppure SQL `select public.set_access_open(false);`.

## Cosa NON parte (e il rischio che resta, a occhi aperti)
- La schermata «in attesa» **non è il confine di sicurezza** di questo perimetro: lo diventa con la parte 2 e i deploy Drive (S5/S11 in `SECURITY_BACKLOG.md` restano aperti).
- Senza parte 2 (RLS) e senza i deploy Drive, il database e le funzioni Drive restano **aperti come oggi**: chi ha un account Google qualsiasi può leggere le API Supabase. Non è peggio di adesso, ma la protezione piena arriva dopo giovedì (`SECURITY_BACKLOG.md`).
- Documento reale di Tor Vergata: non lo possiamo provare prima. Se le regole non riconoscono la struttura il medico ha «Ri-analizza → guardando le pagine».

## Dopo giovedì
Parte 2 RLS (con il suo Controllo 1/2), migrazione wiki in sola lettura, disattivare provider Email (poi riconfermare `c.saulle@student.unisi.it`), deploy `drive-*`, indice wiki (`20261016000050` + `scripts/wiki-index`), cancellare `process-pdf-chunk`. Aggiorna `CHECKLIST_PASSAGGIO_PROD.md` a ogni passo.

## Se qualcosa va storto giovedì (cartellino)
1. Non riesce a entrare → approvala da Table Editor (`access_requests.approved = true`, `rejected_at = null`), o «Apri per 24 ore».
2. L'AI non risponde → Dashboard › Edge Functions › Logs di `ai-proxy`; rollback della funzione dal backup.
3. App rotta in generale → rollback del frontend (passo 4) e, se serve, delle funzioni (passo 2).
