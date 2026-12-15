---
tipo: concetto
aliases: [LLM wiki, wiki mantenuto da LLM, second brain LLM]
fonti: ["[[Fonte - LLM Wiki (idea file)]]"]
aggiornato: 2026-12-02
tags: [ai/llm, metodo/pkm]
---

# LLM Wiki

Pattern per basi di conoscenza personali in cui un agente LLM costruisce e mantiene in modo incrementale un wiki persistente di file markdown interconnessi, posto tra l'utente e le fonti grezze ([[Fonte - LLM Wiki (idea file)]]).

## Descrizione
A differenza del [[RAG]], che recupera frammenti dai documenti a ogni domanda, nell'LLM Wiki la conoscenza viene **integrata una volta** e poi mantenuta: a ogni nuova fonte l'LLM aggiorna pagine di entità e concetti, rivede le sintesi e segnala le contraddizioni ([[Fonte - LLM Wiki (idea file)]]). I collegamenti e le contraddizioni sono già presenti quando si fa una domanda, così il wiki cresce in valore nel tempo.

### Architettura a tre livelli
1. **Fonti grezze**: documenti curati dall'utente, immutabili, fonte di verità.
2. **Wiki**: pagine markdown scritte e possedute interamente dall'LLM.
3. **Schema**: un documento (es. `CLAUDE.md`) con struttura, convenzioni e flussi di lavoro, evoluto insieme all'utente.
([[Fonte - LLM Wiki (idea file)]])

### Operazioni
- **Ingest**: leggere una fonte, discuterla, scrivere un riassunto, aggiornare entità, concetti, indice e log. Una fonte può toccare 10–15 pagine.
- **Query**: rispondere partendo dall'indice, con citazioni. Le risposte valide si salvano come nuove pagine, così anche l'esplorazione si accumula.
- **Lint**: cercare contraddizioni, affermazioni superate, pagine orfane, concetti senza pagina, lacune.
([[Fonte - LLM Wiki (idea file)]])

### Perché funziona
La parte faticosa di un wiki non è leggere o pensare ma la "contabilità": aggiornare i collegamenti e mantenere la coerenza. Per un LLM questo costo è quasi nullo, quindi il wiki non viene abbandonato ([[Fonte - LLM Wiki (idea file)]]).

### Ambiti d'uso citati
Vita personale (obiettivi, salute, diario), ricerca su un tema per mesi, wiki di accompagnamento alla lettura di un libro, wiki aziendale alimentato da chat e riunioni, analisi competitiva, viaggi, corsi ([[Fonte - LLM Wiki (idea file)]]).

## Relazioni
- [[RAG]]: l'approccio alternativo a cui si contrappone.
- [[Memex]]: precedente concettuale. L'LLM risolve il problema della manutenzione, che il Memex lasciava aperto.
- [[Obsidian]]: interfaccia di lettura ("l'IDE").
- [[qmd]]: ricerca locale quando l'indice non basta più.

## Nelle fonti
- [[Fonte - LLM Wiki (idea file)]]: definizione del pattern, architettura, operazioni, consigli pratici.

## Applicazione in questo vault
Questo vault è un'istanza del pattern; le scelte concrete (cartelle, frontmatter, flussi) sono in `CLAUDE.md`. Stato e tesi complessiva del vault: [[panoramica]].

## Domande aperte
> [!question] Domanda aperta
> Come si comporta il pattern su scala grande (centinaia di fonti)? Quali sono i casi in cui fallisce?
