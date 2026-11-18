// Edge Function: llm-gateway  ← DEPLOY SU LOVABLE CLOUD
//
// UNICO punto che possiede la LOVABLE_API_KEY. Ponte OpenAI-compatible verso il
// Lovable AI Gateway (chat + embeddings). Chiamato dalle edge function sul
// Supabase DATI ESTERNO (ai-proxy, embed, contextualize, process-pdf-chunk) e
// dallo script di re-embedding, via HTTPS + shared secret.
//
// FILE AUTO-CONTENUTO di proposito: nessun import da ../_shared così è banale da
// creare/incollare su Lovable Cloud (dove le function sono gestite da Lovable).
//
// Auth: header  Authorization: Bearer <LLM_BRIDGE_SECRET>.
// Body:  { mode:"chat", model, messages, temperature?, jsonMode?, maxTokens? }
//        { mode:"embed", input:string[], dimensions?, model? }
// Secret (su Lovable Cloud): LOVABLE_API_KEY (auto), LLM_BRIDGE_SECRET,
//        opzionali RAG_EMBED_MODEL / LOVABLE_GATEWAY_URL / LOVABLE_EMBED_URL.

const LOVABLE_CHAT_URL =
  Deno.env.get("LOVABLE_GATEWAY_URL") ?? "https://ai.gateway.lovable.dev/v1/chat/completions";
const LOVABLE_EMBED_URL =
  Deno.env.get("LOVABLE_EMBED_URL") ?? "https://ai.gateway.lovable.dev/v1/embeddings";
const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY") ?? "";
const BRIDGE_SECRET = Deno.env.get("LLM_BRIDGE_SECRET") ?? "";
const DEFAULT_EMBED_MODEL = Deno.env.get("RAG_EMBED_MODEL") ?? "google/gemini-embedding-001";

const MODEL_MAP: Record<string, string> = {
  "gemini-3.1-flash-lite": "google/gemini-3.1-flash-lite",
  "gemini-3-flash-preview": "google/gemini-3-flash-preview",
  "gemini-2.5-flash-lite": "google/gemini-2.5-flash-lite",
  "gemini-2.5-flash": "google/gemini-2.5-flash",
  "gemini-2.5-pro": "google/gemini-2.5-pro",
};
function toLovableModel(model: string): string {
  if (!model) return "google/gemini-2.5-flash-lite";
  if (model.includes("/")) return model;
  return MODEL_MAP[model] ?? `google/${model}`;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

// 402 = crediti Lovable esauriti. 429/5xx = transient.
function gatewayErrorStatus(status: number, text = ""): number {
  const lower = text.toLowerCase();
  if (status === 402 || (status === 429 && (lower.includes("credit") || lower.includes("insufficient")))) return 402;
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504 || status === 0) return 503;
  return 502;
}

function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c: any) => (typeof c?.text === "string" ? c.text : "")).join("");
  return "";
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  if (!BRIDGE_SECRET) return json({ error: "LLM_BRIDGE_SECRET non configurato sul bridge." }, 500);
  const auth = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (auth !== BRIDGE_SECRET) return json({ error: "Non autorizzato (bridge)." }, 401);
  if (!LOVABLE_API_KEY) return json({ error: "LOVABLE_API_KEY non disponibile sul bridge." }, 500);

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Body JSON non valido." }, 400);
  }

  const mode = String(body?.mode ?? "chat");

  try {
    if (mode === "embed") {
      const input: string[] = Array.isArray(body?.input) ? body.input : [];
      if (input.length === 0) return json({ error: "Campo 'input' richiesto (array non vuoto)." }, 400);
      const dimensions = typeof body?.dimensions === "number" ? body.dimensions : undefined;
      const model = typeof body?.model === "string" ? body.model : DEFAULT_EMBED_MODEL;

      const payload: Record<string, unknown> = { model: toLovableModel(model), input };
      if (dimensions) payload.dimensions = dimensions;

      const resp = await fetch(LOVABLE_EMBED_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const text = await resp.text();
      if (!resp.ok) return json({ error: text.slice(0, 400), status: resp.status }, gatewayErrorStatus(resp.status, text));

      const data = JSON.parse(text);
      const rows: any[] = Array.isArray(data?.data) ? data.data : [];
      const embeddings = rows
        .slice()
        .sort((a, b) => (a?.index ?? 0) - (b?.index ?? 0))
        .map((r) => (Array.isArray(r?.embedding) ? r.embedding : []));
      return json({ embeddings, model, dimensions: dimensions ?? (embeddings[0]?.length ?? 0), count: embeddings.length });
    }

    // mode === "chat"
    const messages = Array.isArray(body?.messages) ? body.messages : [];
    if (messages.length === 0) return json({ error: "Campo 'messages' richiesto (array non vuoto)." }, 400);

    const payload: Record<string, unknown> = { model: toLovableModel(String(body?.model || "gemini-2.5-flash-lite")), messages };
    if (typeof body?.temperature === "number") payload.temperature = body.temperature;
    if (body?.jsonMode === true) payload.response_format = { type: "json_object" };
    if (typeof body?.maxTokens === "number") payload.max_tokens = body.maxTokens;
    // Thinking di Gemini 2.5: campo unificato OpenRouter `reasoning` (effort low|medium|high, o
    // max_tokens, o enabled:false). flash-lite = OFF di default (opt-in); flash = ON di default.
    if (body?.reasoning && typeof body.reasoning === "object") payload.reasoning = body.reasoning;

    const resp = await fetch(LOVABLE_CHAT_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const text = await resp.text();
    if (!resp.ok) return json({ error: text.slice(0, 400), status: resp.status }, gatewayErrorStatus(resp.status, text));

    const data = JSON.parse(text);
    const usage = data?.usage ?? {};
    return json({
      content: contentToText(data?.choices?.[0]?.message?.content ?? ""),
      promptTokens: usage.prompt_tokens ?? 0,
      completionTokens: usage.completion_tokens ?? 0,
      totalTokens: usage.total_tokens ?? 0,
      // Token di ragionamento (già inclusi in completion_tokens): per verifica/stima costo.
      reasoningTokens: usage.completion_tokens_details?.reasoning_tokens ?? 0,
    });
  } catch (e: any) {
    console.error("[llm-gateway] unhandled:", e?.stack || e);
    return json({ error: "Errore interno del bridge AI." }, 500);
  }
});
