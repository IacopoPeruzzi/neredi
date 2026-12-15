---
tipo: fonte
titolo: "LLM Wiki — A pattern for building personal knowledge bases using LLMs"
autore: "non indicato"
formato: nota
livello_evidenza: "non applicabile (idea file)"
data_pubblicazione: sconosciuta
data_acquisizione: 2026-12-02
raw: "raw/2026-12-02-llm-wiki-idea-file.md"
url: ""
tags: [ai/llm, metodo/pkm]
---

# Fonte - LLM Wiki (idea file)

> [!info] Scheda
> Autore non indicato · "idea file" pensato per essere incollato in un agente LLM · data sconosciuta · file grezzo: [[2026-12-02-llm-wiki-idea-file]]

> [!note] Contesto aggiuntivo
> Il testo circola come "idea file" di Andrej Karpathy (conoscenza di Claude, da verificare). Nella fonte l'autore non compare.

## In sintesi
Il documento propone un pattern per basi di conoscenza personali: invece di recuperare frammenti dai documenti a ogni domanda (come fa il [[RAG]]), un agente LLM **costruisce e mantiene un wiki persistente** di file markdown interconnessi, che si arricchisce con ogni fonte e ogni domanda. È la fonte fondativa di questo vault: descrive il metodo che il vault stesso applica (vedi [[LLM Wiki]]).

## Punti chiave
- **Il limite del RAG**: l'LLM "riscopre" la conoscenza da zero a ogni domanda; non si accumula nulla. Esempi citati: NotebookLM, upload di file su ChatGPT. (§ The core idea)
- **La conoscenza si compila una volta e poi si mantiene**: a ogni nuova fonte l'LLM aggiorna pagine di entità, sintesi tematiche, segnala contraddizioni. Il wiki è un "artefatto persistente e cumulativo". (§ The core idea)
- **Divisione del lavoro**: l'umano cura le fonti, esplora e fa domande; l'LLM fa riassunti, collegamenti, archiviazione e contabilità. (§ The core idea, § Why this works)
- **Metafora**: [[Obsidian]] è l'IDE, l'LLM è il programmatore, il wiki è il codebase. (§ The core idea)
- **Tre livelli**: fonti grezze immutabili → wiki scritto dall'LLM → schema (es. CLAUDE.md) che rende l'LLM un manutentore disciplinato. (§ Architecture)
- **Tre operazioni**: *ingest* (una fonte può toccare 10–15 pagine), *query* (le buone risposte tornano nel wiki come nuove pagine), *lint* (controllo periodico di salute). (§ Operations)
- **Due file speciali**: `index.md` (catalogo per contenuto, letto per primo a ogni query; regge fino a ~100 fonti / centinaia di pagine senza infrastruttura a embedding) e `log.md` (cronologico, append-only, con prefisso fisso interrogabile via `grep`). (§ Indexing and logging)
- **Strumenti opzionali**: un motore di ricerca locale come [[qmd]] quando il wiki cresce; plugin di Obsidian (Web Clipper, Dataview, Marp); git per la cronologia. (§ Optional: CLI tools, § Tips and tricks)
- **Perché funziona**: i wiki umani muoiono perché il costo di manutenzione cresce più del valore; per un LLM quel costo è quasi zero. (§ Why this works)
- **Antenato ideale**: il [[Memex]] di [[Vannevar Bush]] (1945), privato e curato, con "sentieri associativi" tra documenti; il problema irrisolto era chi facesse la manutenzione. (§ Why this works)

## Entità e concetti toccati
- [[LLM Wiki]] — il pattern descritto, concetto centrale.
- [[RAG]] — l'approccio a cui il pattern si contrappone.
- [[Memex]] — il precedente storico e concettuale.
- [[Vannevar Bush]] — ideatore del Memex.
- [[Obsidian]] — interfaccia di lettura e navigazione consigliata.
- [[qmd]] — motore di ricerca locale per markdown, opzionale.

## Citazioni notevoli
> "The knowledge is compiled once and then kept current, not re-derived on every query."

## Connessioni e tensioni
- È la prima fonte del vault: non ci sono ancora conferme o contraddizioni.
- Il documento si dichiara volutamente astratto: lascia all'agente e all'utente la scelta di struttura, convenzioni e strumenti. Le scelte concrete di questo vault sono in `CLAUDE.md`.

## Domande aperte
- Oltre quale dimensione `index.md` + `grep` smettono di bastare, in pratica? (la fonte indica ~100 fonti)
- Quanto conviene l'ingest guidato, una fonte alla volta, rispetto all'ingest in batch, e per quali tipi di fonte?
- Ci sono resoconti di altre persone che hanno usato il pattern a lungo termine? Sono fonti da cercare.
