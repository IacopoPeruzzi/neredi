// Supabase Edge Function: /functions/v1/rag-search
// Hybrid search (dense + BM25) fusa con RRF.
// Pipeline:
//   1. Embed query con bge-m3 (via /embed)
//   2. Hybrid search (cosine + BM25 con RRF) via RPC match_chunks_hybrid
//   3. Return dei primi top-N in ordine RRF
//
// Niente reranker (issue #20). Quello precedente (`Supabase.ai.Session(...).rerank()`)
// non è mai esistito: falliva a ogni chiamata e si ripiegava in silenzio su RRF. Un rerank
// via Gemini (3.1/3.5-flash-lite) è stato misurato su 164 domande: riordina gli stessi 8
// chunk senza cambiarne l'insieme (passaggio giusto nei primi 8: 78% con e senza), e il
// client li passa TUTTI alla chat → +1-3 s a domanda per niente.
//
// Auth: JWT utente.
// Body: { query: string, patientId: string, topK?: int = 30, topN?: int = 8, includeWiki?: boolean }
// Output: { chunks: Array<{content, documentId, documentName, pageStart, pageEnd, contextPrefix, score}>, wikiChunks?: Array<{source, articleTitle, content, similarity, …}> }
// `includeWiki` (Fase 6b): cerca anche nella wiki di riferimento riusando la STESSA query già incorporata (nessuna chiamata AI in più) e
// restituisce al massimo 3 chunk sopra la soglia di somiglianza, separati dai documenti del paziente. Un errore della wiki non rompe il resto.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { denyIfNotApproved } from "../_shared/access.ts";
import { parseThreshold, selectWikiChunks, withTimeout, WIKI_TIMEOUT_MS } from "./wiki.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const WIKI_MIN_SIMILARITY = parseThreshold(Deno.env.get("RAG_WIKI_MIN_SIMILARITY"));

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

// Chiama un'altra edge function Supabase via invoke, inoltrando il JWT utente (embed verifica auth.getUser(token)).
async function invokeEdgeFunction<T>(
  client: any,
  functionName: string,
  body: any,
  userToken: string,
): Promise<T> {
  const { data, error } = await client.functions.invoke(functionName, {
    body,
    headers: { Authorization: `Bearer ${userToken}` },
  });
  if (error) {
    throw new Error(`Edge function ${functionName} failed: ${error.message || JSON.stringify(error)}`);
  }
  if (data?.error) {
    throw new Error(`Edge function ${functionName} returned error: ${data.error}`);
  }
  return data as T;
}

