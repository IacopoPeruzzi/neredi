// Supabase Edge Function: /functions/v1/ai-proxy
//
// Inferenza generativa di NeReDi (chat clinica ed estrazione dei documenti) sul MODELLO LOCALE, tramite l'API compatibile OpenAI
// (Ollama, LM Studio, llama.cpp server, vLLM). Verifica il JWT e l'approvazione dell'utente, poi passa a core.ts.
// In DiDi passava dal ponte Lovable (llm-gateway) e, per la ricerca web, da Gemini nativo: entrambi tolti.
//
// Secret (Supabase → Edge Functions → Secrets), condivisi con contextualize ed embed:
//   LOCAL_LLM_URL                 base dell'API raggiungibile DA SUPABASE, es. https://<tunnel-del-pc>/v1 (localhost non funziona se le
//                                 Edge Function girano nel cloud)
//   LOCAL_LLM_MODEL               modello di base (obbligatorio)
//   LOCAL_LLM_MODEL_CHAT          facoltativo: modello della chat clinica (predefinito: LOCAL_LLM_MODEL)
//   LOCAL_LLM_MODEL_VISION        facoltativo: modello con visione per le pagine scansionate (predefinito: LOCAL_LLM_MODEL, che allora
//                                 deve saper leggere le immagini)
//   LOCAL_LLM_API_KEY             facoltativa: Authorization: Bearer
//   LOCAL_LLM_JSON_MODE           `json_object` (predefinito) o `none` per i server che non accettano response_format (LM Studio)
//   LOCAL_LLM_TIMEOUT_MS          attesa massima di una risposta (predefinito 120000): resta sotto il limite di durata delle Edge Function
//   MODEL_CHAT                    etichetta con cui il frontend chiede la chat (= VITE_MODEL_CHAT; predefinita gemini-3.1-flash-lite)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { denyIfNotApproved } from "../_shared/access.ts";
import { localLlmFromEnv } from "../_shared/local-llm.ts";
import { DEFAULT_CHAT_LABEL } from "../_shared/models.ts";
import { handleInference } from "./core.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const { cfg, models } = localLlmFromEnv((k) => Deno.env.get(k));
const CHAT_LABEL = Deno.env.get("MODEL_CHAT") || DEFAULT_CHAT_LABEL;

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

async function handleRequest(req: Request): Promise<Response> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: { user }, error: authError } = await authClient.auth.getUser(token);
  if (authError || !user) {
    return corsJson({ error: "Autenticazione richiesta: effettua il login per usare l'AI." }, 401);
  }

  // Solo utenti approvati (is_approved() con il JWT dell'utente; chiuso per difetto).
  const denied = await denyIfNotApproved(createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: `Bearer ${token}` } } }), corsJson, "ai-proxy");
  if (denied) return denied;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return corsJson({ error: "Body JSON non valido." }, 400);
  }

  const r = await handleInference(body, { cfg, models, chatLabel: CHAT_LABEL, fetchImpl: fetch, log: (m) => console.warn(m) });
  return corsJson(r.body, r.status);
}
