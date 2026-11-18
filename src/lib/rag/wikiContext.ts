// Fase 6b: testo del blocco «wiki di riferimento» che la chat aggiunge al contesto. Una sola definizione, usata dalla chat e dalla prova
// locale (scripts/wiki-index/prova-chat.ts), così la prova vede esattamente ciò che vedrebbe il modello in produzione.

export interface WikiChunkLike {
  articleTitle?: string;
  content?: string;
}

/** Messaggio di contesto con i chunk della wiki, o null se non ce ne sono. Il titolo tra parentesi è quello della libreria (citazioni esistenti). */
export function buildWikiContextMessage(chunks: WikiChunkLike[] | null | undefined): string | null {
  const body = (chunks ?? [])
    .filter((w) => w?.content)
    .map((w) => `[${w.articleTitle || "Wiki"}]\n${w.content}`)
    .join("\n\n---\n\n");
  if (!body) return null;
  return `[RIFERIMENTI DALLA WIKI DI LIBRERIA] (letteratura e linee guida generali, NON dati di questo paziente):\n${body}\n\nUsali solo come riferimento di conoscenza se pertinenti; non attribuirli al paziente.`;
}
