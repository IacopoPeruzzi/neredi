# Passaggio in produzione del nuovo sistema di accesso (Fase 7) — guida passo passo

> **Documento ereditato da DiDi** (copiato il 18/11/2026) e adattato nel nome. ID di progetto, date, misure e stato dei task si riferiscono a DiDi e vanno riverificati per NeReDi. I documenti che cita e che non esistono più in questo repository (ad es. `DIDI2_IMPACT.md`, `REGRESSIONE_T9_5.md`, `PONYTAIL_*`) si trovano nella storia Git, nel commit `857af35`.

**Chi lo fa**: la responsabile, a mano. Gli agenti non toccano Supabase, Lovable né Drive.
**Cosa cambia**: l'accesso a NeReDi passa da «codice invito + password/Google» a **solo Google + approvazione** (tabella `access_requests`). Chi non è approvato vede la schermata «accesso in attesa» e il backend (RLS e Edge Function) gli nega tutto. Dalla scheda **Accessi** dell'area admin si approva, rifiuta e revoca.
**Progetto**: tutto sul Supabase *esterno* `iydnkedpgsmsjlylvgjv` (mai su Lovable Cloud `xmouzkcekfehvhwgiotz`). Nomina **sempre** la singola funzione nei comandi di deploy: `supabase functions deploy` senza nome ridistribuisce tutto, anche le funzioni usate da DiDi 2.
**Impatto su DiDi 2**: vedi `DIDI2_IMPACT.md`. Le funzioni condivise (`ai-proxy`, `embed`, …) chiederanno l'approvazione anche agli utenti di DiDi 2: il backfill della parte 1 ha già approvato tutti gli utenti esistenti, i nuovi andranno approvati.

## 0. Prova generale in locale (consigliata, già fatta dall'agente il 16/10/2026: 42 controlli verdi)

```bash
scripts/test-local-stack.sh      # Docker + CLI Supabase; stack usa-e-getta, nessun servizio reale; ~1 minuto
```
Prova con login e JWT veri: migrazioni 1–14 su DB vuoto, RLS della parte 2, trigger, `admin-access` (approva/rifiuta/revoca, concorrenza, 401/403/409), `check-invite` inerte, 403 di approvazione in 8 funzioni. **Non** prova Drive, gateway AI e OAuth Google (le prove si fermano prima di quelle chiamate; il runtime scarica solo moduli Deno da CDN pubbliche): restano alla prova manuale (`REGRESSIONE_T9_5.md`).

## 1. Prima di cominciare

- Sei sul ramo `dev` aggiornato: `git checkout dev && git log --oneline | head -3`.
- `supabase projects list` mostra `iydnkedpgsmsjlylvgjv`.
- **Salva i sorgenti OGGI serviti** delle funzioni che rideployi (senza questo il rollback non è eseguibile: rideployare dal ramo `dev` rimetterebbe il codice nuovo):
  ```bash
  # in una SUBSHELL: finito il backup torni da sola nella cartella di prima (i deploy vanno fatti dal repository, ramo dev)
  ( mkdir -p ~/backup/funzioni-prima-fase7 && cd ~/backup/funzioni-prima-fase7 && supabase init \
    && for f in index-document ai-proxy embed contextualize rag-search drive-upload drive-download drive-delete check-invite; do
         supabase functions download $f --project-ref iydnkedpgsmsjlylvgjv || exit 1; done ) && echo "BACKUP COMPLETO" 
  cd ~/Desktop/Projects/Progetti/Nexus/didi-lovable/didi-lovable-1 && git checkout dev && pwd && git log --oneline | head -1
  ```
  **Non deployare nulla finché non vedi `BACKUP COMPLETO`** (se un download fallisce il comando si ferma). Prima di ogni deploy controlla di essere nella cartella del repository (`pwd`) e sul ramo `dev`.
  (`admin-access` è nuova: il suo rollback è cancellarla.) Se `download` non è disponibile, copia il codice dalla Dashboard › Edge Functions › funzione › Code. Per tornare indietro: da quella cartella, `supabase functions deploy <nome> --project-ref iydnkedpgsmsjlylvgjv`. Annota anche versione/hash dalla Dashboard. Il frontend si ripristina con `git revert` + nuovo publish. Rollback SQL: la **parte 2** ha il suo in fondo al file; la **migrazione wiki** in [deploy-wiki-sola-lettura.md §4](deploy-wiki-sola-lettura.md) (riapre la scrittura della wiki a tutti gli utenti loggati: decisione consapevole); la **sequenza** con il `REVOKE` di `DIDI2_IMPACT.md`.
