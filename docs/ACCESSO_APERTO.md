# Accesso aperto — guida d'uso (T7.12)

**A cosa serve**: un interruttore che dice «tutti gli utenti con un account Google (email confermata) risultano approvati», senza dover approvare uno per uno.
Nato per giovedì 22/10/2026 (prova del medico di Tor Vergata), ma resta nell'app: serve ogni volta che si vuole far entrare qualcuno senza passare dall'approvazione.

**Stato**: scritto, provato in locale (SQL su Postgres usa-e-getta, stack Supabase locale con JWT veri, test del frontend) e rivisto da Codex in 13 giri (l'ultimo senza rilievi). **Da applicare a mano** (vedi §3).

## 1. Come funziona (in breve)
- Una riga nel database: **acceso/spento** e, se acceso, **fino a quando** (24 ore oppure «a tempo indeterminato»).
- Acceso: chiunque acceda con Google (email confermata) **risulta approvato**, **tranne chi è stato rifiutato**.
- Spento: tutto come prima — entra solo chi hai approvato tu.
- «Per 24 ore» si spegne **da solo** (lo decide il database a ogni richiesta: non c'è nessun programma che possa dimenticarsi di girare). Se per qualunque ragione la riga manca o non è leggibile, l'accesso è **chiuso**.
- Chi entra mentre è aperto resta comunque nell'elenco «**In attesa**». **Quando chiudi, torna fuori**, a meno che tu non lo **approvi** dall'elenco prima o dopo.
- **Mai una richiesta vecchia che ne cancella una nuova**: ogni stato dell'interruttore ha una **revisione** assegnata dal database. Un'operazione dal pulsante viene applicata **solo se lo stato è ancora quello che avevi visto**; altrimenti viene rifiutata come conflitto («lo stato è cambiato nel frattempo») e ti viene mostrato quello attuale. Quindi una richiesta rimasta in ritardo (rete lenta) non può riaprire dopo che hai chiuso, né il contrario. Dall'app la revisione è **obbligatoria** (senza, la richiesta è rifiutata). Dal SQL Editor si applica sempre (e porta la revisione avanti, così ogni richiesta decisa prima viene rifiutata).
- Se il server non conferma un'operazione (tempo scaduto), l'app lo dice («operazione inviata ma non confermata»), non mostra «spento» come se fosse certo e **riverifica da sola dopo 20 secondi**. Se compare quel messaggio: aspetta, poi premi «Aggiorna». Anche in quel caso nessuna nuova operazione può sovrascrivere per errore la precedente (vedi sopra).
- Il frontend, le Edge Function e le regole di sicurezza del database (parte 2, quando saranno applicate) usano tutti la stessa funzione `is_approved()`: l'interruttore vale ovunque nello stesso istante.

## 2. Come si usa

### 2.1 Dall'app (consigliato)
Area **Amministrazione → Accessi**. In cima alla scheda trovi il riquadro «Accesso aperto a tutti»:
- **Spento**: pulsanti **«Apri per 24 ore»** e **«Apri a tempo indeterminato»**. Entrambi chiedono conferma.
- **Acceso**: banner rosso «ACCESSO APERTO A TUTTI» con la scadenza (o «a tempo indeterminato») e il pulsante **«Chiudi ora»** (senza conferma).
- Sulla linguetta «Accessi» compare **· APERTO** finché è acceso, anche se non sei su quella scheda.
- Se l'ultima apertura è scaduta, il riquadro lo dice e risulta chiuso.

### 2.2 Dal SQL Editor di Supabase (senza l'app)
Nel SQL Editor si lavora come `postgres`: può eseguire queste funzioni.
```sql
-- Aprire per 24 ore
select public.set_access_open(true, 24);

-- Aprire a tempo indeterminato
select public.set_access_open(true, null);

-- Chiudere subito
select public.set_access_open(false);

-- Vedere lo stato (sola lettura)
select open, open_until,
       (open and (open_until is null or open_until > now())) as effettivamente_aperto,
       updated_at
from public.access_settings;
```
Le durate ammesse sono solo `24` oppure `null` (qualunque altro valore dà errore e non cambia nulla).

### 2.3 Uso consigliato per giovedì
1. **Mercoledì sera**: apri «per 24 ore».
2. Fai entrare il medico (si registra con Google).
3. Vai in **Accessi** e **approvalo** dall'elenco «In attesa»: da quel momento è approvato davvero.
4. **Chiudi** l'interruttore.
5. L'interruttore resta come rete di sicurezza se giovedì mattina qualcosa non va (riaprilo con un clic).

## 3. Applicare la migrazione (una volta)
**Quando**: **prima** del publish del frontend nuovo e prima del rideploy di `admin-access` (vedi §5). È additiva e idempotente; con l'interruttore spento (stato iniziale) il comportamento di tutti gli utenti è **identico a oggi**.

1. Supabase → **SQL Editor** → nuova query.
2. Incolla **tutto** il blocco qui sotto (è identico a `supabase/migrations/20261016000060_access_open_switch.sql`; un test controlla che non divergano) e premi **Run**.
```sql
BEGIN;

CREATE TABLE IF NOT EXISTS public.access_settings (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),   -- una sola riga
  open        boolean NOT NULL DEFAULT false,
  open_until  timestamptz,                                   -- NULL con open = true: a tempo indeterminato
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid,                                          -- admin che ha cambiato l'interruttore (NULL se da SQL Editor)
  revision    bigint NOT NULL DEFAULT 0                      -- +1 a ogni operazione applicata, assegnata dal database (mai da orologi dei client)
);
ALTER TABLE public.access_settings ADD COLUMN IF NOT EXISTS revision bigint NOT NULL DEFAULT 0;
COMMENT ON TABLE public.access_settings IS 'Interruttore «accesso aperto» (T7.12): una riga. Scrivibile solo da service_role/postgres via set_access_open().';
ALTER TABLE public.access_settings ENABLE ROW LEVEL SECURITY;           -- nessuna policy: i client non leggono né scrivono
REVOKE ALL ON public.access_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.access_settings TO service_role;
INSERT INTO public.access_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;   -- stato iniziale: CHIUSO

-- Accesso aperto effettivo adesso? Chiuso per difetto (riga mancante, open = false, scaduto).
CREATE OR REPLACE FUNCTION public.access_open()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE((SELECT s.open AND (s.open_until IS NULL OR s.open_until > now()) FROM public.access_settings s WHERE s.id), false);
$$;
REVOKE ALL ON FUNCTION public.access_open() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.access_open() TO service_role;

-- is_approved(): stessa firma, stesso modello (SECURITY DEFINER, search_path vuoto). Spento = comportamento di prima.
CREATE OR REPLACE FUNCTION public.is_approved()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT u.email_confirmed_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.access_requests r WHERE r.user_id = u.id AND r.rejected_at IS NOT NULL)
       AND (
         EXISTS (SELECT 1 FROM public.access_requests r WHERE r.user_id = u.id AND r.approved = true AND r.rejected_at IS NULL)
         OR public.access_open()
       )
    FROM auth.users u
    WHERE u.id = (SELECT auth.uid())
  ), false);
$$;
REVOKE ALL ON FUNCTION public.is_approved() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_approved() TO authenticated, service_role;

-- Stato dell'interruttore per admin-access: configurazione ed «effettivo» da UNA sola lettura (mai due snapshot diversi). Riga mancante = chiuso.
CREATE OR REPLACE FUNCTION public.access_settings_state()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'open', COALESCE(s.open, false),
    'open_until', s.open_until,
    'effective', COALESCE(s.open AND (s.open_until IS NULL OR s.open_until > now()), false),
    'revision', COALESCE(s.revision, 0)
  )
  FROM (SELECT 1) AS one LEFT JOIN public.access_settings s ON s.id;
$$;
REVOKE ALL ON FUNCTION public.access_settings_state() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.access_settings_state() TO service_role;

-- Stato dell'utente corrente per il frontend (schermata «accesso in attesa»).
CREATE OR REPLACE FUNCTION public.access_status()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'approved', public.is_approved(),
    'rejected', EXISTS (SELECT 1 FROM public.access_requests r WHERE r.user_id = (SELECT auth.uid()) AND r.rejected_at IS NOT NULL)
  );
$$;
REVOKE ALL ON FUNCTION public.access_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.access_status() TO authenticated, service_role;

-- Unico punto di scrittura dell'interruttore. p_hours: NULL = indeterminato, 24 = per 24 ore. Con p_open = false: chiude (p_hours ignorato).
-- p_expected_revision: la revisione vista dal chiamante; se non coincide con quella attuale la chiamata è un no-op (applied = false).
-- Senza p_expected_revision (SQL Editor) si applica sempre. Ogni operazione applicata porta la revisione a +1.
CREATE OR REPLACE FUNCTION public.set_access_open(p_open boolean, p_hours integer DEFAULT NULL, p_by uuid DEFAULT NULL, p_expected_revision bigint DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  until_ts timestamptz;
  cur bigint;
  applied boolean := true;
BEGIN
  IF p_open IS NULL THEN
    RAISE EXCEPTION 'p_open obbligatorio' USING ERRCODE = '22023';
  END IF;
  IF p_open AND p_hours IS NOT NULL AND p_hours <> 24 THEN
    RAISE EXCEPTION 'durata non ammessa (%): usa NULL (indeterminato) o 24', p_hours USING ERRCODE = '22023';
  END IF;
  IF p_expected_revision IS NOT NULL AND p_expected_revision < 0 THEN
    RAISE EXCEPTION 'revisione non valida (%)', p_expected_revision USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.access_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;   -- riga mancante: si ricrea (chiusa, revisione 0)
  SELECT s.revision INTO cur FROM public.access_settings s WHERE s.id FOR UPDATE;       -- due operazioni insieme si mettono in fila
  IF p_expected_revision IS NOT NULL AND p_expected_revision <> cur THEN
    applied := false;                                                                    -- lo stato è cambiato dopo che il chiamante l'ha visto: non si applica
  ELSE
    until_ts := CASE WHEN p_open AND p_hours = 24 THEN now() + interval '24 hours' ELSE NULL END;
    UPDATE public.access_settings
       SET open = p_open, open_until = until_ts, updated_at = now(), updated_by = p_by, revision = cur + 1
     WHERE id;
  END IF;
  RETURN public.access_settings_state() || jsonb_build_object('applied', applied);
END;
$$;
REVOKE ALL ON FUNCTION public.set_access_open(boolean, integer, uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_access_open(boolean, integer, uuid, bigint) TO service_role;

COMMIT;
```
3. **Controlli dopo** (sola lettura):
```sql
-- interruttore spento e dati intatti
select open, open_until, public.access_open() as effettivamente_aperto from public.access_settings;   -- atteso: false, null, false
select (select count(*) from public.access_requests where not approved) as in_attesa, (select count(*) from auth.users) as utenti;   -- invariati rispetto a prima
```
4. **Un utente reale risulta approvato come prima** (sostituisci l'UUID di un utente approvato; non modifica nulla):
```sql
begin;
select set_config('request.jwt.claims', json_build_object('sub', '<UUID-UTENTE>', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.is_approved(), public.access_status();   -- atteso: true, {"approved": true, "rejected": false}
rollback;
```
Se `is_approved()` desse `false` per un utente approvato: **esegui subito il rollback** (§6) e scrivimi.

## 4. Cosa può andare storto, e cosa fare
| Situazione | Cosa succede | Rimedio |
|---|---|---|
| Frontend pubblicato **prima** della migrazione | Il frontend nuovo non trova `access_status()` e ripiega sulla vecchia lettura della propria riga: **nessuno resta fuori**; l'interruttore però non vale ancora | Applica la migrazione |
| Interruttore dimenticato acceso | «Per 24 ore» si chiude da solo; «indeterminato» resta aperto, ma il banner rosso e la scritta **APERTO** sulla linguetta lo ricordano | «Chiudi ora» o `select public.set_access_open(false);` |
| `is_approved()` dà un risultato sbagliato | Utenti approvati respinti (o il contrario) | Rollback (§6) |
| Un utente entrato durante l'apertura non entra più dopo la chiusura | È il comportamento voluto: era «in attesa» | **Approvalo** da Accessi |
| Un utente rifiutato vuole entrare | Resta fuori anche con l'accesso aperto | Per farlo entrare, approvalo (dalla scheda «Rifiutate») |
| Costi | Con l'accesso aperto chiunque può usare l'AI (crediti Lovable, già con limite giornaliero) e caricare file nel Drive | Finestre brevi |

Cosa **non** fa: non invia email, non cambia le richieste esistenti (nessuna riga di `access_requests` viene modificata), non tocca i dati dei pazienti.

## 5. Ordine nel passaggio in produzione
1. **Migrazione T7.12** (SQL Editor, §3) — prima di tutto, è sicura da sola.
2. Rideploy di **`admin-access`** (azione `set_open` e stato nell'elenco): `supabase functions deploy admin-access --project-ref iydnkedpgsmsjlylvgjv`.
3. **Publish del frontend** (nuovo `useAccess` + riquadro nella scheda «Accessi»).
4. Prova a mano: apri «per 24 ore», verifica con un secondo account che entri, **chiudi**, verifica che torni fuori.
Se `admin-access` non è ancora stato rideployato, la scheda «Accessi» funziona come prima e mostra «interruttore non disponibile».

## 6. Rollback
Riporta `is_approved()` al corpo di prima e toglie l'interruttore. Non tocca dati né `access_requests`.
```sql
BEGIN;
CREATE OR REPLACE FUNCTION public.is_approved()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.access_requests r
    JOIN auth.users u ON u.id = r.user_id
    WHERE r.user_id = (SELECT auth.uid())
      AND r.approved = true
      AND r.rejected_at IS NULL
      AND u.email_confirmed_at IS NOT NULL
  );
$$;
REVOKE ALL ON FUNCTION public.is_approved() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_approved() TO authenticated, service_role;
DROP FUNCTION IF EXISTS public.set_access_open(boolean, integer, uuid, bigint);
DROP FUNCTION IF EXISTS public.access_status();
DROP FUNCTION IF EXISTS public.access_settings_state();
DROP FUNCTION IF EXISTS public.access_open();
DROP TABLE IF EXISTS public.access_settings;
COMMIT;
```
Dopo il rollback il frontend nuovo ripiega da solo sulla vecchia lettura (nessuno resta fuori) e la scheda «Accessi» mostra «interruttore non disponibile».

## 7. Come è stato provato
- **SQL su Postgres usa-e-getta** (`scripts/test-sql-access.sh`, 164 controlli in tutto): con l'interruttore spento il risultato è identico a prima per approvato, in attesa, rifiutato, email non confermata e senza riga; aperto (24 ore e indeterminato), scaduto da solo, chiuso, durate non valide, **revisione e scrittura condizionata** (una richiesta decisa su uno stato superato è rifiutata), riga mancante, permessi (i client non leggono né scrivono), idempotenza (rilanciare la migrazione con l'interruttore acceso non lo spegne), rollback. Provato anche **rompendo apposta** la regola dei rifiutati e quella della scadenza: i test falliscono.
- **Stack Supabase locale con JWT veri** (`scripts/test-local-stack.sh`, 110 controlli in tutto): utente in attesa respinto dalle funzioni, poi ammesso con l'interruttore aperto, poi di nuovo respinto alla chiusura e **alla scadenza** senza nessun intervento; il rifiutato resta fuori; i client non toccano l'interruttore; con le regole RLS attive il dato creato durante l'apertura non si perde.
- **Frontend (Vitest)**: stati del riquadro, conferme, errori, etichetta sulla linguetta, `useAccess` (compreso il ripiego).
