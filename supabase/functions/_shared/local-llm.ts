// Generazione di testo con il MODELLO LOCALE di NeReDi (sul PC) tramite l'API compatibile OpenAI `POST <base>/chat/completions`,
// offerta da Ollama, LM Studio, llama.cpp server e vLLM. Sostituisce il ponte Lovable (llm-gateway) e Gemini di DiDi.
// Lo usano ai-proxy (chat ed estrazione dei documenti) e contextualize. Nessun riferimento a Deno qui: la configurazione arriva dal
// chiamante (vedi localLlmConfigFromEnv). Provato in local-llm.test.ts.

import type { OpenAIMessage } from "./messages.ts";

export interface LocalLlmConfig {
  /** Base dell'API compatibile OpenAI, es. http://localhost:11434/v1 (Ollama) o http://localhost:1234/v1 (LM Studio). */
  baseUrl: string;
  /** Facoltativa: inviata come `Authorization: Bearer` (serve se il server è esposto in rete dietro una chiave). */
  apiKey?: string;
  /**
   * Come chiedere una risposta JSON: `json_object` (Ollama, llama.cpp, vLLM) oppure `none` (nessun parametro: il JSON lo chiedono già i
   * prompt; serve per i server che rifiutano `response_format: json_object`, come LM Studio).
   */
  jsonMode: "json_object" | "none";
  /** Tetto di attesa di una singola richiesta (ms): un modello locale può essere lento, ma la funzione non deve restare appesa. */
  timeoutMs: number;
  /** Chi risponde: il gateway Lovable AI (Gemini) o un modello locale. Predefinito `local`. */
  provider?: "lovable" | "local";
  /** Inoltra il campo `reasoning` (thinking di Gemini) al server: solo il gateway Lovable lo capisce, i server locali lo ignorano. */
  passReasoning?: boolean;
}

/** Modelli per compito. Se un compito non ha un modello dedicato si usa `text`. */
export interface LocalModels {
  /** Modello di base: estrazione dal testo, compiti brevi. */
  text: string;
  /** Chat clinica con il fisioterapista. */
  chat: string;
  /** Richieste con immagini (pagine scansionate, foto di referti): serve un modello con visione. */
  vision: string;
  /** Contesto dei chunk per il RAG dei documenti (contextualize). */
  contextualize: string;
}

export interface LocalChatResult {
  ok: boolean;
  /** 0 = server irraggiungibile o tempo scaduto; 422 = risposta non valida; altrimenti lo stato HTTP del server. */
  status: number;
  content: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** Motivo di fine generazione riportato dal server (`stop`, `length`…). */
  finishReason: string;
  errorText?: string;
  /** true se la richiesta è stata interrotta per tempo scaduto: non si ritenta (raddoppierebbe l'attesa). */
  timedOut?: boolean;
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

export const INVALID_RESPONSE = 422;
export const DEFAULT_TIMEOUT_MS = 120_000;

/** Gateway Lovable AI (compatibile OpenAI): si usa quando non c'è un modello locale (`LOCAL_LLM_URL`) e Lovable Cloud fornisce `LOVABLE_API_KEY`. */
export const LOVABLE_GATEWAY_URL = "https://ai.gateway.lovable.dev/v1";
export const DEFAULT_GATEWAY_TEXT_MODEL = "google/gemini-2.5-flash-lite";
export const DEFAULT_GATEWAY_CHAT_MODEL = "google/gemini-3.1-flash-lite";

/** Il gateway vuole `google/<modello>`: le etichette del frontend (`gemini-3.1-flash-lite`) ricevono il prefisso. */
export function toGatewayModel(name: string): string {
  return name.includes("/") ? name : `google/${name}`;
}

/**
 * Legge configurazione e modelli da una funzione `get` (in Deno: `(k) => Deno.env.get(k)`).
 * Con `LOCAL_LLM_URL` si usa il modello locale (secret LOCAL_*); altrimenti, se c'è `LOVABLE_API_KEY` (Lovable Cloud), il gateway Lovable AI con
 * i modelli Gemini di DiDi. I secret `LOCAL_LLM_MODEL*` valgono in entrambi i casi e sovrascrivono i modelli predefiniti.
 */
export function localLlmFromEnv(get: (key: string) => string | undefined): { cfg: LocalLlmConfig; models: LocalModels } {
  const timeout = Number(get("LOCAL_LLM_TIMEOUT_MS"));
  const timeoutMs = Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_TIMEOUT_MS;
  const lovableKey = get("LOVABLE_API_KEY") || "";
  if (!get("LOCAL_LLM_URL") && lovableKey) {
    const text = get("LOCAL_LLM_MODEL") || DEFAULT_GATEWAY_TEXT_MODEL;
    const chatLabel = get("MODEL_CHAT");
    return {
      cfg: { baseUrl: LOVABLE_GATEWAY_URL, apiKey: lovableKey, jsonMode: "json_object", timeoutMs, provider: "lovable", passReasoning: true },
      models: {
        text,
        chat: get("LOCAL_LLM_MODEL_CHAT") || (chatLabel ? toGatewayModel(chatLabel) : DEFAULT_GATEWAY_CHAT_MODEL),
        vision: get("LOCAL_LLM_MODEL_VISION") || text,
        contextualize: get("LOCAL_LLM_MODEL_CONTEXTUALIZE") || text,
      },
    };
  }
  const text = get("LOCAL_LLM_MODEL") || "";
  return {
    cfg: {
      baseUrl: get("LOCAL_LLM_URL") || "",
      apiKey: get("LOCAL_LLM_API_KEY") || undefined,
      jsonMode: get("LOCAL_LLM_JSON_MODE") === "none" ? "none" : "json_object",
      timeoutMs,
      provider: "local",
    },
    models: {
      text,
      chat: get("LOCAL_LLM_MODEL_CHAT") || text,
      vision: get("LOCAL_LLM_MODEL_VISION") || text,
      contextualize: get("LOCAL_LLM_MODEL_CONTEXTUALIZE") || text,
    },
  };
}

export function hasImages(messages: OpenAIMessage[]): boolean {
  return messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === "image_url"));
}