- Controlli di sola lettura della parte 2 (SQL Editor), in cima a `20261015000040_access_enforcement.sql`, **da rifare subito prima del passo 5**:
  - **Controllo 1**: le sole policy attese sulle 6 tabelle. Se ne compaiono altre (create a mano o da Lovable) **fermati e scrivimi**: le policy permissive si sommano e il blocco non varrebbe. Nota: sulla wiki, **prima** della migrazione wiki (passo 4) esiste anche `auth write wiki`: è normale; dopo il passo 4 deve restare solo `read wiki`.
  - **Controllo 2**: tutti gli utenti realmente in uso risultano `approved = true` e con email confermata (puoi farlo già ora).

## 2. Ordine di esecuzione

| Passo | Cosa | Comando / dove | Se qualcosa va storto |
|---|---|---|---|
| 1 | Migrazione sequenza `20261015000020_document_chunks_sequence_grant.sql` **e** interruttore «accesso aperto» `20261016000060_access_open_switch.sql` (T7.12; guida e SQL in `docs/ACCESSO_APERTO.md`; con l'interruttore spento nulla cambia) | SQL Editor (entrambe idempotenti) | Innocue: `REVOKE USAGE ON SEQUENCE` come da `DIDI2_IMPACT.md`; rollback T7.12 in `docs/ACCESSO_APERTO.md` §6 |
| 2 | Deploy delle Edge Function, **una per volta**: `index-document`, `ai-proxy`, `embed`, `contextualize`, `rag-search`, `drive-upload`, `drive-download`, `drive-delete`, `check-invite`, `admin-access` | `supabase functions deploy <nome> --project-ref iydnkedpgsmsjlylvgjv` (con `--use-api` se si lamenta di Docker) | Rideploy dai sorgenti salvati (vedi «Prima di cominciare») |
| 3 | Verifica rapida delle funzioni (sezione 3) | terminale | — |
| 4 | **Publish del frontend** da Lovable (dopo il merge `dev → main`, decisione tua) **insieme alla migrazione wiki** `20261014000010_wiki_sola_lettura.sql` (riga 2 della checklist) | Lovable + SQL Editor | `git revert` + nuovo publish; SQL: §4 di `deploy-wiki-sola-lettura.md` |
| 5 | Migrazione **parte 2** `20261015000040_access_enforcement.sql` | SQL Editor, dopo il publish | Rollback commentato in fondo al file (non tocca dati) |
| 6 | Prova con un account NON approvato e uno approvato (sezione 4) | browser | **Solo policy**: rollback SQL della parte 2 (riapre il database, ma il frontend nuovo e le funzioni continuano a chiedere l'approvazione). **Accesso completo**: oltre al rollback SQL, rideploy delle funzioni dai sorgenti salvati in `~/backup/funzioni-prima-fase7` e `git revert` + nuovo publish; per sbloccare **un solo utente** basta approvarlo dalla scheda Accessi o dal Table Editor |
| 7 | Disattivare il provider **Email** di Supabase Auth e riconfermare che `c.saulle@student.unisi.it` resta com'è | Dashboard › Authentication › Providers | Riattivarlo |
| 8 | Cancellare `process-pdf-chunk` (non più usata) | Dashboard › Edge Functions | — |

Perché in questo ordine: le funzioni con il controllo di approvazione funzionano già con la parte 1 (`is_approved()` esiste) e per gli utenti esistenti (approvati dal backfill) non cambiano nulla; la parte 2 chiude il database solo quando il nuovo frontend (con la schermata d'attesa) è già online, così un utente non approvato vede un messaggio chiaro invece di errori.

## 3. Verifiche dopo i deploy delle funzioni (PRIMA del publish)

**a) Esistono** (nessun dato in gioco): per ogni funzione tranne `drive-download`
```bash
curl -i -X POST https://iydnkedpgsmsjlylvgjv.supabase.co/functions/v1/<nome> -H "Content-Type: application/json" -d '{}'
curl -i https://iydnkedpgsmsjlylvgjv.supabase.co/functions/v1/drive-download      # drive-download vuole GET
```
Attesi: `admin-access` → `401`/`403`; `check-invite` → `200 {"ok":true,"reason":"ritirata"}`; le altre → `401`. `404` = non deployata. **Questo controllo NON prova che il controllo di approvazione sia online** (una versione vecchia risponde 401 uguale): serve il punto b.

**b) Il controllo di approvazione è online** (dimostra che le funzioni nuove sono quelle servite):
1. Crea (o usa) un **secondo account Google di prova, mai approvato**: al primo accesso nell'app attuale la tabella lo registra «in attesa» (il trigger della parte 1).
2. Copia il suo token: nel browser, loggato con quell'account, DevTools › Application › Local Storage › chiave `sb-…-auth-token` › `access_token`. **È una credenziale: non incollarlo in chat né in file.**
3. ```bash
   TOKEN='<incolla qui>'   # solo nel terminale
   for f in ai-proxy embed contextualize index-document rag-search drive-upload drive-delete; do
     echo -n "$f: "; curl -s -X POST https://iydnkedpgsmsjlylvgjv.supabase.co/functions/v1/$f \
       -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{}' | head -c 120; echo
   done
   echo -n "drive-download: "; curl -s https://iydnkedpgsmsjlylvgjv.supabase.co/functions/v1/drive-download -H "Authorization: Bearer $TOKEN" | head -c 120; echo
   unset TOKEN
   ```
   Attesi: **tutte** rispondono `403` con `"code":"access_not_approved"`. Una che risponde altro (400, 500, o dati) **non ha il controllo**: ridistribuiscila prima di andare avanti.
   (Questa prova non consuma crediti AI e non tocca dati: il controllo scatta prima di qualunque lavoro.)

## 4. Verifiche dopo la parte 2

1. **Account approvato** (il tuo): pazienti, sessioni, documenti, chat e wiki come prima.
2. **Account nuovo** (un secondo Google): schermata «accesso in attesa»; nella scheda **Accessi** compare in «In attesa» → **Approva** → «Ricontrolla» e l'app si apre.
3. **Revoca**: dalla stessa scheda → l'utente torna «in attesa», i suoi dati restano; **Approva** lo riapre.
4. SQL di controllo (post parte 2): vedi «Controlli DOPO» in fondo alla migrazione.

## 5. Cose da sapere

| Situazione | Effetto |
|---|---|
| `admin-access` non deployata | La scheda Accessi mostra un errore; l'approvazione si fa dal Table Editor (`access_requests`) |
| Utente approvato che cambia email / non ha l'email confermata | `is_approved()` richiede email confermata: resterà fuori |
| Admin che revoca sé stesso | Bloccato (400) |
| Due admin cliccano insieme | Uno vince, l'altro riceve «già in un altro stato» e l'elenco si aggiorna |
| Client vecchio aperto in un tab dopo il passaggio | Può chiamare `check-invite` (ora inerte) e usare funzioni che chiedono l'approvazione: se non approvato, 403 |
