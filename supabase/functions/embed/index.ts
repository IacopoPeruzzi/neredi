// Supabase Edge Function: /functions/v1/embed
// Genera embedding vettoriali per RAG via Lovable AI Gateway.
//
// Provider: Lovable AI Gateway → gemini-embedding-001 (configurabile via
// secret RAG_EMBED_MODEL). Output richiesto a 1024 dim (Matryoshka) per
// combaciare con la colonna pgvector(1024) esistente: nessun troncamento lato
// nostro, nessuna modifica di schema.
//
// Storia: prima usava BAAI/bge-m3 via HuggingFace (primary) + gemini-embedding-001
// nativo (fallback, troncato 3072→1024). Migrando su Lovable si consolida su un
// solo provider: niente HUGGINGFACE_TOKEN, niente chiavi Gemini, niente cascata.
// ATTENZIONE: cambiando modello di embedding lo spazio vettoriale cambia → i chunk
// già indicizzati (spazio bge-m3) vanno RI-EMBEDDATI una volta (vedi scripts/reembed).
//
// Per chunking, il client manda { inputs: ["chunk 1", "chunk 2", ...] } (batch).
//
// Auth: JWT utente (Authorization: Bearer <access_token>).
//
// Output: { embeddings: number[][], model: string, dimensions: number, count: number }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { denyIfNotApproved } from "../_shared/access.ts";
import { callBridgeEmbeddings, isCreditsExhausted } from "../_shared/bridge-client.ts";

// Nome modello a scopo telemetria nella risposta (il modello reale è scelto dal bridge).
const RAG_EMBED_MODEL = Deno.env.get("RAG_EMBED_MODEL") ?? "google/gemini-embedding-001";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

// Dimensione canonica: DEVE matchare la colonna pgvector (document_chunks.embedding).
const EXPECTED_DIM = 1024;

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

// Adegua un vettore alla dimensione attesa (difensivo: se il gateway ignora
// `dimensions` e restituisce la dim nativa, troncchiamo/paddiamo a EXPECTED_DIM).
function fitDimension(embedding: number[], targetDim: number): number[] {
  if (embedding.length === targetDim) return embedding;
  if (embedding.length > targetDim) return embedding.slice(0, targetDim);
  return [...embedding, ...new Array(targetDim - embedding.length).fill(0)];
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

  // 3) Chiama il bridge llm-gateway per gli embedding (dim 1024).
  const r = await callBridgeEmbeddings(inputs, EXPECTED_DIM);
  if (!r.ok) {
    if (isCreditsExhausted(r.status)) {
      return corsJson({ error: "Crediti AI Lovable esauriti. Riprova più tardi.", status: r.status }, 402);
    }
    console.error(`[embed] FAILED: status=${r.status}, message=${String(r.errorText).slice(0, 400)}`);
    return corsJson({ error: r.errorText ?? "Errore embeddings bridge", status: r.status }, r.status >= 500 ? 502 : 500);
  }

  if (r.embeddings.length !== inputs.length) {
    return corsJson({
      error: `Numero embedding (${r.embeddings.length}) diverso da input (${inputs.length}).`,
    }, 502);
  }

  // 4) Normalizza a EXPECTED_DIM e valida consistenza.
  const embeddings = r.embeddings.map((e) => fitDimension(e, EXPECTED_DIM));
  for (let i = 0; i < embeddings.length; i++) {
    if (embeddings[i].length !== EXPECTED_DIM) {
      return corsJson({
        error: `Dimensione inconsistente su embedding [${i}]: ${embeddings[i].length} != ${EXPECTED_DIM}`,
      }, 502);
    }
  }

  return corsJson({
    embeddings,
    model: RAG_EMBED_MODEL,
    dimensions: EXPECTED_DIM,
    count: embeddings.length,
    fallback_used: false, // manteniamo il campo per compatibilità coi consumer esistenti
  });
});
