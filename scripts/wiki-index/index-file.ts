// Fase 6b: costruzione e pubblicazione dell'indice RAG della wiki. Funzioni senza I/O diretto (embed e db si iniettano): provate in index-file.test.ts.
import { createHash } from "node:crypto";
import { chunkArticle, type WikiChunk } from "./chunk";
import { MODEL } from "./embed";

export interface WikiArticle { id: string; title: string; content: string }
export interface IndexedChunk extends WikiChunk { embedding: number[]; hash: string }
export interface WikiIndex { version: string; model: string; dim: number; chunks: IndexedChunk[] }

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

const GROUP = 50;

/**
 * Costruisce l'indice. `previous` (indice o checkpoint di una corsa interrotta) evita di rifare gli embedding dei chunk con lo stesso testo.
 * `onProgress` riceve gli embedding già calcolati dopo OGNI gruppo da 50: il chiamante li salva, così un'interruzione non butta il lavoro fatto.
 * L'hash comprende il nome del modello: embedding di un altro modello (es. un indice vecchio fatto con Gemini) non vengono mai riusati.
 */
export async function buildIndex(
  articles: WikiArticle[],
  embed: (texts: string[]) => Promise<number[][]>,
  previous?: { chunks: Array<{ hash: string; embedding: number[] }> },
  onProgress?: (done: Array<{ hash: string; embedding: number[] }>) => void,
  model: string = MODEL,
): Promise<WikiIndex> {
  const chunks = articles.flatMap(chunkArticle);
  const known = new Map((previous?.chunks ?? []).map((c) => [c.hash, c.embedding]));
  const withHash = chunks.map((c) => ({ c, hash: sha(`${model}\n${c.embedText}`) }));
  const missing = withHash.filter((x) => !known.has(x.hash));
  for (let i = 0; i < missing.length; i += GROUP) {
    const group = missing.slice(i, i + GROUP);
    const fresh = await embed(group.map((x) => x.c.embedText));
    if (fresh.length !== group.length) throw new Error("numero di embedding diverso dai chunk da calcolare");
    group.forEach((x, k) => known.set(x.hash, fresh[k]));
    onProgress?.([...known].map(([hash, embedding]) => ({ hash, embedding })));
  }
  const out = withHash.map(({ c, hash }) => ({ ...c, hash, embedding: known.get(hash)! }));
  // La versione dipende dal testo dei chunk e dal modello: stesso contenuto = stessa versione (ripubblicare è innocuo).
  const version = sha(out.map((c) => `${c.source}:${c.hash}`).join("\n")).slice(0, 12);
  return { version, model, dim: out[0]?.embedding.length ?? 0, chunks: out };
}

interface Db {
  from(t: string): {
    select(cols: string): { maybeSingle(): PromiseLike<{ data: { active_version: string } | null; error: { message: string } | null }> };
    upsert(rows: unknown[], o: { onConflict: string }): PromiseLike<{ error: { message: string } | null }>;
    delete(): { neq(col: string, v: string): PromiseLike<{ error: { message: string } | null }> };
  };
}

/**
 * Pubblica l'indice in modo atomico per chi legge: prima si scrivono tutti i chunk della versione nuova (invisibili, perché la ricerca
 * guarda solo `wiki_index_state.active_version`), poi si sposta il puntatore con UNA scrittura, poi si ripulisce il vecchio.
 * Se qualcosa fallisce prima dello spostamento, la ricerca continua a usare l'indice precedente.
 * Nessuna cancellazione automatica: con pubblicazioni concorrenti una pulizia può togliere l'indice attivo (provato da Codex). Le versioni
 * vecchie si ripuliscono a parte con `pruneOldVersions` (publish.ts --prune), eseguito da solo, senza altre pubblicazioni in corso.
 */
export async function publishIndex(db: Db, index: WikiIndex, log: (m: string) => void = () => {}): Promise<void> {
  const rows = index.chunks.map((c) => ({
    version: index.version,
    source: c.source,
    article_id: c.articleId,
    article_title: c.articleTitle,
    chunk_index: c.chunkIndex,
    content: c.content,
    embedding: `[${c.embedding.join(",")}]`,
  }));
  for (let i = 0; i < rows.length; i += 50) {
    const { error } = await db.from("wiki_chunks").upsert(rows.slice(i, i + 50), { onConflict: "version,source" });
    if (error) throw new Error(`scrittura chunk ${i}: ${error.message}`);
    log(`  chunk ${Math.min(i + 50, rows.length)}/${rows.length}`);
  }
  const st = await db.from("wiki_index_state").upsert([{ id: true, active_version: index.version, updated_at: new Date().toISOString() }], { onConflict: "id" });
  if (st.error) throw new Error(`attivazione versione: ${st.error.message}`);
  log(`  versione attiva: ${index.version}`);
}

/** Cancella le versioni diverse da quella attiva. Da lanciare SOLA (nessuna pubblicazione in corso). Se non c'è un puntatore, non cancella nulla. */
export async function pruneOldVersions(db: Db, log: (m: string) => void = () => {}): Promise<void> {
  const { data, error } = await db.from("wiki_index_state").select("active_version").maybeSingle();
  if (error) throw new Error(`lettura versione attiva: ${error.message}`);
  if (!data?.active_version) { log("  nessuna versione attiva: non cancello nulla"); return; }
  const del = await db.from("wiki_chunks").delete().neq("version", data.active_version);
  if (del.error) throw new Error(`pulizia: ${del.error.message}`);
  log(`  versioni diverse da ${data.active_version} cancellate`);
}
