// Embedding dei chunk della wiki (e delle domande di prova) con il modello LOCALE, tramite l'API compatibile OpenAI
// (Ollama, LM Studio, llama.cpp server, vLLM). Stesso client dell'Edge Function `embed` (supabase/functions/_shared/local-embed.ts):
// indice della wiki e domande della chat finiscono nello stesso spazio vettoriale solo se usano lo STESSO modello.
// Configurazione dal terminale (nessuna chiave obbligatoria):
//   NEREDI_EMBED_URL      base dell'API (predefinita http://localhost:11434/v1, cioè Ollama sullo stesso PC)
//   NEREDI_EMBED_MODEL    modello (predefinito bge-m3, 1024 valori)
//   NEREDI_EMBED_API_KEY  facoltativa, se il server la richiede
import {
  callLocalEmbeddings,
  isTransientEmbedError,
  DEFAULT_EMBED_MODEL,
  EMBED_DIM,
  type FetchLike,
} from "../../supabase/functions/_shared/local-embed";

export type { FetchLike };
export const DIM = EMBED_DIM;
export const MODEL = process.env.NEREDI_EMBED_MODEL || DEFAULT_EMBED_MODEL;
export const BASE_URL = process.env.NEREDI_EMBED_URL || "http://localhost:11434/v1";
export const BATCH = 32;

export interface EmbedOpts {
  fetchImpl: FetchLike;
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  sleep?: (ms: number) => Promise<void>;
  /** Tentativi per un batch su server irraggiungibile/429/5xx (default 5, attesa 2s, 4s, 8s…: il modello può essere in caricamento). */
  retries?: number;
  log?: (m: string) => void;
}

async function embedBatch(texts: string[], o: EmbedOpts): Promise<number[][]> {
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const retries = o.retries ?? 5;
  const cfg = { baseUrl: o.baseUrl ?? BASE_URL, model: o.model ?? MODEL, apiKey: o.apiKey ?? process.env.NEREDI_EMBED_API_KEY };
  let last = "";
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(2000 * 2 ** (attempt - 1));
    const r = await callLocalEmbeddings(texts, cfg, o.fetchImpl);
    if (r.ok) return r.embeddings;
    last = r.errorText ?? `stato ${r.status}`;
    if (!isTransientEmbedError(r.status)) throw new Error(last);
    o.log?.(`  ${last}: ritento (${attempt + 1}/${retries})`);
  }
  throw new Error(`modello locale ancora non disponibile dopo ${retries} tentativi (${last})`);
}

export async function embedTexts(texts: string[], o: EmbedOpts): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    out.push(...(await embedBatch(texts.slice(i, i + BATCH), o)));
    o.log?.(`  embedding ${Math.min(i + BATCH, texts.length)}/${texts.length}`);
  }
  return out;
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