/** Errori per cui ha senso ritentare: server spento o in caricamento del modello, sovraccarico, tempo scaduto. */
export function isTransientLlmError(status: number): boolean {
  return status === 0 || status === 429 || status >= 500;
}

/**
 * I modelli «ragionanti» (Qwen3, DeepSeek-R1…) su alcuni server mettono il ragionamento nel testo, fra <think> e </think>: non è risposta
 * e non deve arrivare al fisioterapista né al parser JSON. Un blocco aperto e mai chiuso (troncamento) toglie tutto ciò che segue.
 */
export function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/<think>[\s\S]*$/i, "").trim();
}

export async function callLocalChat(
  opts: { model: string; messages: OpenAIMessage[]; temperature?: number; jsonMode?: boolean; maxTokens?: number; reasoning?: Record<string, unknown> },
  cfg: LocalLlmConfig,
  fetchImpl: FetchLike,
): Promise<LocalChatResult> {
  const empty = { content: "", promptTokens: 0, completionTokens: 0, totalTokens: 0, finishReason: "" };
  const fail = (status: number, errorText: string): LocalChatResult => ({ ok: false, status, ...empty, errorText });
  if (!cfg.baseUrl) return fail(500, "URL del modello locale non configurato (LOCAL_LLM_URL).");
  if (!opts.model) return fail(500, "Modello locale non configurato (LOCAL_LLM_MODEL).");

  const body: Record<string, unknown> = { model: opts.model, messages: opts.messages, stream: false };
  if (opts.temperature !== undefined) body.temperature = opts.temperature;
  if (opts.maxTokens !== undefined) body.max_tokens = opts.maxTokens;
  if (opts.reasoning && cfg.passReasoning) body.reasoning = opts.reasoning;
  if (opts.jsonMode && cfg.jsonMode === "json_object") body.response_format = { type: "json_object" };
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
  let res: Awaited<ReturnType<FetchLike>>;
  let data: unknown;
  try {
    res = await fetchImpl(`${cfg.baseUrl.replace(/\/+$/, "")}/chat/completions`, { method: "POST", headers, body: JSON.stringify(body), signal: controller.signal });
    if (!res.ok) return fail(res.status, `il modello locale ha risposto ${res.status}: ${(await res.text()).slice(0, 300)}`);
    try {
      data = await res.json();
    } catch {
      return fail(INVALID_RESPONSE, "risposta del modello locale non in JSON.");
    }
  } catch (e) {
    if (controller.signal.aborted) return { ...fail(0, `il modello locale non ha risposto entro ${Math.round(cfg.timeoutMs / 1000)} s`), timedOut: true };
    return fail(0, `modello locale non raggiungibile: ${(e as Error).message}`.slice(0, 300));
  } finally {
    clearTimeout(timer);
  }

  const d = data as { choices?: Array<{ message?: { content?: unknown }; finish_reason?: unknown }>; usage?: Record<string, unknown> };
  const choice = Array.isArray(d?.choices) ? d.choices[0] : undefined;
  if (!choice) return fail(INVALID_RESPONSE, "risposta del modello locale senza `choices`.");
  const raw = choice.message?.content;
  const content = stripThinking(typeof raw === "string" ? raw : "");
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const promptTokens = num(d.usage?.prompt_tokens);
  const completionTokens = num(d.usage?.completion_tokens);
  return {
    ok: true,
    status: res.status,
    content,
    promptTokens,
    completionTokens,
    totalTokens: num(d.usage?.total_tokens) || promptTokens + completionTokens,
    finishReason: typeof choice.finish_reason === "string" ? choice.finish_reason : "",
  };
}

/** finish_reason OpenAI → finishReason Gemini, che il frontend legge (STOP = risposta completa; il resto finisce nei log come troncamento). */
export function toGeminiFinishReason(reason: string): string {
  if (!reason || reason === "stop") return "STOP";
  if (reason === "length") return "MAX_TOKENS";
  if (reason === "content_filter") return "SAFETY";
  return reason.toUpperCase();
}
