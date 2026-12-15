---
tipo: entita
categoria: strumento
aliases: []
fonti: ["[[Fonte - LLM Wiki (idea file)]]"]
aggiornato: 2026-12-02
tags: [strumenti/ricerca, ai/retrieval]
---

# qmd

Motore di ricerca locale per file markdown, consigliato quando l'[[LLM Wiki]] cresce oltre ciò che un file indice può gestire ([[Fonte - LLM Wiki (idea file)]]). Repository: https://github.com/tobi/qmd

## Descrizione
- Ricerca ibrida BM25 + vettoriale con riordino dei risultati tramite LLM, tutto sul dispositivo ([[Fonte - LLM Wiki (idea file)]]).
- Offre sia una CLI (l'LLM può invocarla da shell) sia un server MCP (l'LLM può usarlo come strumento nativo) ([[Fonte - LLM Wiki (idea file)]]).
- In alternativa la fonte suggerisce uno script di ricerca semplice scritto con l'aiuto dell'LLM, quando se ne presenta il bisogno ([[Fonte - LLM Wiki (idea file)]]).

> [!info] In questo vault
> Per ora bastano `index.md` + `grep`. Valutarlo oltre circa 100 fonti (vedi `CLAUDE.md` §6).

## Relazioni
- [[RAG]]: usa tecniche di recupero simili, ma come supporto alla navigazione del wiki.
- [[Obsidian]]: complementare, Obsidian per la lettura e qmd per la ricerca dell'agente.

## Nelle fonti
- [[Fonte - LLM Wiki (idea file)]]: sezione "Optional: CLI tools".
