// Supabase Edge Function: /functions/v1/ai-proxy   ← DEPLOY SU SUPABASE ESTERNO
//
// ROUTER dell'inferenza generativa. Verifica il JWT utente, poi instrada:
//   • richiesta con ricerca web (tools: [{ googleSearch }]) → GEMINI NATIVO con
//     chiave free dedicata (il gateway Lovable non fa grounding). Ritorna la
//     risposta con groundingMetadata → il frontend costruisce le `sources`.
//   • tutte le altre → BRIDGE llm-gateway (Lovable Cloud, crediti Lovable).
//
// Payload IN: { model, contents, config } (Gemini-native, invariato lato client).
// Payload OUT: { text, candidates, usageMetadata, modelUsed, keyUsed } (invariato).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { denyIfNotApproved } from "../_shared/access.ts";
import { geminiContentsToMessages } from "../_shared/messages.ts";
import { callBridgeChat, isCreditsExhausted, isTransientBridgeError } from "../_shared/bridge-client.ts";
import { allowedModels, escalationChain, isOptionalModel, type ModelConfig } from "../_shared/models.ts";
import { callGeminiNative, hasGeminiKey } from "../_shared/gemini-native.ts";
import { toGroundedPayload } from "../_shared/gemini-request.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

// Scala di escalation dei modelli. Si sale di un gradino SOLO su errore transient
// (503/429/rete) o su risposta vuota, mai per scelta del client: `pro` è l'ultima
// spiaggia e costa molto, quindi NON è richiedibile dal frontend (vedi ALLOWED_MODELS).
const PRIMARY_MODEL = Deno.env.get("MODEL_AI_PROXY") ?? "gemini-2.5-flash-lite";
// Modello della chat clinica: fuori dalla scala (è una generazione diversa, non un
// gradino di capacità di 2.5). Deve però essere richiedibile, altrimenti l'allowlist
// lo degraderebbe silenziosamente a PRIMARY_MODEL.
const CHAT_MODEL = Deno.env.get("MODEL_CHAT") ?? "gemini-3.1-flash-lite";
// Primo gradino di escalation. ATTENZIONE: "gemini-3-flash" esiste solo in preview,
// quindi l'id porta il suffisso -preview. È un canale non stabile (può cambiare
// comportamento o essere ritirato): se il fallback iniziasse a fallire in massa,
// il primo sospetto è questo. Alternativa GA: gemini-3.5-flash.
const FALLBACK_FULL_MODEL = Deno.env.get("MODEL_FALLBACK_FULL") ?? "gemini-3-flash-preview";
const LAST_RESORT_MODEL = Deno.env.get("MODEL_LAST_RESORT") ?? "gemini-2.5-pro";
// OCR delle riletture chieste dal fisioterapista («Ri-analizza»): modello più capace e più caro, OPZIONALE. Richiedibile dal client, ma se il gateway
// non lo conosce o non risponde si ripiega sulla scala di sempre (vedi _shared/models.ts). Si cambia (o si spegne, mettendo il primario) con il secret.
const OCR_REANALYZE_MODEL = Deno.env.get("MODEL_OCR_REANALYZE") ?? "gemini-3.8-flash";
const MODEL_CFG: ModelConfig = { primary: PRIMARY_MODEL, chat: CHAT_MODEL, fallbackFull: FALLBACK_FULL_MODEL, lastResort: LAST_RESORT_MODEL, ocrReanalyze: OCR_REANALYZE_MODEL };

// Ordine dal più economico al più capace, senza duplicati (PRIMARY può coincidere
// con FALLBACK_FULL se si configura la chat come modello primario anche server-side).
// La scala e la catena di tentativi stanno in _shared/models.ts (logica pura, provata).

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

function corsJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return corsJson({ error: "Method not allowed" }, 405);
  try {
    return await handleRequest(req);
  } catch (e: any) {
    console.error("[ai-proxy] unhandled error:", e?.stack || e);
    return corsJson({ error: "Errore interno del servizio AI. Riprova tra poco." }, 500);
  }
});

