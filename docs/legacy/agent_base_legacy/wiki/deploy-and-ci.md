# Deploy & CI

## CI (GitHub Actions)

File: `.github/workflows/ci.yml` (identico su entrambi i repo). Su ogni push/PR a `main`,
due job in parallelo (dal 29/09/2026):

```
typecheck-and-build:  npm ci → npx tsc --noEmit → npm run build → test -d dist
unit-test:            npm ci → npm run test:coverage   (fallisce sotto le soglie di coverage)
```

Runner `ubuntu-latest`, Node 24. Dettagli sui test, sulle soglie e sulle trappole in
[`testing.md`](testing.md).

⚠️ `main` **non è protetto**: sul piano Free di GitHub, con repo privati, non esistono né
branch protection né rulesets. La CI segnala ma non blocca: non mergiare a rosso.

### La trappola `npm ci` (lezione 07/07/2026)

`npm ci` è **strict**: lockfile e `package.json` devono essere perfettamente in sync,
inclusi i rami di dipendenze **opzionali/platform-specific** che localmente magari non
installi nemmeno. Sintomo classico: typecheck locale verde, CI rossa su
"Install dependencies" con `Missing <pkg> from lock file`.

Caso reale: il lockfile (generato su altra piattaforma) referenziava `@emnapi/core` e
`@emnapi/runtime` come bundleDependencies di `@tailwindcss/oxide-wasm32-wasi` senza i
nodi risolti. Fix e procedura di verifica:

```bash
rm package-lock.json && npm install          # rigenera da zero
# verifica IDENTICA all'ambiente CI:
mkdir /tmp/ci-test && cp package*.json /tmp/ci-test/
docker run --rm -v /tmp/ci-test:/app -w /app node:24 npm ci
```

Regole:
- Tocchi `package.json` → rigenera il lockfile e testa `npm ci` (meglio se in container).
- Il lockfile va tenuto **identico sui due repo** (copia, non rigenerazione doppia).
- CI rossa: leggi il log (`gh run view <id> --log-failed`), non tirare a indovinare.
  Spesso muore prima di arrivare a tsc.

```bash
gh run list --repo unisi-lab305/didi-lovable-1 --limit 3
gh run list --repo unisi-lab305/didi-lovable-2 --limit 3
```

## Deploy frontend (Lovable)

Entrambe le app sono ospitate e pubblicate su Lovable. Il repo GitHub è la sorgente;
il deploy/publish si gestisce dalla piattaforma Lovable (non c'è pipeline di deploy in
questo repo). Storia: l'app era su Cloudflare Pages ("DiDi Cloudflare Next"), poi
migrata a Lovable.

## Deploy edge functions (Supabase esterno)

```bash
supabase functions deploy <nome>      # una alla volta, dal repo
supabase db push                      # migrations
```

Attenzione:
- Modifiche a `index-document` (chunking/embedding) richiedono la **ri-indicizzazione**
  dei documenti esistenti (script `scripts/reembed-chunks.ts` per i re-embed).
- `ai-proxy` ha l'allowlist dei modelli: se aggiungi un modello lato client, aggiorna
  anche lì.
- Le funzioni sono sul progetto **esterno**, non su Lovable Cloud (tranne `llm-gateway`,
  che vive su Lovable Cloud).

## Build locale

```bash
npm run dev          # Vite dev server
npm run build        # produzione (bundle ~2.4MB raw / ~760KB gzip il chunk principale)
npm run preview      # serve dist/ su :4173
```

Il warning "chunks larger than 500 kB" è noto (candidato storico: code-splitting; già
fatto per AdminPage e WikiForceGraph).

## Verifica visiva headless (per fix UI)

```bash
chromium --headless --disable-gpu --no-sandbox \
  --screenshot=out.png --window-size=1000,700 "file://$PWD/test.html"
```

⚠️ Chromium è uno snap con AppArmor: può scrivere solo sotto `~/` (non in /tmp o
scratchpad). La chat dell'app è dietro login: per i fix di layout conviene una pagina
HTML isolata che riproduce la struttura DOM/CSS (pattern usato per il fix composer).
