// Embedding con un modello LOCALE (sul PC di NeReDi) tramite l'API compatibile OpenAI `POST <base>/embeddings`, offerta da Ollama,
// LM Studio, llama.cpp server e vLLM. Sostituisce il ponte Lovable/Gemini di DiDi.
//
// Modello predefinito: bge-m3 (multilingue, buono in italiano, 1024 valori NATIVI). Le colonne pgvector (document_chunks e
// wiki_chunks) sono vector(1024): nessuna modifica di schema e nessun troncamento. Un modello con un'altra dimensione viene
// RIFIUTATO (non si tronca né si riempie: vettori incompatibili darebbero ricerche sbagliate senza errori visibili).
// REGOLA: domande della chat, documenti del paziente e indice della wiki devono usare LO STESSO modello, altrimenti gli spazi
// vettoriali non sono confrontabili. Cambiando modello si rifanno l'indice della wiki (build.ts + publish.ts) e i chunk dei documenti.
//
// Nessun riferimento a Deno qui: lo usano l'Edge Function `embed` (Deno) e gli script in scripts/wiki-index (Node). Provato in local-embed.test.ts.

export const EMBED_DIM = 1024;
export const DEFAULT_EMBED_MODEL = "bge-m3";

export interface LocalEmbedConfig {
  /** Base dell'API compatibile OpenAI, es. http://localhost:11434/v1 (Ollama) o http://localhost:1234/v1 (LM Studio). */
  baseUrl: string;
  model: string;
  /** Facoltativa: inviata come `Authorization: Bearer` (serve se il server locale è esposto in rete dietro una chiave). */
  apiKey?: string;
  /** Facoltativa: valori richiesti al server (Matryoshka). Serve al gateway Lovable (gemini-embedding-001 → 1024); i server locali la ignorano. */
  dimensions?: number;
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

export interface LocalEmbedResult {
  ok: boolean;
  /** 0 = server irraggiungibile; 422 = risposta non valida (non ha senso ritentare); altrimenti lo stato HTTP del server. */
  status: number;
  embeddings: number[][];
  errorText?: string;
}

export const INVALID_RESPONSE = 422;
export const GATEWAY_EMBED_URL = "https://ai.gateway.lovable.dev/v1";
export const DEFAULT_GATEWAY_EMBED_MODEL = "google/gemini-embedding-001";

/**
 * Configurazione dell'embedding dai secret. Con LOCAL_EMBED_URL / LOCAL_LLM_URL si usa il modello locale (bge-m3 predefinito);
 * altrimenti, con `LOVABLE_API_KEY` (Lovable Cloud), il gateway Lovable AI con gemini-embedding-001 a 1024 valori.
 */
export function embedFromEnv(get: (key: string) => string | undefined): LocalEmbedConfig {
  const localUrl = get("LOCAL_EMBED_URL") || get("LOCAL_LLM_URL") || "";
  const lovableKey = get("LOVABLE_API_KEY") || "";
  if (!localUrl && lovableKey) {
    return { baseUrl: GATEWAY_EMBED_URL, model: get("LOCAL_EMBED_MODEL") || DEFAULT_GATEWAY_EMBED_MODEL, apiKey: lovableKey, dimensions: EMBED_DIM };
  }
  return { baseUrl: localUrl, model: get("LOCAL_EMBED_MODEL") || DEFAULT_EMBED_MODEL, apiKey: get("LOCAL_EMBED_API_KEY") || get("LOCAL_LLM_API_KEY") || undefined };
}

export function embeddingsUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/embeddings`;
}

/** Errori per cui ha senso ritentare: server spento o in caricamento del modello, sovraccarico. */
export function isTransientEmbedError(status: number): boolean {
  return status === 0 || status === 429 || status >= 500;
}

export async function callLocalEmbeddings(input: string[], cfg: LocalEmbedConfig, fetchImpl: FetchLike): Promise<LocalEmbedResult> {
  const fail = (status: number, errorText: string): LocalEmbedResult => ({ ok: false, status, embeddings: [], errorText });
  if (!cfg.baseUrl) return fail(500, "URL del modello locale non configurato.");
  if (!cfg.model) return fail(500, "Modello di embedding non configurato.");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;

  let res: Awaited<ReturnType<FetchLike>>;
  try {
    res = await fetchImpl(embeddingsUrl(cfg.baseUrl), { method: "POST", headers, body: JSON.stringify(cfg.dimensions ? { model: cfg.model, input, dimensions: cfg.dimensions } : { model: cfg.model, input }) });
  } catch (e) {
    return fail(0, `modello locale non raggiungibile: ${(e as Error).message}`.slice(0, 300));
  }
  if (!res.ok) return fail(res.status, `il modello locale ha risposto ${res.status}: ${(await res.text()).slice(0, 300)}`);

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    return fail(INVALID_RESPONSE, "risposta del modello locale non in JSON.");
  }
  const rows = (data as { data?: unknown })?.data;
  if (!Array.isArray(rows) || rows.length !== input.length) {
    return fail(INVALID_RESPONSE, `risposta con ${Array.isArray(rows) ? rows.length : 0} embedding per ${input.length} testi.`);
  }
  const sorted = [...rows].sort((a, b) => Number(a?.index ?? 0) - Number(b?.index ?? 0));
  const embeddings = sorted.map((r) => r?.embedding as unknown);
  for (const e of embeddings) {
    if (!Array.isArray(e) || !e.every((v) => typeof v === "number" && Number.isFinite(v))) {
      return fail(INVALID_RESPONSE, "embedding non numerico nella risposta del modello locale.");
    }
    if (e.length !== EMBED_DIM) {
      return fail(INVALID_RESPONSE, `il modello «${cfg.model}» produce ${e.length} valori, ne servono ${EMBED_DIM}: usa un modello da ${EMBED_DIM} (es. bge-m3) o cambia lo schema.`);
    }
  }
  return { ok: true, status: res.status, embeddings: embeddings as number[][] };
}
