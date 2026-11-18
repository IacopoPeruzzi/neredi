// Risposte del modello registrate per i test: nessuna chiamata LLM reale.

/** Risposta ai-proxy nel formato Gemini-native che il client si aspetta. */
export function geminiResponse(
  text: string | Array<{ text: string; thought?: boolean }>,
  extra: { finishReason?: string; groundingChunks?: unknown[] } = {},
) {
  const parts = typeof text === "string" ? [{ text }] : text;
  return {
    candidates: [
      {
        content: { role: "model", parts },
        finishReason: extra.finishReason ?? "STOP",
        ...(extra.groundingChunks ? { groundingMetadata: { groundingChunks: extra.groundingChunks } } : {}),
      },
    ],
  };
}

/** Chunk restituiti da rag-search. */
export function ragChunks(...chunks: Array<{ documentName: string; content: string; documentId?: string; pageStart?: number; pageEnd?: number }>) {
  return { chunks, stats: { candidates_retrieved: chunks.length, reranked: true, final_returned: chunks.length } };
}
