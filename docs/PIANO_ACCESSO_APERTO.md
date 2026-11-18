# Piano di implementazione — «Accesso aperto» (interruttore sì/no) · T7.12

> **Documento ereditato da DiDi** (copiato il 18/11/2026) e adattato nel nome. ID di progetto, date, misure e stato dei task si riferiscono a DiDi e vanno riverificati per NeReDi. I documenti che cita e che non esistono più in questo repository (ad es. `DIDI2_IMPACT.md`, `REGRESSIONE_T9_5.md`, `PONYTAIL_*`) si trovano nella storia Git, nel commit `857af35`.

**Stato**: IMPLEMENTATO in locale il 16/10/2026 (migrazione, `admin-access`, frontend, test, guida `docs/ACCESSO_APERTO.md`); **non applicato né deployato**; review Codex: 13 giri, l'ultimo senza rilievi.
**Variazioni rispetto al piano iniziale** (emerse dalla review): `access_settings` ha una `revision` assegnata dal database e `set_access_open` si applica solo se lo stato è ancora quello visto dal chiamante (nessun orologio dei client); nuova funzione `access_settings_state()` (una sola lettura per configurazione ed «effettivo»); `admin-access` richiede `expected_revision`; l'interfaccia dichiara l'esito incerto di una scrittura senza conferma e riverifica dopo 20 s; chiamate con limite di tempo (15 s).
**Perché**: giovedì un medico di Tor Vergata deve provare NeReDi e non si vuole dover approvare a mano il suo indirizzo email a ridosso della prova.
**Cosa**: un interruttore lato server che dice «tutti gli utenti con account Google (email confermata) risultano approvati», acceso e spento dalla scheda **Accessi** dell'area admin (o con due righe nel SQL Editor di Supabase).

