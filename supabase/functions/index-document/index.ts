// Supabase Edge Function: /functions/v1/index-document
// Indicizza un documento per il RAG: chunk testo → contextualize (prefisso LLM) → embed → document_chunks. Idempotente per (document_id):
// i chunk nuovi SOSTITUISCONO quelli vecchi in un'unica scrittura (T5.12): se qualcosa fallisce prima, l'indice precedente resta intatto.
// La logica sta in core.ts (provata offline); qui c'è solo il collegamento a Supabase e alle altre Edge Function.
//
// Auth: JWT utente (verifica ownership: il paziente e i chunk già presenti devono essere dell'utente).
// Body: { documentId, patientId, documentName, text, documentType? }
// Output: { ok: true, chunks, indexedUntil, totalChars } oppure { ok: false, error }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { denyIfNotApproved } from "../_shared/access.ts";
import { indexDocument, IndexError, type IndexDeps } from "./core.ts";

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

// Invoca un'altra edge function inoltrando il JWT dell'utente: le funzioni
// chiamate (embed, contextualize) verificano `auth.getUser(token)`, quindi NON
// possiamo usare la service-role key (non è un JWT utente) come Authorization.
async function invokeEdgeFunction<T>(client: any, fn: string, body: any, userToken: string): Promise<T> {
  const { data, error } = await client.functions.invoke(fn, {
    body,
    headers: { Authorization: `Bearer ${userToken}` },
  });
  if (error) throw new Error(`Edge function ${fn} failed: ${error.message || JSON.stringify(error)}`);
  if (data?.error) throw new Error(`Edge function ${fn} returned error: ${data.error}`);
  return data as T;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return corsJson({ error: "Method not allowed" }, 405);

  // 1) Auth utente
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: { user }, error: authError } = await userClient.auth.getUser(token);
  if (authError || !user) return corsJson({ error: "Autenticazione richiesta." }, 401);

  // Fase 7: solo utenti approvati (is_approved() con il JWT dell'utente; chiuso per difetto).
  const denied = await denyIfNotApproved(createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: `Bearer ${token}` } } }), corsJson, "index-document");
  if (denied) return denied;

  // 2) Tutte le operazioni sul database passano dal JWT dell'UTENTE (RLS attiva, come delete-patient-data): la funzione non usa più la
  // service role, quindi non può leggere né sovrascrivere i chunk di un altro utente nemmeno se due richieste si incrociano (S4).
  const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: `Bearer ${token}` } } });

  // 3) Body
  let body: any;
  try {
    body = await req.json();
  } catch {
    return corsJson({ error: "Body JSON non valido." }, 400);
  }
  const documentId = String(body?.documentId ?? "").trim();
  const patientId = String(body?.patientId ?? "").trim();
  const documentName = String(body?.documentName ?? "documento").trim();
  const documentType = body?.documentType ? String(body.documentType) : null;
  const text = String(body?.text ?? "");
  if (!documentId || !patientId) return corsJson({ error: "documentId e patientId richiesti." }, 400);
  if (!text.trim()) return corsJson({ ok: true, chunks: 0, note: "Nessun testo da indicizzare." });

  const deps: IndexDeps = {
    async patientOwner(id) {
      const { data, error } = await db.from("patients").select("user_id").eq("id", id).maybeSingle();
      if (error) throw new Error(`lettura paziente: ${error.message}`); // errore di lettura ≠ «paziente non trovato»: non si prosegue
      return data?.user_id ?? null;
    },
    async previousCount(id) {
      const { data, error } = await db.from("document_chunks").select("chunk_index").eq("document_id", id).order("chunk_index", { ascending: false }).limit(1).maybeSingle();
      if (error) throw new Error(`lettura chunk esistenti: ${error.message}`);
      return data ? Number(data.chunk_index) + 1 : 0;
    },
    async contextualize(name, docText, chunks) {
      const res = await invokeEdgeFunction<{ contexts: string[] }>(db, "contextualize", { documentName: name, documentText: docText, chunks }, token);
      return res?.contexts ?? [];
    },
    async embed(inputs) {
      const res = await invokeEdgeFunction<{ embeddings: number[][] }>(db, "embed", { inputs }, token);
      return res?.embeddings ?? [];
    },
    async upsertChunks(rows) {
      const { error } = await db.from("document_chunks").upsert(rows, { onConflict: "document_id,chunk_index" });
      return error ? error.message : null;
    },
    async deleteTail(id, userId, fromIndex) {
      const { error } = await db.from("document_chunks").delete().eq("document_id", id).eq("user_id", userId).gte("chunk_index", fromIndex);
      return error ? error.message : null;
    },
    now: () => performance.now(),
    log: (m) => console.log(m),
  };

  try {
    const r = await indexDocument(deps, { userId: user.id, documentId, patientId, documentName, documentType, text });
    return corsJson({ ok: true, ...r });
  } catch (e) {
    if (e instanceof IndexError && e.code === "forbidden") return corsJson({ error: e.message }, 403);
    // L'errore reale resta nei log server; al client solo messaggio generico.
    console.error(`[index-document] FAILED: ${(e as Error).message?.slice(0, 500)}`);
    return corsJson({ ok: false, error: "Indicizzazione non riuscita." }, 500);
  }
});
