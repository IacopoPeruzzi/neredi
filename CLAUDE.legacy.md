# DiDi Lovable — istruzioni per coding agent

DiDi (Diagnostic Dialogue) è una SPA React/TS per medici e avvocati: un partner di
ragionamento clinico/legale basato su AI (Gemini), con gestione pazienti, documenti
(Drive + OCR + RAG) e chat con citazioni cliccabili.

**Documentazione completa in [`agent_base/`](agent_base/README.md) — leggila prima di task non banali.**

## Regola d'oro: due repo gemelli

Questa cartella contiene **due copie dello stesso progetto**, ciascuna col proprio repo git
(remote `lab`, branch `main`):

| Cartella | Repo GitHub | Ruolo |
|---|---|---|
| `didi-lovable-1/` | `unisi-lab305/didi-lovable-1` | App principale: **solo il prompt agentic**, niente arena |
| `didi-lovable-2/` | `unisi-lab305/didi-lovable-2` | Banco di prova: **arena a 2 bracci**, `attuale` vs `prof_agentic` |

**OGNI modifica al codice va replicata su entrambi**, TRANNE i file elencati sotto.
Workflow: modifica su `didi-lovable-1`, verifica, copia i file toccati su `didi-lovable-2`,
poi commit+push su entrambi.

### ⚠️ Divergenza voluta (dal 10/07/2026)

Dopo la chiusura del confronto A/B ha vinto il prompt "Agentic" del Prof. Rizzo
(9 voti, segnale debole — vedi [`agent_base/arena-esito-e-prompt.md`](agent_base/arena-esito-e-prompt.md)).
I due repo **non sono più identici**, e non vanno riallineati:

| File | `didi-lovable-1` | `didi-lovable-2` |
|---|---|---|
| `src/lib/ai/prompts.ts` | medico = agentic + appendice + persona | medico = prompt "attuale" originale |
| `src/config/agenticPrompt.ts` | presente | assente |
| `src/config/arenaPrompts.ts` | assente | presente (solo agentic) |
| `src/lib/arena/` | **rimossa** | presente (2 bracci) |
| `src/App.tsx`, `src/hooks/useChat.ts`, `src/types/chat.ts`, `src/config/constants.ts` | senza arena | con arena |
| UI (`src/components/`, `App.tsx`) | redesign: componenti estratti, niente dark mode | pre-redesign, `App.tsx` monolitico (#25) |
| Test dei componenti, soglie di coverage (`vite.config.ts`) | presenti, soglie più alte | assenti, soglie più basse |

Tutto il resto (pipeline PDF/OCR, citazioni, documenti, edge function, `scripts/`) resta
**identico e va replicato**. Verifica mirata:

```bash
diff -q -r didi-lovable-1/src/lib/pdf didi-lovable-2/src/lib/pdf
diff -q -r didi-lovable-1/supabase/functions didi-lovable-2/supabase/functions
```

Il braccio `prof_computational` è stato **ritirato** e rimosso da entrambi: il testo integrale
resta in `agent_base/arena-esito-e-prompt.md` e nella storia git. Non reintrodurlo.

## Comandi essenziali

```bash
cd didi-lovable-1            # si lavora sempre prima qui
npm run dev                  # dev server Vite
npx tsc --noEmit             # typecheck — SEMPRE prima di committare
npm test                     # test (Vitest) — SEMPRE prima di committare
npm run test:coverage        # come in CI: fallisce sotto le soglie di coverage
npm run build                # build produzione — SEMPRE prima di pushare
diff -q -r didi-lovable-1/src/lib/pdf didi-lovable-2/src/lib/pdf   # sync (dal parent)
```

⚠️ `diff -q -r .../src .../src` ora segnala differenze **attese**: vedi la tabella della
divergenza sopra prima di "correggerle".

## Vincoli inviolabili

- ❌ Mai pushare senza `tsc --noEmit` + `npm test` + `npm run build` verdi.
- ❌ Mai mergiare una PR con la CI rossa. `main` NON è protetto tecnicamente (piano Free,
  repo privati): è una regola, non un blocco. Mai abbassare le soglie di coverage; alzarle a
  mano quando una PR fa crescere la coverage (non salgono da sole).
- ❌ Mai test contro il backend vero o il gateway LLM di Lovable (consuma i crediti della
  produzione): tutto passa dal Supabase finto dei test. Vedi `agent_base/wiki/testing.md`.
- ❌ Mai modificare un solo repo: le modifiche vanno **sempre su entrambi**.
- ❌ Mai `SELECT *` nelle query Supabase (egress); mai colonne jsonb pesanti nel polling.
- ❌ Mai `as any` nel codice nuovo (eccezione documentata: boundary DB in `external.ts`).
- ❌ Mai rigenerare `src/integrations/supabase/types.ts` puntando a Lovable Cloud: i dati
  veri stanno sul Supabase **esterno** (vedi `agent_base/ARCHITECTURE.md`).
- ⚠️ Il CSS dell'app vive in **`index.html`** (tag `<style>`), non in file .css bundlati.
- ⚠️ `npm ci` in CI è strict: se tocchi `package.json`, rigenera il lockfile e testalo
  (vedi `agent_base/wiki/deploy-and-ci.md`).

## Dove sta cosa (mappa rapida)

- `src/App.tsx` (~3450 righe) — shell, phase router e molti componenti inline.
- `src/hooks/` — 8 hook (auth, chat, documenti, pazienti/sessioni, wiki, settings, UI, profilo).
- `src/lib/chat/citations.ts` — pipeline citazioni cliccabili (fragile: leggi `agent_base/wiki/citations.md`).
- `src/lib/pdf/` — estrazione/OCR/analisi documenti.
- `supabase/functions/` — 13 edge function Deno (ai-proxy, rag-search, drive-*, index-document, llm-gateway…).
- `didi-lovable-1/agent_base/HISTORY.md` — **archivio storico completo** (57 sezioni): la
  cronologia dettagliata di ogni sessione di sviluppo passata.

## Tracking (obbligatorio)

I progressi si tracciano sul GitHub Project "Heart":
https://github.com/users/Gaia-Cecchi/projects/2

**Ogni task fa parte del "done" solo quando è riflesso sul board**: item nuovo (o status
aggiornato se esiste già), commit citati nel body, Status/Priority coerenti. Vale per
fix, feature, lavoro infrastrutturale e decisioni rilevanti. A fine sessione aggiorna
anche `agent_base/WORKLOG.md`.