interface HybridCandidate {
  id: number;
  document_id: string;
  document_name: string;
  chunk_index: number;
  page_start: number | null;
  page_end: number | null;
  content: string;
  context_prefix: string;
  rrf_score: number;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") {
    return corsJson({ error: "Method not allowed" }, 405);
  }

  // 1) JWT check
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: { user }, error: authError } = await userClient.auth.getUser(token);
  if (authError || !user) {
    return corsJson({ error: "Autenticazione richiesta." }, 401);
  }

  // Fase 7: solo utenti approvati (is_approved() con il JWT dell'utente; chiuso per difetto).
  const denied = await denyIfNotApproved(createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: `Bearer ${token}` } } }), corsJson, "rag-search");
  if (denied) return denied;

  // 2) Client con il JWT dell'UTENTE (RLS attiva, S3): l'RPC match_chunks_hybrid è SECURITY INVOKER, quindi i chunk di un altro
  // utente non vengono mai restituiti, qualunque `patientId` venga passato. Nessuna service role in questa funzione.
  const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: `Bearer ${token}` } } });

  // 3) Parsing body
  let body: any;
  try {
    body = await req.json();
  } catch {
    return corsJson({ error: "Body JSON non valido." }, 400);
  }

  const query = String(body?.query ?? "").trim();
  const patientId = String(body?.patientId ?? "").trim();
  const topK = Number(body?.topK ?? 30);
  const topN = Number(body?.topN ?? 8);

  if (!query) return corsJson({ error: "Campo 'query' richiesto." }, 400);
  if (!patientId) return corsJson({ error: "Campo 'patientId' richiesto." }, 400);
  if (topK < 1 || topK > 100) return corsJson({ error: "topK fuori range (1-100)." }, 400);
  if (topN < 1 || topN > 30) return corsJson({ error: "topN fuori range (1-30)." }, 400);
  if (topN > topK) return corsJson({ error: "topN deve essere <= topK." }, 400);

  try {
    // ── Stage 1: embed query con bge-m3 ────────────────────────────────────
    // Retry su transient (embed gira su HF/Gemini, soggetti a sovraccarico).
    let embedResult: { embeddings: number[][]; dimensions: number } | null = null;
    let embedErr: Error | null = null;
    for (let attempt = 0; attempt <= 2; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 1000 * attempt));
      try {
        embedResult = await invokeEdgeFunction<{
          embeddings: number[][];
          dimensions: number;
        }>(db, "embed", { inputs: [query] }, token);
        break;
      } catch (e) {
        embedErr = e as Error;
      }
    }
    if (!embedResult) throw embedErr ?? new Error("Embed query fallito");
    const queryEmbedding = embedResult.embeddings[0];
    if (!queryEmbedding || queryEmbedding.length !== embedResult.dimensions) {
      throw new Error(
        `Embedding query non valido: atteso ${embedResult.dimensions} dim, ricevuto ${queryEmbedding?.length}`,
      );
    }

    // ── Wiki (Fase 6b, opzionale): stessa query incorporata, ricerca per somiglianza coseno, soglia, massimo 3 chunk ─────────────
    let wikiChunks: ReturnType<typeof selectWikiChunks> | undefined;
    if (body?.includeWiki === true) {
      wikiChunks = [];
      try {
        const { data: wikiRows, error: wikiErr } = await withTimeout(db.rpc("match_wiki_chunks", { query_embedding: queryEmbedding, match_count: 6 }), WIKI_TIMEOUT_MS);
        if (wikiErr) console.error(`[rag-search] wiki non disponibile: ${wikiErr.message?.slice(0, 300)}`);
        else wikiChunks = selectWikiChunks(wikiRows, WIKI_MIN_SIMILARITY);
      } catch (e) {
        console.error(`[rag-search] wiki non disponibile: ${(e as Error).message?.slice(0, 300)}`);
      }
    }

    // ── Stage 2: hybrid search (dense + BM25) con RRF ─────────────────────
    const { data: candidates, error: rpcError } = await db.rpc(
      "match_chunks_hybrid",
      {
        query_embedding: queryEmbedding,
        query_text: query,
        match_patient_id: patientId,
        match_count: topK,
        rrf_k: 60,
      },
    );
    if (rpcError) {
      throw new Error(`RPC match_chunks_hybrid failed: ${rpcError.message}`);
    }
    if (!candidates || candidates.length === 0) {
      return corsJson({ chunks: [], ...(wikiChunks ? { wikiChunks } : {}), note: "Nessun chunk trovato per questo paziente/query." });
    }

    const finalChunks = candidates.slice(0, topN).map((c: HybridCandidate) => ({
      documentId: c.document_id,
      documentName: c.document_name,
      chunkIndex: c.chunk_index,
      pageStart: c.page_start,
      pageEnd: c.page_end,
      contextPrefix: c.context_prefix,
      content: c.content,
      score: c.rrf_score,
    }));

    return corsJson({
      chunks: finalChunks,
      ...(wikiChunks ? { wikiChunks } : {}),
      stats: {
        candidates_retrieved: candidates.length,
        final_returned: finalChunks.length,
      },
    });
  } catch (e) {
    // RAG è un MIGLIORAMENTO opzionale, non un requisito: se la pipeline non è
    // disponibile (es. documenti non ancora indicizzati in document_chunks, embed
    // non configurato, RPC non pronta) NON restituiamo 500 — il client deve poter
    // proseguire col contesto completo. Torniamo chunks vuoti + nota diagnostica,
    // così la chat non si blocca e l'errore reale resta nei log server.
    console.error(`[rag-search] degradato a vuoto: ${(e as Error).message?.slice(0, 500)}`);
    return corsJson({ chunks: [], note: "RAG non disponibile (indicizzazione assente o pipeline non pronta)." });
  }
});