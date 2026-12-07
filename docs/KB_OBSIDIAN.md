# Knowledge Base NeReDi MSK su Obsidian

La cartella `wiki/` di questo repository è il **vault Obsidian** della Knowledge Base: si apre con «Apri cartella come vault» e si scrive lì. La configurazione di Obsidian sta in `wiki/.obsidian/`.

## Stato attuale

La Knowledge Base di NeReDi è il vault **`wiki_neredi`** (cartella accanto a questo repository, curata con il flusso «LLM Wiki» descritto nel suo `CLAUDE.md`):
condizioni, regioni anatomiche, concetti e pagine-fonte di fisioterapia muscoloscheletrica, in italiano. Questa cartella `wiki/` contiene ancora gli articoli di metodologia
ereditati da DiDi (`diagnostic-reasoning`, `diagnostic-reasoning-strategies`, `cognitive-biases-diagnostic-reasoning`, `cognitive_bias`) e `index.md`, in inglese,
finché non c'è il «Documento bias» di NeReDi. Le due cartelle confluiscono nella stessa libreria e nello stesso indice RAG.

## Sorgenti e regole dell'indice RAG (verificate sul codice)

- **Due sorgenti, un solo elenco** (`scripts/wiki-index/paths.ts`, `source.ts`): il vault di NeReDi `wiki_neredi/wiki` accanto al repository
  (schema del vault nel suo `CLAUDE.md`: sottocartelle `condizioni/`, `regioni/`, `concetti/`, `fonti/`, `entita/`, `sintesi/`) e questa cartella `wiki/`.
  Dal vault entrano **solo le pagine con il tag `fisioterapia`** nel frontmatter: restano fuori le pagine sul metodo (LLM Wiki, Memex, Obsidian…) e `panoramica.md`.
- **Regole uniche** in `src/lib/wiki/kb.ts`, usate da libreria (`seed-wiki.ts`), indice RAG (`build.ts`) e grafo (`useWiki.ts`):
  - id = `wiki-` + nome del file normalizzato (minuscolo, senza accenti, trattini): `Sindrome del piriforme.md` → `wiki-sindrome-del-piriforme`. Lo stesso per i bersagli dei `[[link]]`.
  - titolo (libreria e citazioni `[Titolo]` in chat) = nome della pagina così com'è; per i nomi `in-minuscolo-con-trattini` resta la regola di DiDi (`shoulder-impingement` → `SHOULDER IMPINGEMENT`).
    Non rinominare le pagine dopo la pubblicazione.
  - categoria = cartella del vault (Condizioni, Regioni, Concetti, Fonti, Entità, Sintesi); questa cartella `wiki/` = Metodologia.
  - due pagine con lo stesso id (anche fra le due sorgenti) fermano build e seed.
- **Testo per il RAG:** frontmatter tolto; `[[Pagina|testo]]` → testo, `[[Pagina]]` → Pagina (le citazioni delle fonti come `([[Fonte - …]])` restano leggibili);
  callout `> [!warning] Contraddizione` → `> **Contraddizione:**`. In libreria l'articolo resta con i `[[link]]`, che formano il grafo.
- **`index.md` non viene indicizzato** (è solo navigazione). Ogni altro `.md` delle sorgenti sì: niente appunti di lavoro, bozze o template.
- **Chunking per intestazioni** (`scripts/wiki-index/chunk.ts`): un chunk è una o più sezioni consecutive fino a circa 1800 caratteri, con titolo e percorso delle intestazioni anteposti. Usa intestazioni `##`/`###` chiare e sezioni autosufficienti.
- **La riga «Sources» non è una fonte citabile:** il prompt vieta al modello di citarla come se fosse un documento. Le fonti bibliografiche vanno nel testo dell'articolo.

## Modello di articolo

```markdown
# Titolo dell'articolo

**Summary**: una o due frasi: cosa copre l'articolo e per quali decisioni cliniche serve.

**Sources**: riferimenti bibliografici o documenti di origine

**Last updated**: AAAA-MM-GG

---

## Presentazione clinica
## Meccanismo e fattori in gioco
## Diagnosi differenziale
## Test e cluster utili (con accuratezza diagnostica, se nota)
## Red flags e yellow flags
## Imaging: cosa conferma e cosa no
## Falsificazione: quale segno o test smentirebbe l'ipotesi

## Link correlati
- [[altro-articolo]]
```

## Cosa NON fare (regole del repository)

- Non eseguire `scripts/seed-wiki.ts --apply`, `publish.ts --apply` né `scripts/reembed-chunks.ts`: usano la service role e li lancia la responsabile.
- `scripts/wiki-index/build.ts --dry` serve solo a contare articoli e chunk (nessuna rete); la versione completa richiede il modello locale acceso.
- Nessun dato clinico reale di pazienti negli articoli.
