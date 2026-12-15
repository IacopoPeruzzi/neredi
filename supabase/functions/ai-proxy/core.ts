// Logica di ai-proxy senza Deno né autenticazione (provata in core.test.ts): dal payload del frontend alla risposta, passando dal modello
// locale. index.ts verifica il JWT e l'approvazione dell'utente, poi chiama handleInference.
//
// Contratto INVARIATO per il frontend (src/hooks/useChat.ts, src/lib/pdf/aiCall.ts):
//   IN  { model, contents, config }  — formato Gemini: contents con parts {text} e {inlineData: immagine}, config con systemInstruction,
//                                      temperature, maxOutputTokens, responseMimeType, tools, reasoning
//   OUT { text, candidates, usageMetadata, modelUsed, keyUsed }  — oppure { error, retryable } con lo stato HTTP.
// `reasoning` (il «thinking» di Gemini) si inoltra solo al gateway Lovable AI (cfg.passReasoning); con un modello locale non ha un
// equivalente standard e si ignora: se il ragionamento arriva nel testo fra <think>, viene tolto (local-llm.ts).

import { geminiContentsToMessages } from "../_shared/messages.ts";
import { callLocalChat, hasImages, isTransientLlmError, toGeminiFinishReason, type FetchLike, type LocalLlmConfig, type LocalModels } from "../_shared/local-llm.ts";
import { pickLocalModel } from "../_shared/models.ts";

export interface ProxyDeps {
  cfg: LocalLlmConfig;
  models: LocalModels;
  chatLabel: string;
  fetchImpl: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  log?: (m: string) => void;
}

export interface ProxyResponse {
  status: number;
  body: Record<string, unknown>;
}

/** Tentativi sullo stesso modello: il secondo solo dopo un errore transitorio (server in avvio, modello in caricamento) o una risposta vuota. */
export const ATTEMPTS = 2;
export const RETRY_DELAY_MS = 2000;

// La ricerca web era il grounding Google Search di Gemini: con il modello locale non esiste.
export function wantsWebSearch(tools: unknown): boolean {
  if (!Array.isArray(tools)) return false;
  return tools.some((t) => !!t && typeof t === "object" && ("googleSearch" in t || "google_search" in t || "google_search_retrieval" in t));
}

export async function handleInference(body: unknown, d: ProxyDeps): Promise<ProxyResponse> {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const contents = b.contents;
  if (contents === undefined) return { status: 400, body: { error: "Campo 'contents' mancante." } };

  const config = (b.config && typeof b.config === "object" ? b.config : {}) as Record<string, unknown>;
  const tools = config.tools ?? b.tools;
  if (wantsWebSearch(tools)) {
    return {
      status: 501,
      body: { error: "La ricerca web non è disponibile: disattivala e invia di nuovo il messaggio.", retryable: false },
    };
  }

  const messages = geminiContentsToMessages(contents, config.systemInstruction);
  if (messages.length === 0) return { status: 400, body: { error: "Nessun contenuto valido in 'contents'." } };

  const model = pickLocalModel(String(b.model ?? "").trim(), hasImages(messages), d.models, d.chatLabel);
  const temperature = typeof config.temperature === "number" ? config.temperature : undefined;
  const maxTokens = typeof config.maxOutputTokens === "number" ? config.maxOutputTokens : undefined;
  const jsonMode = config.responseMimeType === "application/json";
  const reasoning = config.reasoning && typeof config.reasoning === "object" ? (config.reasoning as Record<string, unknown>) : undefined;
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  let lastStatus = 0;
  let lastError = "";
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    if (attempt > 1) await sleep(RETRY_DELAY_MS);
    const r = await callLocalChat({ model, messages, temperature, jsonMode, maxTokens, reasoning }, d.cfg, d.fetchImpl);
    if (r.ok && r.content.trim() !== "") {
      const finishReason = toGeminiFinishReason(r.finishReason);
      return {
        status: 200,
        body: {
          text: r.content,
          candidates: [{ content: { parts: [{ text: r.content }] }, finishReason }],
          usageMetadata: {
            promptTokenCount: r.promptTokens,
            candidatesTokenCount: r.completionTokens,
            totalTokenCount: r.totalTokens,
            reasoningTokenCount: 0,
          },
          modelUsed: model,
          keyUsed: d.cfg.provider === "lovable" ? "lovable" : "local",
        },
      };
    }
    if (r.ok) {
      // 200 senza testo (tutto ragionamento, troncamento, filtro): non è una risposta; si riprova una volta, poi errore ritentabile.
      lastStatus = 502;
      lastError = `risposta vuota dal modello «${model}» (finish_reason=${r.finishReason || "n/d"}, completion=${r.completionTokens})`;
      d.log?.(`[ai-proxy] ${lastError}`);
      continue;
    }
    lastStatus = r.status;
    lastError = r.errorText ?? "errore sconosciuto";
    d.log?.(`[ai-proxy] modello «${model}» errore ${r.status}: ${lastError.slice(0, 200)}`);
    // 402 = crediti Lovable AI esauriti: ritentare non serve.
    if (r.status === 402) return { status: 402, body: { error: "Crediti AI Lovable esauriti. Riprova più tardi.", retryable: false } };
    if (r.timedOut || !isTransientLlmError(r.status)) break;
  }

  const transient = lastStatus === 502 || isTransientLlmError(lastStatus);
  return {
    status: transient ? 503 : 502,
    body: { error: `ai-proxy: modello locale non disponibile (${lastStatus}): ${lastError.slice(0, 500)}`, retryable: transient, transient },
  };
}
