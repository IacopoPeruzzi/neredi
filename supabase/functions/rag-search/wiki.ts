// Fase 6b: scelta dei chunk della wiki da mettere nel contesto della chat. Logica pura, senza Deno né rete: provata in wiki.test.ts.
// La ricerca (RPC match_wiki_chunks) restituisce i più vicini con la similarità coseno; qui si tengono solo quelli davvero pertinenti.
// ZERO risultati è un esito valido: meglio nessun contesto della wiki che uno fuori tema.

export interface WikiRow {
  source: string;
  article_id: string;
  article_title: string;
  chunk_index: number;
  content: string;
  similarity: number;
}

export interface WikiChunkOut {
  source: string;
  articleId: string;
  articleTitle: string;
  chunkIndex: number;
  content: string;
  similarity: number;
}

// Soglia calibrata il 15/10/2026 con scripts/wiki-index/calibra.ts su 1009 chunk: domande cliniche pertinenti → migliori chunk 0,70–0,77;
// domande fuori tema (ricetta, auto, geografia) → massimo 0,51; chunk «stesso argomento ma non la risposta» → 0,60–0,68; due testi medici
// non correlati arrivano a ~0,67. Con 0,70 entra solo ciò che risponde. Da RIVEDERE con domande di chat reali (più lunghe delle prove).
// Si può cambiare senza ridistribuire il codice con il secret RAG_WIKI_MIN_SIMILARITY.
export const DEFAULT_MIN_SIMILARITY = 0.7;
export const WIKI_MAX_CHUNKS = 3;
// Un chunk tenuto fuori non deve poter gonfiare il contesto: tetto sul testo complessivo (≈ 3 chunk da 1800 caratteri).
export const WIKI_MAX_CHARS = 6000;

export function parseThreshold(raw: string | undefined | null): number {
  const n = Number(raw);
  return raw != null && raw !== "" && Number.isFinite(n) && n > 0 && n < 1 ? n : DEFAULT_MIN_SIMILARITY;
}

export function selectWikiChunks(rows: WikiRow[] | null | undefined, minSimilarity: number, max = WIKI_MAX_CHUNKS): WikiChunkOut[] {
  const out: WikiChunkOut[] = [];
  let chars = 0;
  const sorted = [...(rows ?? [])]
    .filter((r) => r && typeof r.content === "string" && r.content && Number.isFinite(r.similarity) && r.similarity >= minSimilarity)
    .sort((a, b) => b.similarity - a.similarity);
  for (const r of sorted) {
    if (out.length >= max || chars + r.content.length > WIKI_MAX_CHARS) break;
    chars += r.content.length;
    out.push({ source: r.source, articleId: r.article_id, articleTitle: r.article_title, chunkIndex: r.chunk_index, content: r.content, similarity: r.similarity });
  }
  return out;
}

// La ricerca wiki è opzionale: se non risponde entro `ms` si prosegue senza (la ricerca sui documenti del paziente non deve aspettarla).
export async function withTimeout<T>(p: PromiseLike<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error(`timeout ${ms} ms`)), ms); })]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const WIKI_TIMEOUT_MS = 4000;
