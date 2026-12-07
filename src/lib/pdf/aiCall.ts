// Wrapper sottile sull'edge function ai-proxy con tipi puliti e AbortSignal.
// Usato da analyzeDocuments e da qualsiasi altro modulo che voglia una
// singola chiamata Gemini senza dover gestire il fallback a 2 chiavi
// (quello lo fa già l'edge function).

import { supabase } from "../../integrations/supabase/external";
import { MODEL_PDF_TEXT } from "../../config/constants";
import type { NameMask } from "../privacy/patientName";

const supabaseClient: any = supabase;

// Controllo del "thinking" (reasoning) di Gemini 2.5 tramite il campo unificato OpenRouter
// `reasoning`, inoltrato fino al gateway Lovable. NB: flash-lite ha il thinking OFF di default
// (serve opt-in via effort o max_tokens); flash lo ha ON di default. `reasoning_effort`
// (OpenAI-style) NON funziona per i modelli google/* sul gateway → si usa `reasoning`.
export interface ReasoningConfig {
  effort?: "low" | "medium" | "high"; // low≈20% / medium≈50% / high≈80% del budget max
  max_tokens?: number;                // budget esplicito di token di ragionamento
  enabled?: boolean;                  // false = forza OFF
  exclude?: boolean;                  // true = pensa ma non restituisce il testo di reasoning
}

export interface CallGeminiOptions {
  model?: string;
  contents: any;
  systemInstruction?: string;
  temperature?: number;
  /** Tetto dei token di risposta (inoltrato da `ai-proxy`): per l'estrazione di documenti lunghi la risposta di default può troncare il JSON. */
  maxOutputTokens?: number;
  responseMimeType?: string;
  signal?: AbortSignal;
  // Se true, disabilita il "thinking" di Gemini 2.5 (thinkingBudget:0): i token
  // di ragionamento interno sono fatturati come output. Usare per task meccanici
  // (es. trascrizione testo) dove il ragionamento non migliora il risultato.
  // NB: INERTE sul path bridge Lovable (non inoltrato); usare `reasoning` per il controllo reale.
  disableThinking?: boolean;
  // Attiva/controlla il thinking sul path bridge (inoltrato fino al gateway).
  reasoning?: ReasoningConfig;
  // Nome del paziente da non inviare: nel testo diventa «[PAZIENTE]» e nella risposta torna il nome vero (le immagini non si possono mascherare).
  nameMask?: NameMask | null;
}

export interface CallGeminiResult {
  text: string;
  /** Provenienza della risposta: "local" per il modello locale di NeReDi ("free"/"billing" erano le chiavi Gemini di DiDi). */
  keyUsed: string;
  inputTokens: number;
  outputTokens: number;
}

export type AiErrorKind = "credits" | "auth" | "rate_limit" | "server" | "network" | "client";

/** Errore di una chiamata ad `ai-proxy`, con lo status HTTP reale (0 = nessuna risposta: rete). */
export class AiCallError extends Error {
  readonly status: number;
  readonly kind: AiErrorKind;
  constructor(message: string, status: number) {
    super(message);
    this.name = "AiCallError";
    this.status = status;
    this.kind =
      status === 402 ? "credits" : status === 401 || status === 403 ? "auth" : status === 429 ? "rate_limit" : status >= 500 ? "server" : status === 0 ? "network" : "client";
  }
  /** Ha senso che l'utente riprovi più tardi (non cambia nulla ripetere subito). */
  get transient(): boolean {
    return this.kind === "rate_limit" || this.kind === "server" || this.kind === "network";
  }
}

// Solo per compatibilità con errori che portano lo status nel messaggio ("503 Service Unavailable").
function statusFromMessage(msg: unknown): number {
  const m = /\b(4\d\d|5\d\d)\b/.exec(String(msg ?? ""));
  return m ? Number(m[1]) : 0;
}

export async function callGeminiOnce(opts: CallGeminiOptions): Promise<string> {
  const result = await callGeminiWithMeta(opts);
  return result.text;
}

export async function callGeminiWithMeta(opts: CallGeminiOptions): Promise<CallGeminiResult> {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (!session?.access_token) {
    throw new Error("Autenticazione richiesta per usare Gemini.");
  }

  const config: Record<string, unknown> = {};
  const mk = opts.nameMask;
  if (opts.systemInstruction) config.systemInstruction = mk ? mk.mask(opts.systemInstruction) : opts.systemInstruction;
  if (typeof opts.temperature === "number") config.temperature = opts.temperature;
  if (opts.responseMimeType) config.responseMimeType = opts.responseMimeType;
  if (typeof opts.maxOutputTokens === "number") config.maxOutputTokens = opts.maxOutputTokens;
  if (opts.disableThinking) config.thinkingConfig = { thinkingBudget: 0 };
  if (opts.reasoning) config.reasoning = opts.reasoning;

  const body = {
    model: opts.model || MODEL_PDF_TEXT,
    contents: mk ? mk.maskContents(opts.contents) : opts.contents,
    config,
  };

  // Nessun retry automatico sul client (T5.7): il retry/escalation dei modelli vive in `ai-proxy` e un secondo livello
  // moltiplicherebbe le chiamate a pagamento. Qui si CLASSIFICA l'esito con lo status reale, così chi chiama sa se ha senso
  // fermarsi (crediti finiti, accesso scaduto) o far riprovare l'utente (rete, 5xx, troppe richieste).
  if (opts.signal?.aborted) throw new Error("Operazione annullata");
  let invoked: { data: any; error: any };
  try {
    invoked = await supabaseClient.functions.invoke("ai-proxy", { body });
  } catch (e: any) {
    if (e?.name === "AbortError") throw e;
    throw new AiCallError(`ai-proxy: ${String(e?.message || e)}`, 0);
  }
  const { data, error } = invoked;
  if (error) {
    // supabase-js: FunctionsHttpError espone la Response in `error.context` (status reale); gli altri errori sono di rete.
    const status = Number(error.context?.status) || statusFromMessage(error.message);
    throw new AiCallError(`ai-proxy: ${error.message || "errore"}`, status);
  }
  if (data?.error) throw new AiCallError(String(data.error), Number(data.status) || 0);
  const text: string = data?.text || "";
  return {
    text: mk ? mk.unmask(text, { json: opts.responseMimeType === "application/json" }) : text,
    keyUsed: data?.keyUsed || "free",
    inputTokens: data?.usageMetadata?.promptTokenCount || 0,
    outputTokens: data?.usageMetadata?.candidatesTokenCount || 0,
  };
}
