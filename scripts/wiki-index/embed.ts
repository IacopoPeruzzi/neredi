// Fase 6b: embedding dei chunk della wiki con la chiave Gemini della responsabile (API nativa), COMPATIBILE con quelli prodotti dal
// gateway Lovable per le domande in chat (risposta di Lovable, 14/10/2026): stesso modello, nessun task_type, dimensione nativa 3072
// tagliata ai primi 1024 valori A MANO e senza ri-normalizzare. Con la distanza coseno la norma non cambia l'ordinamento.
// La chiave arriva solo da `fetchImpl`/`apiKey` passati dal chiamante (il CLI la legge dall'ambiente): qui non viene mai stampata né salvata.

export const MODEL = "gemini-embedding-001";
export const DIM = 1024;
export const BATCH = 50;
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:batchEmbedContents`;

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<any>;
  text(): Promise<string>;
}>;

export interface EmbedOpts {
  apiKey: string;
  fetchImpl: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  /** Tentativi per un batch su 429/5xx (default 5, attesa 2s, 4s, 8s…). */
  retries?: number;
  log?: (m: string) => void;
}

export function cut(values: number[]): number[] {
  if (values.length < DIM) throw new Error(`embedding di ${values.length} valori: ne servono almeno ${DIM}`);
  return values.slice(0, DIM);
}

async function embedBatch(texts: string[], o: EmbedOpts): Promise<number[][]> {
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const retries = o.retries ?? 5;
  const body = JSON.stringify({
    requests: texts.map((t) => ({ model: `models/${MODEL}`, content: { parts: [{ text: t }] } })),
  });
  let lastStatus = 0;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(2000 * 2 ** (attempt - 1));
    const res = await o.fetchImpl(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": o.apiKey }, body });
    lastStatus = res.status;
    if (res.ok) {
      const data = await res.json();
      const embs: Array<{ values: number[] }> = data?.embeddings ?? [];
      if (embs.length !== texts.length) throw new Error(`risposta con ${embs.length} embedding per ${texts.length} testi`);
      return embs.map((e) => cut(e.values));
    }
    if (res.status !== 429 && res.status < 500) {
      // Errore non ritentabile (chiave errata, richiesta non valida…): il corpo di Google non contiene la chiave, ma lo accorciamo comunque.
      throw new Error(`Gemini ha risposto ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    o.log?.(`  Gemini ${res.status}: ritento (${attempt + 1}/${retries})`);
  }
  throw new Error(`Gemini ancora non disponibile dopo ${retries} tentativi (ultimo stato ${lastStatus})`);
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
