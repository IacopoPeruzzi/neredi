---
tipo: concetto
aliases: [Retrieval-Augmented Generation, retrieval augmented generation]
fonti: ["[[Fonte - LLM Wiki (idea file)]]"]
aggiornato: 2026-12-02
tags: [ai/llm, ai/retrieval]
---

# RAG

*Retrieval-Augmented Generation*: approccio in cui l'LLM, al momento della domanda, recupera i frammenti rilevanti da una collezione di documenti e genera la risposta a partire da essi ([[Fonte - LLM Wiki (idea file)]]).

## Descrizione
- Funziona, ma l'LLM "riscopre" la conoscenza da zero a ogni domanda e non accumula nulla. Una domanda che richiede di combinare cinque documenti costringe ogni volta a ritrovare e ricomporre i pezzi ([[Fonte - LLM Wiki (idea file)]]).
- Esempi citati di sistemi che funzionano così: NotebookLM, l'upload di file su ChatGPT, la maggior parte dei sistemi RAG ([[Fonte - LLM Wiki (idea file)]]).
- Secondo la fonte, a scala moderata (~100 fonti) un semplice file indice letto dall'LLM evita di dover costruire un'infrastruttura RAG basata su embedding ([[Fonte - LLM Wiki (idea file)]]).

> [!note] Contesto aggiuntivo
> I sistemi RAG tipici dividono i documenti in frammenti (*chunk*), li trasformano in vettori (*embedding*) e recuperano quelli più simili alla domanda (conoscenza di Claude, da verificare).

## Relazioni
- [[LLM Wiki]]: alternativa che sostituisce il recupero a ogni domanda con una conoscenza compilata e mantenuta.
- [[qmd]]: usa tecniche di recupero (BM25 + vettori) come strumento *dentro* un LLM Wiki, non al posto del wiki.

## Nelle fonti
- [[Fonte - LLM Wiki (idea file)]]: il RAG come termine di confronto negativo.
