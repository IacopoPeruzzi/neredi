// Utilities per il chunking di testo (PDF, documenti) prima di passarlo al modello.

import { ANALYSIS_TEXT_CHUNK_CHARS } from "../../config";

// Spezza un testo lungo in chunk, cercando di tagliare a fine paragrafo/riga
// per non spezzare a metà una frase. Mantiene almeno il 55% del chunk
// effettivo (evita chunk quasi vuoti se l'ultima riga è troppo indietro).
export function splitTextIntoChunks(text: string, maxChars: number = ANALYSIS_TEXT_CHUNK_CHARS): string[] {
  const clean = (text || "").trim();
  if (!clean) return [""];
  if (clean.length <= maxChars) return [clean];
  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < clean.length) {
    let end = Math.min(cursor + maxChars, clean.length);
    if (end < clean.length) {
      const paragraphBreak = clean.lastIndexOf("\n\n", end);
      const lineBreak = clean.lastIndexOf("\n", end);
      const softBreak = Math.max(paragraphBreak, lineBreak);
      if (softBreak > cursor + Math.floor(maxChars * 0.55)) end = softBreak;
    }
    chunks.push(clean.slice(cursor, end).trim());
    cursor = end;
  }
  return chunks.filter(Boolean);
}
