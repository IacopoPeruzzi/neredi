// Supabase Edge Function: /functions/v1/embed
// Genera embedding vettoriali per il RAG con il MODELLO LOCALE di NeReDi (API compatibile OpenAI: Ollama, LM Studio,
// llama.cpp server, vLLM), tramite supabase/functions/_shared/local-embed.ts. In DiDi passava dal ponte Lovable → Gemini.
//
// Secret (Supabase → Edge Functions → Secrets):
//   LOCAL_EMBED_URL      (predefinito: LOCAL_LLM_URL) base dell'API raggiungibile DA SUPABASE, es. https://<tunnel-del-pc>/v1 (localhost NON funziona
//                        se le Edge Function girano nel cloud: serve un indirizzo pubblico protetto, o lo stack Supabase sul PC)
//   LOCAL_EMBED_MODEL    predefinito bge-m3 (1024 valori nativi = colonne pgvector(1024), nessun troncamento)
//   LOCAL_EMBED_API_KEY  facoltativa: inviata come Authorization: Bearer
// ATTENZIONE: domande della chat, documenti del paziente (index-document) e indice della wiki (scripts/wiki-index/build.ts)
// devono usare LO STESSO modello. Cambiandolo si rifanno l'indice della wiki e i chunk dei documenti.
//
// Per chunking, il client manda { inputs: ["chunk 1", "chunk 2", ...] } (batch).
//
// Auth: JWT utente (Authorization: Bearer <access_token>).
//
// Output: { embeddings: number[][], model: string, dimensions: number, count: number }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { denyIfNotApproved } from "../_shared/access.ts";
import { callLocalEmbeddings, DEFAULT_EMBED_MODEL, EMBED_DIM, INVALID_RESPONSE } from "../_shared/local-embed.ts";

// Di solito embedding e chat stanno sullo stesso server locale: se LOCAL_EMBED_URL/API_KEY mancano si usano quelli della chat (LOCAL_LLM_*).
const LOCAL_EMBED_URL = Deno.env.get("LOCAL_EMBED_URL") || Deno.env.get("LOCAL_LLM_URL") || "";
const LOCAL_EMBED_MODEL = Deno.env.get("LOCAL_EMBED_MODEL") || DEFAULT_EMBED_MODEL;
const LOCAL_EMBED_API_KEY = Deno.env.get("LOCAL_EMBED_API_KEY") || Deno.env.get("LOCAL_LLM_API_KEY") || undefined;

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";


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
  if (req.method !== "POST") {
    return corsJson({ error: "Method not allowed" }, 405);
  }

  // 1) JWT check (solo utenti autenticati possono generare embeddings)
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: { user }, error: authError } = await authClient.auth.getUser(token);
  if (authError || !user) {
    return corsJson({ error: "Autenticazione richiesta." }, 401);
  }

  // Fase 7: solo utenti approvati (is_approved() con il JWT dell'utente; chiuso per difetto).
  const denied = await denyIfNotApproved(createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: `Bearer ${token}` } } }), corsJson, "embed");
  if (denied) return denied;

  // 2) Parsing body
  let body: any;
  try {
    body = await req.json();
  } catch {
    return corsJson({ error: "Body JSON non valido." }, 400);
  }

  const inputs: string[] = Array.isArray(body?.inputs) ? body.inputs : [];
  if (inputs.length === 0) {
    return corsJson({ error: "Campo 'inputs' richiesto (array di stringhe non vuoto)." }, 400);
  }
  if (inputs.length > 100) {
    return corsJson({
      error: `Batch troppo grande (${inputs.length} > 100). Dividi in chunk più piccoli.`,
    }, 400);
  }
  for (const inp of inputs) {
    if (typeof inp !== "string" || inp.length === 0) {
      return corsJson({ error: "Tutti gli input devono essere stringhe non vuote." }, 400);
    }
    if (inp.length > 8000) {
      return corsJson({
        error: `Input troppo lungo (${inp.length} caratteri). Massimo 8000 caratteri per chunk.`,
      }, 400);
    }
  }

  // 3) Modello locale. La dimensione (1024) e il numero di vettori sono già verificati da callLocalEmbeddings: niente adattamenti.
  const r = await callLocalEmbeddings(inputs, { baseUrl: LOCAL_EMBED_URL, model: LOCAL_EMBED_MODEL, apiKey: LOCAL_EMBED_API_KEY }, fetch);
  if (!r.ok) {
    console.error(`[embed] FAILED: status=${r.status}, message=${String(r.errorText).slice(0, 400)}`);
    const status = r.status === 0 || r.status === INVALID_RESPONSE || r.status >= 500 ? 502 : 500;
    return corsJson({ error: r.errorText ?? "Errore del modello locale di embedding", status: r.status }, status);
  }
  const embeddings = r.embeddings;

  return corsJson({
    embeddings,
    model: LOCAL_EMBED_MODEL,
    dimensions: EMBED_DIM,
    count: embeddings.length,
    fallback_used: false, // manteniamo il campo per compatibilità coi consumer esistenti
  });
});
