// Logica pura dell'indicizzazione RAG (T5.12): senza Deno né rete, con le dipendenze iniettate, per poterla provare offline (core.test.ts).
// index.ts la collega a Supabase e alle altre Edge Function.
import { buildPageIndex, pageForPos } from "./pages.ts";

// Chunking: blocchi di ~1200 caratteri con overlap di 150, su confini di frase quando possibile. Valori conservativi per l'embedding
// e per non generare troppi chunk per documenti lunghi (costo embed/egress).
export const CHUNK_CHARS = 1200;
export const CHUNK_OVERLAP = 150;
export const MAX_CHUNKS = 200; // tetto di sicurezza per documenti molto lunghi
export const CONTEXT_BATCH = 20; // chunk per chiamata a `contextualize` (accetta fino a 100; più chunk = meno rinvii del documento)
export const EMBED_BATCH = 100; // `embed` rifiuta oltre 100 input per chiamata
export const CONTEXT_DOC_CHARS = 60000; // porzione del documento data a `contextualize` come contesto
// Oltre questo tempo si smette di contestualizzare e i chunk rimasti vanno senza prefisso: meglio un indice un po' meno ricco che una
// funzione uccisa dal timeout della piattaforma, che non lascerebbe indicizzato nulla.
// ponytail: budget fisso di 90 s per i contesti (non legge il timeout reale della funzione), upgrade: abbassarlo se il piano ha un timeout più corto o per documenti oltre 200 chunk.
export const CONTEXT_BUDGET_MS = 90_000;