## 1. Decisioni già prese (non si rimettono in discussione)
1. Interruttore **sul server** (un'unica fonte di verità, usata da frontend, Edge Function e — in futuro — dalle policy RLS della parte 2).
2. **Pulsante nella scheda «Accessi»** + in alternativa SQL a mano (documentato).
3. **Due modalità di accensione, scelte da lei ogni volta**: «**per 24 ore**» (si spegne da solo) oppure «**a tempo indeterminato**» (resta acceso finché non lo spegne lei).
4. **Gli utenti rifiutati restano fuori anche con l'accesso aperto.**
5. Resta richiesta l'**email confermata** (con Google lo è sempre).
6. Documentazione completa, compreso il SQL da incollare nel SQL Editor.

## 2. Comportamento (la regola)
`is_approved()` diventa vera per l'utente corrente se **tutte** queste condizioni valgono:
- ha l'email confermata, **e**
- non è stato rifiutato (`rejected_at` nullo), **e**
- (la sua richiesta è approvata **oppure** l'accesso aperto è effettivamente acceso).

«Effettivamente acceso» = `open = true` **e** (`open_until` è nullo **oppure** nel futuro). Lo scadere è valutato dal database a ogni richiesta (`now()`): **nessun job, nessun cron, nessun orologio dell'app**; se per qualunque motivo la riga manca o è illeggibile → chiuso.

Con l'interruttore **spento** il comportamento è **identico a quello di oggi** (stessi risultati per approvato, in attesa, rifiutato, email non confermata). Questa è la proprietà da dimostrare prima di tutto (test SQL).

Conseguenze da conoscere:
- Chi entra durante l'apertura ha comunque una riga «in attesa» in `access_requests` (la crea il trigger). **Alla chiusura torna fuori**, a meno che tu non lo approvi prima dall'elenco: per il medico di giovedì, approvalo dalla scheda dopo che è entrato.
- Chi è già dentro quando chiudi resta nell'app fino al prossimo ricaricamento (il frontend non ricontrolla da approvato), ma **ogni richiesta alle Edge Function** viene rifiutata (403) dal momento della chiusura. Le tabelle sono protette dalla sola RLS per utente finché la parte 2 non è applicata (rinviata a dopo giovedì): vale anche oggi.
- Con l'accesso aperto chiunque abbia un account Google può usare l'AI (crediti Lovable, già con limite giornaliero) e caricare file nel Drive: usarlo per finestre brevi.

## 3. Disegno tecnico

### 3.1 Database — migrazione `20261016000060_access_open_switch.sql` (additiva, idempotente)
- Tabella **`access_settings`**: una sola riga (`id boolean PK DEFAULT true CHECK (id)`), colonne `open boolean NOT NULL DEFAULT false`, `open_until timestamptz` (nullo con `open=true` = indeterminato), `updated_at`, `updated_by uuid`. RLS attiva, **nessuna policy e nessun GRANT** a `authenticated`/`anon` (solo `service_role` e il ruolo `postgres` del SQL Editor). Riga iniziale inserita **chiusa**.
- **`access_open()`** (`SECURITY DEFINER`, `STABLE`, `search_path=''`): `COALESCE(open AND (open_until IS NULL OR open_until > now()), false)`.
- **`is_approved()`** riscritta con la regola del §2 (stessa firma, stessi GRANT, sempre `SECURITY DEFINER`, `search_path=''`, `(SELECT auth.uid())`). Il corpo precedente è nel rollback.
- **`access_status()`** (`SECURITY DEFINER`, solo `authenticated`): restituisce `{approved, rejected}` per l'utente corrente; serve al frontend (oggi legge la propria riga, che non conosce l'interruttore).
- **`set_access_open(p_open boolean, p_hours integer, p_by uuid)`**: solo `service_role`; scrive con l'ora del **database** (nessuno scarto fra orologi). `p_hours` ammesso: nullo (indeterminato) o 24; altro → errore.
- Nessun dato esistente viene toccato. Rollback in fondo al file.

### 3.2 Edge Function `admin-access` (già deployata dalla Fase 7; si rideploya con le altre)
- `list` restituisce anche `settings` (`{open, open_until, effective}`): **nessuna richiesta in più**.
- Nuova azione `set_open` con `{ open: boolean, duration?: "24h" | "indefinite" }`: validata in `core.ts` (provata offline), chiama `set_access_open` con l'id dell'admin; solo admin con email confermata, come ora. Nessuna email inviata.
- 409/400 come le altre azioni per input non valido.

### 3.3 Frontend
- **`useAccess`**: legge `access_status` (una chiamata RPC al posto della select sulla propria riga; stessa frequenza, nessun polling). **Chiuso per difetto** come oggi (errore o risposta inattesa non aprono mai). **Ripiego difensivo**: se la funzione non esiste (migrazione non ancora applicata: errore «function not found»), usa la vecchia lettura della propria riga, così un ordine di deploy sbagliato non chiude fuori tutti.
- **`AdminAccess`**: riquadro in cima alla scheda «Accessi»:
  - spento: testo chiaro + pulsanti **«Apri per 24 ore»** e **«Apri a tempo indeterminato»**, entrambi con finestra di conferma (avviso: chiunque con Google potrà entrare e usare AI e Drive; i rifiutati restano esclusi);
  - acceso: banner ben visibile «ACCESSO APERTO — fino a gg/mm hh:mm» oppure «a tempo indeterminato», pulsante **«Chiudi ora»**;
  - scaduto: «chiuso (scaduto il …)».
  - Un puntino/etichetta sulla linguetta «Accessi» finché è acceso, per non dimenticarlo.
  - Nell'elenco, nota: «finché l'accesso è aperto gli utenti in attesa possono già entrare».
- Nessun altro cambiamento di interfaccia.

## 4. SQL per il SQL Editor di Supabase (versione provvisoria: il definitivo è nel file di migrazione, dopo i test)
**A. Applicare la migrazione**: incollare **tutto** il contenuto di `supabase/migrations/20261016000060_access_open_switch.sql` e premere Run. È idempotente.

**B. Controllo dopo l'applicazione (sola lettura)**
```sql
select open, open_until, (open and (open_until is null or open_until > now())) as effettivamente_aperto from public.access_settings;   -- atteso: open=false
select (select count(*) from public.access_requests where not approved) as in_attesa, (select count(*) from auth.users) as utenti;       -- invariati rispetto a prima
```

**C. Accendere, spegnere, vedere lo stato — senza il pulsante**
```sql
-- Aprire per 24 ore
select public.set_access_open(true, 24, null);
-- Aprire a tempo indeterminato
select public.set_access_open(true, null, null);
-- Chiudere subito
select public.set_access_open(false, null, null);
-- Stato attuale
select open, open_until, (open and (open_until is null or open_until > now())) as effettivamente_aperto, updated_at from public.access_settings;
```
(Nel SQL Editor si lavora come `postgres`, proprietario delle funzioni: può eseguire `set_access_open` anche se `authenticated` e `anon` no. In alternativa, senza la funzione: `update public.access_settings set open = true, open_until = now() + interval '24 hours', updated_at = now() where id;`.)

**D. Verificare che un utente specifico risulti approvato (sola lettura, come lo vedrebbe l'app)**
```sql
begin;
select set_config('request.jwt.claims', json_build_object('sub', '<UUID-UTENTE>', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.is_approved();
rollback;
```

**E. Rollback completo** (riporta `is_approved()` al corpo di prima e toglie l'interruttore): in fondo al file di migrazione.

## 5. File da toccare
| Area | File |
|---|---|
| SQL | `supabase/migrations/20261016000060_access_open_switch.sql` (nuovo) |
| Test SQL (Docker) | `scripts/sql-tests/50_accesso_aperto.sql` (nuovo) + riga in `scripts/test-sql-access.sh` |
| Edge Function | `supabase/functions/admin-access/{core.ts,index.ts,core.test.ts}` |
| Prova su stack locale | `scripts/local-stack/run.mjs` |
| Frontend | `src/hooks/useAccess.ts`, `src/components/admin/AdminAccess.tsx`, `src/components/admin/AdminPage.tsx` (etichetta sulla linguetta) + test (`useAccess.test.ts`, `admin.test.tsx`) |
| Documentazione | `docs/ACCESSO_APERTO.md` (guida d'uso con il SQL definitivo), `docs/CHECKLIST_PASSAGGIO_PROD.md` (riga 16), `docs/deploy-fase-7-accesso.md` (ordine), `docs/DIDI2_IMPACT.md`, `docs/REGRESSIONE_T9_5.md`, `docs/REFACTORING_PLAN.md` (T7.12), `CLAUDE.md` (una riga) |

## 6. Test (cosa dimostra cosa)
1. **SQL (Docker, harness esistente)** — il più importante:
   - interruttore **spento**: matrice identica a oggi (approvato → sì; in attesa → no; rifiutato → no; email non confermata → no; senza riga → no);
   - **aperto indeterminato**: in attesa → sì; **rifiutato → no**; email non confermata → no;
   - **aperto con scadenza**: nel futuro → sì; nel passato → no (senza intervento);
   - spegnere riporta subito allo stato di prima; riaccendere funziona;
   - `authenticated`/`anon` **non** leggono né scrivono `access_settings` (42501) e non eseguono `set_access_open`;
   - `access_status()` coerente con `is_approved()`; idempotenza della migrazione; rollback ripristina il comportamento di prima.
2. **Stack locale con JWT veri** (`scripts/test-local-stack.sh`): utente in attesa → 403 `access_not_approved` sulle funzioni; admin apre (24h) → quelle stesse funzioni **non** rispondono più 403 di approvazione; admin chiude → 403 di nuovo; non admin → 403; `duration` non valida → 400; `list` include `settings`.
3. **Vitest**: `core.ts` (validazione, azioni, solo admin), `useAccess` (RPC ok/rifiutato/errore → chiuso/ripiego se la funzione manca), `AdminAccess` (stati spento/acceso/scaduto, conferme, errori, `Chiudi ora`), etichetta sulla linguetta.
4. **Mutazione**: tolgo la condizione «non rifiutato» → deve fallire un test; tolgo il controllo `open_until` → deve fallire un test.
5. `scripts/verify.sh` verde; coverage non abbassata.
6. **Review Codex** (accessi/login/Edge Function/SQL: obbligatoria, con la sezione «cosa può andare storto in produzione»).

## 7. Cosa può andare storto in produzione, e come lo si limita
| Rischio | Mitigazione |
|---|---|
| `is_approved()` riscritta male chiude fuori **tutti** | Test SQL della matrice «spento = oggi»; controllo D del §4 su un utente reale subito dopo; rollback pronto (una query) |
| Frontend pubblicato prima della migrazione → nessuno entra | Ripiego di `useAccess` sulla vecchia lettura; ordine nella checklist (migrazione **prima**) |
| Interruttore dimenticato acceso | Modalità 24 ore; banner ben visibile + etichetta sulla linguetta; stato leggibile da SQL |
| Orologi diversi (app vs database) | La scadenza si calcola e si valuta **solo** col `now()` del database |
| Qualcuno scrive l'interruttore dal client | Nessun GRANT né policy per `authenticated`/`anon` (test); scrittura solo `service_role` via funzione admin |
| Accesso aperto = AI e Drive a chiunque | Limite giornaliero di crediti Lovable; finestre brevi; i rifiutati restano fuori; l'admin vede chi è entrato |
| DiDi 2 (stesso backend, se mai riattivato) | Con l'interruttore spento nessun cambiamento (registrato in `DIDI2_IMPACT.md`) |

## 8. Dove si incastra nell'ordine di marcia verso giovedì
| Passo | Cosa |
|---|---|
| 1 (venerdì sera, SQL additivo) | Migrazione T7.12 **dopo** i test Docker e la review; controlli B e D |
| 2 (sabato, funzioni) | Rideploy di `admin-access` con `set_open` (insieme alle altre) |
| 4 (lunedì sera, publish) | Frontend con `useAccess` nuovo e riquadro nella scheda «Accessi» |
| Mercoledì sera | Uso consigliato: **accendi «per 24 ore»**, fai entrare il medico, **approvalo dall'elenco**, poi **chiudi**. L'interruttore resta come rete di sicurezza se qualcosa non va giovedì mattina |

## 9. Ordine di lavoro e stima
1. Migrazione + test SQL + rollback (≈ 2 h)  →  2. `core.ts`/`admin-access` + stack locale (≈ 1,5 h)  →  3. `useAccess` + test (≈ 1 h)  →  4. Riquadro in `AdminAccess` + linguetta + test (≈ 2 h)  →  5. Documentazione e checklist (≈ 1 h)  →  6. `verify.sh`, review Codex (1–3 giri), correzioni, merge locale.
Totale ≈ una giornata di lavoro, pronta per il passo 1 di venerdì sera **solo se si parte adesso**; se la review dovesse allungarsi, il passo 1 slitta a sabato e il resto resta valido (il publish è lunedì).

## 10. Fuori da questo task (di proposito)
Lista di email pre-approvate; «approva tutti gli utenti in attesa» con un clic; invio di email; applicazione della parte 2 (RLS: dopo giovedì); qualunque modifica alle regole per gli utenti già approvati.
