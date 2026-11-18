# Workflow di lavoro

## La regola dual-repo (la più importante)

`didi-lovable-1` e `didi-lovable-2` sono due repo git **indipendenti** (nessun repo al
livello parent) che devono restare **identici** finché la 2 non riceve i prompt del
Prof. Rizzo. Ogni task segue questo ciclo:

```bash
# 1. Lavora su didi-lovable-1
cd didi-lovable-1
# ... modifiche ...
npx tsc --noEmit && npm run build          # DEVONO essere verdi

# 2. Copia i file toccati su didi-lovable-2 (copia file espliciti, non rsync cieco)
cp src/App.tsx ../didi-lovable-2/src/App.tsx     # esempio
diff -q -r src ../didi-lovable-2/src              # verifica sync completo

# 3. Typecheck anche sulla 2
cd ../didi-lovable-2 && npx tsc --noEmit

# 4. Commit + push IDENTICI su entrambi (remote `lab`, branch `main`)
for p in didi-lovable-1 didi-lovable-2; do
  cd ../$p && git add <files> && git commit -m "..." && git push lab main
done
```

Se un file esiste solo in uno dei due (es. materiale di lavoro), documentalo nel
[`WORKLOG.md`](WORKLOG.md) — l'eccezione non detta diventa un bug di sync.

## Commit

- **Atomici**: un cambiamento logico = un commit. Stesso messaggio su entrambi i repo.
- Stile: imperativo, prima riga concisa, corpo con causa→fix quando non ovvio.
  Prefissi tipo `fix:`, `feat:`, `perf:`, `docs:` usati storicamente ma non obbligatori.
- ⚠️ **Apostrofi nel messaggio**: usare il pattern heredoc (`git commit -m "$(cat
  <<'EOF' … EOF)"`), che li gestisce in sicurezza. MAI apostrofi dentro `-m '...'`
  con single quote (lezione storica, HISTORY §11.1).
- Push: `git push lab main` (il remote si chiama `lab`, NON `origin`).

## Verifica prima del push (checklist)

1. `npx tsc --noEmit` verde su **entrambi** i repo.
2. `npm run build` verde (almeno sulla 1; la 2 è identica).
3. `diff -q -r didi-lovable-1/src didi-lovable-2/src` → nessuna differenza
   (+ `index.html`, `package.json`, `package-lock.json` se toccati).
4. Se hai toccato `package.json`: lockfile rigenerato e `npm ci` testato pulito
   (vedi [`wiki/deploy-and-ci.md`](wiki/deploy-and-ci.md)).
5. Per fix UI/layout: riproduci il bug PRIMA di fixarlo (pagina di test isolata +
   Chromium headless funziona bene; vedi LESSONS su come il fix "a intuito" del
   composer si è rivelato sbagliato).

## Dopo il push

- La CI (`.github/workflows/ci.yml`) gira su entrambi i repo: `npm ci` → `tsc` → `build`.
  Controlla che sia verde: `gh run list --repo unisi-lab305/didi-lovable-1 --limit 1`.
- Le email "Run failed" arrivano a Gaia: una CI rossa non è cosmetica, va sistemata.

## Deploy

- **Frontend**: hosting Lovable, entrambe le app già pubblicate. Il deploy si fa dalla
  piattaforma Lovable (non da qui).
- **Edge functions**: `supabase functions deploy <nome>` — ricordati che alcune modifiche
  (es. `index-document`) richiedono anche la **ri-indicizzazione** dei documenti esistenti.
- **Migrations**: `supabase db push` sul progetto esterno.

## Tracking e documentazione

- **GitHub Project "Heart" — SEMPRE, a ogni task** (fa parte della definizione di
  "finito", come il typecheck): https://github.com/users/Gaia-Cecchi/projects/2
  - task completato → item con Status **Done**, commit (coppia 1/2) citati nel body;
  - task avviato ma non finito → item **In progress** con cosa resta da fare;
  - se l'item esiste già, aggiorna quello (status/body) invece di crearne un duplicato.
- Fine sessione → aggiorna [`WORKLOG.md`](WORKLOG.md) (data, cosa, commit, aperto).
- Cambi di comportamento di un sottosistema → aggiorna il file `wiki/` pertinente.
- Bug costosi → distilla la lezione in [`LESSONS.md`](LESSONS.md).

## Regole di codice (le essenziali)

- Convenzioni del codice circostante; commenti in italiano come il resto del codice.
- Tipi espliciti, niente `as any` nuovo.
- Classi condizionali con `cn()` (`@/lib/utils/cn`), alias `@/` = `src/`.
- Supabase: import da `@/integrations/supabase/external` (MAI dallo shim legacy, MAI
  da `client.ts` per i dati).
- Query: colonne esplicite, jsonb pesanti solo on-demand.
- Gemini: `flash-lite` default; niente retry client-side (li fa `ai-proxy`).