// Riconosce la richiesta di grounding Google Search dai tools Gemini-native.
function wantsWebSearch(tools: unknown): boolean {
  if (!Array.isArray(tools)) return false;
  return tools.some((t: any) => t && (t.googleSearch || t.google_search || t.google_search_retrieval));
}

async function handleRequest(req: Request): Promise<Response> {
  // JWT utente contro il Supabase esterno (dove vivono auth e dati).
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: { user }, error: authError } = await authClient.auth.getUser(token);
  if (authError || !user) {
    return corsJson({ error: "Autenticazione richiesta: effettua il login per usare l'AI." }, 401);
  }

  // Fase 7: solo utenti approvati (is_approved() con il JWT dell'utente; chiuso per difetto).
  const denied = await denyIfNotApproved(createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: `Bearer ${token}` } } }), corsJson, "ai-proxy");
  if (denied) return denied;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return corsJson({ error: "Body JSON non valido." }, 400);
  }

  // Allowlist modelli richiedibili (controllo costi): qualsiasi altro → primario.
  // LAST_RESORT_MODEL è escluso di proposito: ci si arriva solo per escalation.
  const ALLOWED_MODELS = allowedModels(MODEL_CFG);
  const requestedModel = String(body?.model || PRIMARY_MODEL).trim();
  const model = ALLOWED_MODELS.has(requestedModel) ? requestedModel : PRIMARY_MODEL;

  const contents = body?.contents;
  if (contents === undefined) return corsJson({ error: "Campo 'contents' mancante." }, 400);

  const config = (body?.config && typeof body.config === "object") ? body.config : {};
  const systemInstruction = (config as any).systemInstruction;
  const temperature = typeof (config as any).temperature === "number" ? (config as any).temperature : undefined;
  const jsonMode = (config as any).responseMimeType === "application/json";
  const maxTokens = typeof (config as any).maxOutputTokens === "number" ? (config as any).maxOutputTokens : undefined;
  const tools = (config as any).tools ?? body?.tools;
  // Thinking (reasoning) di Gemini 2.5: campo unificato OpenRouter, inoltrato al gateway Lovable.
  // flash-lite lo ha OFF di default; il client lo attiva dove serve (chat, pagine-form).
  const reasoning = (config as any).reasoning && typeof (config as any).reasoning === "object"
    ? (config as any).reasoning
    : undefined;

  // ── Ramo A: ricerca web → Gemini nativo (grounding) ──────────────────────
  if (wantsWebSearch(tools)) {
    if (!hasGeminiKey()) {
      return corsJson({ error: "Ricerca web non disponibile: GEMINI_API_KEY_FREE non configurata." }, 503);
    }
    return await handleGrounded(model, contents, config, tools);
  }

  // ── Ramo B: inferenza normale → bridge Lovable ───────────────────────────
  const messages = geminiContentsToMessages(contents, systemInstruction);
  if (messages.length === 0) return corsJson({ error: "Nessun contenuto valido in 'contents'." }, 400);

  const chain = escalationChain(model, MODEL_CFG);
  let lastStatus = 0;
  let lastError = "";
  for (const m of chain) {
    const r = await callBridgeChat({ model: m, messages, temperature, jsonMode, maxTokens, reasoning });
    if (r.ok && r.content.trim() !== "") {
      return finalizeBridge(r.content, m, r.promptTokens, r.completionTokens, r.totalTokens, r.reasoningTokens);
    }
    if (r.ok) {
      // 200 con contenuto vuoto: il modello non ha prodotto testo (filtro di safety,
      // budget di output consumato dal thinking, troncamento). Non è una risposta
      // valida: si sale di un gradino nella scala dei modelli e, se la scala finisce,
      // si risponde con un errore ritentabile invece che con una bolla vuota.
      lastStatus = 502;
      lastError = `risposta vuota dal modello "${m}" (completion=${r.completionTokens}, reasoning=${r.reasoningTokens})`;
      console.warn(`[ai-proxy] ${lastError}, provo fallback se disponibile`);
      continue;
    }
    lastStatus = r.status;
    lastError = r.errorText ?? "errore sconosciuto";
    if (isCreditsExhausted(r.status)) {
      return corsJson({ error: "Crediti AI Lovable esauriti. Riprova più tardi.", retryable: false }, 402);
    }
    // Il modello opzionale (OCR delle riletture) non blocca la richiesta: anche con un errore non transitorio si prova il successivo.
    if (!isTransientBridgeError(r.status) && !isOptionalModel(m, MODEL_CFG)) break;
    console.warn(`[ai-proxy] bridge modello "${m}" errore ${r.status}, provo fallback se disponibile`);
  }

  const transient = isTransientBridgeError(lastStatus);
  return corsJson(
    { error: `ai-proxy: bridge fallito (${lastStatus}): ${String(lastError).slice(0, 500)}`, retryable: transient, transient },
    transient ? 503 : 502,
  );
}

