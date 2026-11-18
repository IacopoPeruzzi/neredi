# agent_base — documentazione per coding agent

> Base di conoscenza **cross-repo** per DiDi Lovable (le due app gemelle
> `didi-lovable-1` e `didi-lovable-2`). Qualunque agente — Claude, Copilot,
> DeepSeek, Qwen, Gemini, … — parte da qui.

## Ordine di lettura consigliato

1. **[`../CLAUDE.md`](../CLAUDE.md)** — regole d'oro e vincoli (2 minuti). Se leggi solo
   un file, leggi quello.
2. **[`OVERVIEW.md`](OVERVIEW.md)** — cos'è DiDi, chi lo usa, le due app, stato attuale.
3. **[`ARCHITECTURE.md`](ARCHITECTURE.md)** — stack, i **due** progetti Supabase, il
   percorso delle chiamate AI, modello dati.
4. **[`WORKFLOW.md`](WORKFLOW.md)** — come si lavora: regola dual-repo, commit, verifica, CI.
5. **[`LESSONS.md`](LESSONS.md)** — bug noti e lezioni apprese. Leggilo PRIMA di toccare
   aree calde (citazioni, layout chat, lockfile, parser multipart…).
6. **[`WORKLOG.md`](WORKLOG.md)** — diario delle sessioni di lavoro (dal 07/07/2026 in poi).

## Wiki tematica (`wiki/`)

Approfondimenti per sottosistema — da leggere quando tocchi quell'area:

| File | Quando leggerlo |
|---|---|
| [`wiki/chat-and-rag.md`](wiki/chat-and-rag.md) | Tocchi la chat, i prompt, le personas, il retrieval RAG |
| [`wiki/documents-pipeline.md`](wiki/documents-pipeline.md) | Tocchi upload, analisi, OCR, validazione, indicizzazione |
| [`wiki/citations.md`](wiki/citations.md) | Tocchi le citazioni cliccabili (area fragile, molti fix storici) |
| [`wiki/drive-integration.md`](wiki/drive-integration.md) | Tocchi Google Drive (upload/download/delete, lazy base64) |
| [`wiki/database.md`](wiki/database.md) | Tocchi tabelle, query, RLS, o ti serve capire l'egress |
| [`wiki/deploy-and-ci.md`](wiki/deploy-and-ci.md) | Tocchi CI, lockfile, deploy Lovable o edge functions |
| [`wiki/testing.md`](wiki/testing.md) | Scrivi o correggi test, tocchi la CI o le soglie di coverage |

## Rapporto con gli `agent_base/` interni ai repo

Dentro `didi-lovable-1/agent_base/` (e la copia in `-2`) vivono i documenti storici del
progetto, in particolare **`HISTORY.md`** (~2100 righe, 57 sezioni): la cronologia
dettagliata di ogni sessione di sviluppo da giugno 2026. **Non è stata migrata qui**: resta
la fonte per il "perché" delle decisioni passate. Questa cartella invece è la vista
**corrente e sintetica**: se i due divergono su un fatto, fa fede il codice, poi questa
cartella, poi HISTORY.

## Regole di manutenzione

- Aggiorna **il GitHub Project "Heart"** a ogni task (non a fine sessione: a ogni task) —
  vedi la sezione Tracking di [`WORKFLOW.md`](WORKFLOW.md).
- Aggiorna **`WORKLOG.md`** a fine sessione (data, cosa, commit, cosa resta aperto).
- Aggiorna il file wiki pertinente quando cambi il comportamento di un sottosistema.
- Aggiorna **`LESSONS.md`** quando un bug ti ha fatto perdere più di mezz'ora: la lezione
  vale più del fix.
- Le modifiche a questa cartella NON vanno replicate nei repo (è fuori da entrambi e
  non è versionata su GitHub — vive solo sul disco locale).