// Spezza il testo (già pulito) in chunk con overlap, preferendo i confini di frase/paragrafo.
export function chunkText(clean: string): Array<{ content: string; charStart: number; charEnd: number }> {
  if (!clean) return [];
  const chunks: Array<{ content: string; charStart: number; charEnd: number }> = [];
  let start = 0;
  while (start < clean.length && chunks.length < MAX_CHUNKS) {
    let end = Math.min(start + CHUNK_CHARS, clean.length);
    if (end < clean.length) {
      // Cerca un confine "pulito" (fine frase o newline) entro gli ultimi 300 char.
      const window = clean.slice(Math.max(start, end - 300), end);
      const lastBreak = Math.max(
        window.lastIndexOf(". "),
        window.lastIndexOf(".\n"),
        window.lastIndexOf("\n\n"),
        window.lastIndexOf("\n"),
      );
      if (lastBreak > 0) end = Math.max(start, end - 300) + lastBreak + 1;
    }
    const content = clean.slice(start, end).trim();
    if (content) chunks.push({ content, charStart: start, charEnd: end });
    if (end >= clean.length) break;
    start = Math.max(end - CHUNK_OVERLAP, start + 1);
  }
  return chunks;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout dopo ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export class IndexError extends Error {
  constructor(readonly code: "forbidden" | "embed" | "write", message: string) {
    super(message);
  }
}

export interface IndexDeps {
  /** Proprietario del paziente (null = non esiste). */
  patientOwner(patientId: string): Promise<string | null>;
  /** Quanti chunk ha GIÀ il documento (0 = nessuno). Lancia se la lettura fallisce. */
  previousCount(documentId: string): Promise<number>;
  /** Contesto di un gruppo di chunk (lancia se la chiamata fallisce). */
  contextualize(documentName: string, documentText: string, chunks: string[]): Promise<string[]>;
  /** Embedding di al massimo EMBED_BATCH testi (lancia se fallisce). */
  embed(inputs: string[]): Promise<number[][]>;
  /** Scrive TUTTE le righe in un'unica operazione atomica che sostituisce quelle con lo stesso (document_id, chunk_index). Ritorna il messaggio d'errore. */
  upsertChunks(rows: ChunkRow[]): Promise<string | null>;
  /** Toglie i chunk del documento con chunk_index >= fromIndex (la coda della versione precedente). Ritorna il messaggio d'errore. */
  deleteTail(documentId: string, userId: string, fromIndex: number): Promise<string | null>;
  /** Orologio monotono in millisecondi. */
  now(): number;
  /** Tempo massimo per i contesti (predefinito CONTEXT_BUDGET_MS); i test lo abbassano. */
  contextBudgetMs?: number;
  log?(msg: string): void;
}

export interface ChunkRow {
  document_id: string;
  patient_id: string;
  user_id: string;
  chunk_index: number;
  char_start: number;
  char_end: number;
  page_start: number | null;
  page_end: number | null;
  content: string;
  context_prefix: string;
  content_with_context: string;
  embedding: number[];
  document_name: string;
  document_type: string | null;
}

export interface IndexParams {
  userId: string;
  documentId: string;
  patientId: string;
  documentName: string;
  documentType: string | null;
  text: string;
}

export type IndexResult = { chunks: number; indexedUntil?: number; totalChars?: number; note?: string };

/**
 * Indicizza un documento SENZA mai lasciarlo senza indice a metà: tutto il lavoro lungo (contesti ed embedding) si fa in memoria; solo
 * alla fine i chunk nuovi sostituiscono quelli vecchi in un'unica scrittura (stesso `document_id` + `chunk_index`) e poi si toglie la coda
 * della versione precedente. Se qualcosa fallisce prima della scrittura, l'indice precedente resta intatto.
 */
// ponytail: due indicizzazioni concorrenti dello stesso documento che si ACCORCIA possono troncarsi a vicenda (la coda si toglie con una richiesta separata), upgrade: una funzione SQL con advisory lock per documento (Fase 7, richiede una migrazione).
export async function indexDocument(deps: IndexDeps, p: IndexParams): Promise<IndexResult> {
  const log = deps.log ?? (() => {});
  // Proprietà: il paziente è dell'utente. I chunk di un ALTRO utente non si possono né leggere né sovrascrivere: le scritture passano dal
  // JWT del chiamante, quindi la RLS (`auth.uid() = user_id`) li rifiuta al momento della scrittura anche se due richieste si incrociano.
  if ((await deps.patientOwner(p.patientId)) !== p.userId) throw new IndexError("forbidden", "Paziente non trovato o non accessibile.");

  // Letto PRIMA della scrittura: serve a sapere se la versione precedente era più lunga (e ha quindi una coda da togliere).
  const previousCount = await deps.previousCount(p.documentId);

  // Il testo si pulisce UNA volta: la stessa stringa alimenta chunking e indice pagine, così gli offset coincidono con i marcatori.
  const clean = p.text.replace(/\r\n/g, "\n").trim();
  const chunks = chunkText(clean);
  if (chunks.length === 0) return { chunks: 0 };
  const pageMarkers = buildPageIndex(clean);

  // Contextual Retrieval a gruppi in sequenza (niente raffiche di richieste). Un gruppo che fallisce non blocca gli altri.
  const started = deps.now();
  const budget = deps.contextBudgetMs ?? CONTEXT_BUDGET_MS;
  const docContext = p.text.slice(0, CONTEXT_DOC_CHARS);
  const contexts: string[] = [];
  let outOfTime = false;
  for (let i = 0; i < chunks.length; i += CONTEXT_BATCH) {
    const batch = chunks.slice(i, i + CONTEXT_BATCH).map((c) => c.content);
    if (outOfTime || deps.now() - started > budget) {
      if (!outOfTime) log(`[index-document] tempo per i contesti esaurito al chunk ${i}/${chunks.length}: il resto senza prefisso`);
      outOfTime = true;
      contexts.push(...batch.map(() => ""));
      continue;
    }
    try {
      // Anche una chiamata GIÀ in corso rispetta il tempo residuo: se non risponde in tempo si passa avanti senza il suo contesto.
      const got = await withTimeout(deps.contextualize(p.documentName, docContext, batch), Math.max(1, budget - (deps.now() - started)));
      contexts.push(...batch.map((_, j) => String(got[j] ?? "").trim()));
    } catch (e) {
      log(`[index-document] contextualize fallito sul gruppo ${i / CONTEXT_BATCH + 1}: ${(e as Error).message?.slice(0, 200)}`);
      contexts.push(...batch.map(() => ""));
    }
  }

  const contentWithContext = chunks.map((c, i) => (contexts[i] ? `${contexts[i]}\n\n${c.content}` : c.content));

  // Embedding a gruppi da EMBED_BATCH (la funzione `embed` rifiuta di più): un documento da 101–200 chunk prima non si indicizzava.
  const embeddings: number[][] = [];
  for (let i = 0; i < contentWithContext.length; i += EMBED_BATCH) {
    const part = contentWithContext.slice(i, i + EMBED_BATCH);
    let got: number[][];
    try {
      got = await deps.embed(part);
    } catch (e) {
      throw new IndexError("embed", `Embedding fallito: ${(e as Error).message}`);
    }
    if (got.length !== part.length) throw new IndexError("embed", `Embedding: attesi ${part.length}, ricevuti ${got.length}`);
    embeddings.push(...got);
  }

  const rows: ChunkRow[] = chunks.map((c, i) => ({
    document_id: p.documentId,
    patient_id: p.patientId,
    user_id: p.userId,
    chunk_index: i,
    char_start: c.charStart,
    char_end: c.charEnd,
    // Pagina a inizio/fine chunk (null prima del primo marcatore e per i documenti senza pagine).
    page_start: pageForPos(pageMarkers, c.charStart),
    page_end: pageForPos(pageMarkers, c.charEnd),
    content: c.content,
    context_prefix: contexts[i] ?? "",
    content_with_context: contentWithContext[i],
    embedding: embeddings[i],
    document_name: p.documentName,
    document_type: p.documentType,
  }));

  const writeError = await deps.upsertChunks(rows);
  if (writeError) throw new IndexError("write", `Scrittura document_chunks fallita: ${writeError}`);

  // La coda si toglie SOLO se la versione precedente aveva più chunk di questa (il documento si è accorciato): nel caso normale (stesso
  // testo o più lungo) non si cancella nulla, e quindi due indicizzazioni dello stesso documento che si incrociano non possono
  // troncarsi a vicenda. Se la rimozione fallisce l'indice nuovo è comunque completo (restano solo chunk vecchi in più).
  if (previousCount > rows.length) {
    const tailError = await deps.deleteTail(p.documentId, p.userId, rows.length);
    if (tailError) log(`[index-document] coda della versione precedente non rimossa: ${tailError}`);
  }

  return { chunks: rows.length, indexedUntil: chunks[chunks.length - 1].charEnd, totalChars: clean.length };
}