// Costruisce il payload Gemini-native e chiama la ricerca web con grounding.
async function handleGrounded(
  model: string,
  contents: unknown,
  config: any,
  tools: unknown,
): Promise<Response> {
  // Solo i campi che l'API nativa conosce: `reasoning` (contratto di ai-proxy) la faceva rispondere 400.
  const payload = toGroundedPayload({ model, contents, config: { ...config, tools } });

  const r = await callGeminiNative(model, payload);
  if (!r.ok || !r.data) {
    // Chiave free rate-limited (429) o errore: la ricerca web è degradabile.
    const status = r.status === 429 ? 429 : 503;
    return corsJson(
      { error: `Ricerca web Gemini non disponibile (${r.status}): ${r.text.slice(0, 300)}`, retryable: true, transient: true },
      status,
    );
  }

  // Preserva candidates COMPLETI (con groundingMetadata) → sources lato frontend.
  const candidates = r.data?.candidates ?? [];
  const parts = candidates?.[0]?.content?.parts ?? [];
  const outText = parts.map((p: any) => p?.text ?? "").join("");
  // Come nel ramo bridge: nessun testo = nessuna risposta. finishReason/blockReason
  // spiegano perché (SAFETY, MAX_TOKENS, RECITATION…) e finiscono nei log.
  if (!outText.trim()) {
    const finishReason = candidates?.[0]?.finishReason ?? "n/d";
    const blockReason = r.data?.promptFeedback?.blockReason ?? "n/d";
    console.warn(`[ai-proxy] grounding: risposta vuota (finishReason=${finishReason}, blockReason=${blockReason})`);
    return corsJson(
      { error: `Il modello non ha prodotto una risposta (${finishReason}).`, retryable: true, transient: true },
      503,
    );
  }
  const usage = r.data?.usageMetadata ?? {};
  return corsJson({
    text: outText,
    candidates,
    usageMetadata: {
      promptTokenCount: usage.promptTokenCount ?? 0,
      candidatesTokenCount: usage.candidatesTokenCount ?? 0,
      totalTokenCount: usage.totalTokenCount ?? 0,
    },
    modelUsed: model,
    keyUsed: "gemini-grounding",
  });
}

// Risposta del ramo bridge nella shape attesa dal frontend (candidates sintetico).
function finalizeBridge(
  text: string,
  model: string,
  promptTokens: number,
  completionTokens: number,
  totalTokens: number,
  reasoningTokens = 0,
): Response {
  return corsJson({
    text,
    candidates: [{ content: { parts: [{ text }] } }],
    usageMetadata: {
      promptTokenCount: promptTokens,
      candidatesTokenCount: completionTokens,
      totalTokenCount: totalTokens || promptTokens + completionTokens,
      // Token di ragionamento (inclusi in candidatesTokenCount): utili per verificare che il
      // thinking sia davvero attivo e per stimarne il costo (fatturati come output).
      reasoningTokenCount: reasoningTokens,
    },
    modelUsed: model,
    keyUsed: "lovable",
  });
}
