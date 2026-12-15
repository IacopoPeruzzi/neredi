---
tipo: entita
categoria: strumento
aliases: []
fonti: ["[[Fonte - LLM Wiki (idea file)]]"]
aggiornato: 2026-12-02
tags: [strumenti/pkm]
---

# Obsidian

Editor di note markdown usato come interfaccia di lettura e navigazione dell'[[LLM Wiki]]: "Obsidian è l'IDE, l'LLM è il programmatore, il wiki è il codebase" ([[Fonte - LLM Wiki (idea file)]]).

## Descrizione
- Flusso consigliato: agente LLM da una parte, Obsidian dall'altra. L'utente segue in tempo reale le modifiche, i link e la vista a grafo ([[Fonte - LLM Wiki (idea file)]]).
- La **vista a grafo** è il modo migliore per vedere la forma del wiki: cosa è collegato, quali pagine sono hub, quali sono orfane ([[Fonte - LLM Wiki (idea file)]]).

### Plugin ed estensioni citati
| Strumento | A cosa serve | Fonte |
|---|---|---|
| Obsidian Web Clipper | Estensione browser che converte articoli web in markdown, per alimentare le fonti grezze | [[Fonte - LLM Wiki (idea file)]] |
| Dataview | Query sul frontmatter YAML delle pagine per generare tabelle e liste dinamiche | [[Fonte - LLM Wiki (idea file)]] |
| Marp | Presentazioni in formato markdown generate dal contenuto del wiki | [[Fonte - LLM Wiki (idea file)]] |

### Immagini in locale
Impostare *Settings → Files and links → Attachment folder path* su una cartella fissa (es. `raw/assets/`) e associare un tasto rapido a "Download attachments for current file". Così l'LLM può vedere le immagini anche se gli URL originali smettono di funzionare. L'LLM legge prima il testo e poi le immagini separatamente ([[Fonte - LLM Wiki (idea file)]]).

> [!info] In questo vault
> La cartella allegati è già impostata su `raw/assets`.

## Relazioni
- [[LLM Wiki]]: ne è l'interfaccia di lettura.
- [[qmd]]: alternativa o complemento per la ricerca quando il wiki cresce.

## Nelle fonti
- [[Fonte - LLM Wiki (idea file)]]: flusso di lavoro, vista a grafo, plugin, gestione immagini.
