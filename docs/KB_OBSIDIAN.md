# Knowledge Base NeReDi MSK su Obsidian

La cartella `wiki/` di questo repository è il **vault Obsidian** della Knowledge Base: si apre con «Apri cartella come vault» e si scrive lì. La configurazione di Obsidian sta in `wiki/.obsidian/`.

## Stato attuale

Dopo la copia da DiDi restano solo gli articoli di metodologia (`diagnostic-reasoning`, `diagnostic-reasoning-strategies`, `cognitive-biases-diagnostic-reasoning`, `cognitive_bias`) e `index.md`. Sono testi generici di ragionamento clinico e di bias, in inglese, presi da DiDi: servono come punto di partenza finché non c'è il «Documento bias» di NeReDi, che li sostituisce. Gli articoli di medicina generale di DiDi (cardiologia, oncologia, ecc.) sono stati rimossi dalla copia e restano nella storia Git (commit di baseline) e nel repository di DiDi.

## Regole dell'indice RAG (ereditate da DiDi, verificate sul codice)

- **Cartella piatta.** `scripts/wiki-index/build.ts` legge solo i file `.md` e `.txt` direttamente dentro `wiki/`: le sottocartelle non vengono indicizzate. Per ora niente cartelle per categoria.
- **Il nome del file è il titolo.** L'id è `wiki-<nome-file>` e il titolo mostrato nelle citazioni è il nome file senza estensione, con i trattini sostituiti da spazi e in maiuscolo (`shoulder-impingement.md` → `SHOULDER IMPINGEMENT`). Il modello cita `[TITOLO ARTICOLO]` esattamente così: scegli nomi file descrittivi e stabili, in minuscolo con trattini, e non rinominarli dopo la pubblicazione.
- **`index.md` non viene indicizzato** (è solo navigazione). Ogni altro `.md` in `wiki/` sì: non metterci appunti di lavoro, bozze o template.
- **Chunking per intestazioni** (`scripts/wiki-index/chunk.ts`): un chunk è una o più sezioni consecutive fino a circa 1800 caratteri, con titolo e percorso delle intestazioni anteposti. Usa intestazioni `##`/`###` chiare e sezioni autosufficienti.
- **Collegamenti:** `[[nome-file]]` (anche `[testo](nome-file.md)`) formano il grafo della libreria nell'app.
- **La riga «Sources» non è una fonte citabile:** il prompt vieta al modello di citarla come se fosse un documento. Le fonti bibliografiche vanno nel testo dell'articolo, non solo nell'intestazione.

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

- Non eseguire `scripts/seed-wiki.ts` né `scripts/reembed-chunks.ts`: usano la service role. L'importazione nel database è rimandata (il database di NeReDi non è ancora stato creato).
- `scripts/wiki-index/build.ts --dry` serve solo a contare articoli e chunk (nessuna rete, nessuna chiave); la versione completa richiede una chiave Gemini e va concordata prima.
- Nessun dato clinico reale di pazienti negli articoli.

## Da adattare più avanti

- `src/hooks/useWiki.ts` (`getCategory`) raggruppa i nodi del grafo per categorie di medicina generale (cardiologia, oncologia, ecc.): vanno sostituite con categorie muscoloscheletriche quando la KB ha contenuti.
- `scripts/wiki-index/compat.ts` fa riferimento a un articolo di DiDi (`migraine.md`) e al backend di produzione di DiDi: è uno script manuale, non fa parte di `npm test`, e non va usato per NeReDi senza adattarlo.
