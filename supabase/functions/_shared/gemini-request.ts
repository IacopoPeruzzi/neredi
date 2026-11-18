// Traduzione fra il contratto di `ai-proxy` (payload Gemini-native: { model, contents, config }) e l'API Gemini NATIVA
// (generateContent), e ritorno nella forma attesa dal frontend. Modulo PURO: nessuna chiave, nessuna rete, nessun Deno.
// Lo usano: l'interruttore di provider lato server (AI_PROVIDER=gemini) e l'adattatore locale di sviluppo.
// Contratto OUT invariato rispetto al ramo bridge: { text, candidates, usageMetadata, modelUsed, keyUsed }.

export interface NativePayload {
  contents: unknown[];
  systemInstruction?: unknown;
  generationConfig?: Record<string, unknown>;
  tools?: unknown;
}

// Campi di config che l'API nativa conosce. Tutto il resto (reasoning, apiKey, …) è del contratto di ai-proxy e NON va inoltrato: l'API
// nativa rifiuta i campi sconosciuti.
const GEN_KEYS = ["temperature", "topP", "topK", "maxOutputTokens", "responseMimeType", "responseSchema", "stopSequences", "candidateCount", "thinkingConfig"];

type Effort = "minimal" | "low" | "medium" | "high";
// reasoning.effort (campo unificato usato dal client) → thinking nativo. I modelli 3.x usano `thinkingLevel`, i 2.5 un budget di token.
// Equivalenza APPROSSIMATA (il gateway la fa a modo suo): va confermata con una prova reale prima di fidarsene per i costi.
const BUDGET: Record<Effort, number> = { minimal: 0, low: 1024, medium: 4096, high: 8192 };

function thinkingFor(model: string, effort: unknown): Record<string, unknown> | undefined {
  const e = typeof effort === "string" && effort in BUDGET ? (effort as Effort) : undefined;
  if (!e) return undefined;
  return /gemini-3/i.test(model) ? { thinkingLevel: e === "minimal" ? "low" : e } : { thinkingBudget: BUDGET[e] };
}

export function toNativePayload(body: { model?: string; contents?: unknown; config?: Record<string, any> }): NativePayload {
  const config = body.config && typeof body.config === "object" ? body.config : {};
  const raw = body.contents;
  const items = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
  const contents = items.map((c) => (typeof c === "string" ? { role: "user", parts: [{ text: c }] } : c));

  const generationConfig: Record<string, unknown> = {};
  for (const k of GEN_KEYS) if (config[k] !== undefined) generationConfig[k] = config[k];
  // thinkingConfig esplicito del client (es. {thinkingBudget:0}) vince su reasoning.
  if (generationConfig.thinkingConfig === undefined) {
    const t = thinkingFor(String(body.model ?? ""), config.reasoning?.effort);
    if (t) generationConfig.thinkingConfig = t;
  }

  const out: NativePayload = { contents };
  const si = config.systemInstruction;
  if (si !== undefined && si !== null && si !== "") out.systemInstruction = typeof si === "string" ? { parts: [{ text: si }] } : si;
  if (Object.keys(generationConfig).length) out.generationConfig = generationConfig;
  if (config.tools !== undefined) out.tools = config.tools;
  return out;
}

/** Ricerca web (grounding): come `toNativePayload`, senza il thinking. Il campo `reasoning` non si inoltra e non si traduce: sulla ricerca web la traduzione non è provata dal vivo, e fino al 3/7/2026 questa via funzionava senza. */
export function toGroundedPayload(body: { model?: string; contents?: unknown; config?: Record<string, any> }): NativePayload {
  const { reasoning: _reasoning, ...config } = body.config ?? {};
  return toNativePayload({ ...body, config });
}

export interface NativeOk {
  ok: true;
  out: { text: string; candidates: unknown[]; usageMetadata: Record<string, number>; modelUsed: string; keyUsed: string };
}
export interface NativeFail {
  ok: false;
  /** true = ha senso riprovare (risposta vuota/troncata/filtrata); false = errore della richiesta. */
  retryable: boolean;
  reason: string;
}

/** Risposta nativa → forma di ai-proxy. Nessun testo = nessuna risposta (come nel ramo bridge): mai una bolla vuota. */
export function fromNativeResponse(data: any, model: string, keyUsed = "gemini"): NativeOk | NativeFail {
  const candidates: any[] = Array.isArray(data?.candidates) ? data.candidates : [];
  const parts: any[] = candidates[0]?.content?.parts ?? [];
  // I part con thought:true sono ragionamento interno, non risposta.
  const text = parts.filter((p) => !p?.thought).map((p) => p?.text ?? "").join("");
  if (!text.trim()) {
    const finish = candidates[0]?.finishReason ?? "n/d";
    const block = data?.promptFeedback?.blockReason ?? "n/d";
    return { ok: false, retryable: true, reason: `nessun testo (finishReason=${finish}, blockReason=${block})` };
  }
  const u = data?.usageMetadata ?? {};
  const prompt = u.promptTokenCount ?? 0;
  const thoughts = u.thoughtsTokenCount ?? 0;
  const cand = (u.candidatesTokenCount ?? 0) + thoughts; // come il gateway: il ragionamento è fatturato come output e conta nei candidati
  return {
    ok: true,
    out: {
      text,
      candidates,
      usageMetadata: {
        promptTokenCount: prompt,
        candidatesTokenCount: cand,
        totalTokenCount: u.totalTokenCount ?? prompt + cand,
        reasoningTokenCount: thoughts,
      },
      modelUsed: model,
      keyUsed,
    },
  };
}

/** Stato HTTP dell'API nativa → esito per il client: 429 e 5xx e rete (0) sono ritentabili; il resto (400/401/403/404) no. */
export function classifyNativeStatus(status: number): { retryable: boolean; quota: boolean } {
  return { retryable: status === 0 || status === 429 || status >= 500, quota: status === 429 };
}
