// Client per il bridge llm-gateway (che gira su Lovable Cloud). LATO ESTERNO.
//
// Usato dalle edge function sul Supabase DATI (ai-proxy, embed, contextualize,
// process-pdf-chunk). Non conosce la LOVABLE_API_KEY: parla col bridge via HTTPS
// autenticandosi con LLM_BRIDGE_SECRET (segreto condiviso).
//
// Secret richiesti sul Supabase esterno:
//   LLM_BRIDGE_URL     → URL della function llm-gateway su Lovable Cloud
//   LLM_BRIDGE_SECRET  → shared secret (identico a quello impostato sul bridge)

import type { OpenAIMessage } from "./messages.ts";

const BRIDGE_URL = Deno.env.get("LLM_BRIDGE_URL") ?? "";
const BRIDGE_SECRET = Deno.env.get("LLM_BRIDGE_SECRET") ?? "";

export interface BridgeChatResult {
  ok: boolean;
  status: number;
  content: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  reasoningTokens: number;
  errorText?: string;
}

// Campo unificato OpenRouter per il thinking di Gemini 2.5 (inoltrato al gateway Lovable).
export interface ReasoningConfig {
  effort?: "low" | "medium" | "high";
  max_tokens?: number;
  enabled?: boolean;
  exclude?: boolean;
}

export interface BridgeEmbedResult {
  ok: boolean;
  status: number;
  embeddings: number[][];
  errorText?: string;
}

async function postBridge(payload: Record<string, unknown>): Promise<{ status: number; data: any; text: string }> {
  const resp = await fetch(BRIDGE_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${BRIDGE_SECRET}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const text = await resp.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { /* lasciato null: gestito dal chiamante */ }
  return { status: resp.status, data, text };
}

export async function callBridgeChat(opts: {
  model: string;
  messages: OpenAIMessage[];
  temperature?: number;
  jsonMode?: boolean;
  maxTokens?: number;
  reasoning?: ReasoningConfig;
}): Promise<BridgeChatResult> {
  const empty = { content: "", promptTokens: 0, completionTokens: 0, totalTokens: 0, reasoningTokens: 0 };
  if (!BRIDGE_URL || !BRIDGE_SECRET) {
    return { ok: false, status: 500, ...empty, errorText: "LLM_BRIDGE_URL/SECRET non configurati." };
  }
  try {
    const { status, data, text } = await postBridge({
      mode: "chat",
      model: opts.model,
      messages: opts.messages,
      temperature: opts.temperature,
      jsonMode: opts.jsonMode,
      maxTokens: opts.maxTokens,
      reasoning: opts.reasoning,
    });
    if (status < 200 || status >= 300) {
      return { ok: false, status, ...empty, errorText: data?.error ?? text.slice(0, 400) };
    }
    return {
      ok: true,
      status,
      content: data?.content ?? "",
      promptTokens: data?.promptTokens ?? 0,
      completionTokens: data?.completionTokens ?? 0,
      totalTokens: data?.totalTokens ?? 0,
      reasoningTokens: data?.reasoningTokens ?? 0,
    };
  } catch (e) {
    return { ok: false, status: 0, ...empty, errorText: `bridge fetch failed: ${(e as Error).message}` };
  }
}

export async function callBridgeEmbeddings(
  input: string[],
  dimensions?: number,
  model?: string,
): Promise<BridgeEmbedResult> {
  if (!BRIDGE_URL || !BRIDGE_SECRET) {
    return { ok: false, status: 500, embeddings: [], errorText: "LLM_BRIDGE_URL/SECRET non configurati." };
  }
  try {
    const { status, data, text } = await postBridge({ mode: "embed", input, dimensions, model });
    if (status < 200 || status >= 300) {
      return { ok: false, status, embeddings: [], errorText: data?.error ?? text.slice(0, 400) };
    }
    return { ok: true, status, embeddings: Array.isArray(data?.embeddings) ? data.embeddings : [] };
  } catch (e) {
    return { ok: false, status: 0, embeddings: [], errorText: `bridge fetch failed: ${(e as Error).message}` };
  }
}

// ── Classificazione errori (per status HTTP restituito dal bridge) ──────────
export function isCreditsExhausted(status: number): boolean {
  return status === 402;
}

export function isTransientBridgeError(status: number): boolean {
  // 0 = network/fetch fallito. 502/503/504 = bridge o gateway a monte transient.
  return status === 0 || status === 429 || status === 502 || status === 503 || status === 504;
}
