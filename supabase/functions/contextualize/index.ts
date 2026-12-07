// Supabase Edge Function: /functions/v1/contextualize
// Contextual Retrieval (Anthropic, 2024 → standard 2026).
// Per ogni chunk di un documento, genera un BREVE contesto (1-2 frasi)
// che prependiamo al chunk prima dell'embedding. Questo riduce del 35% i
// retrieval failures (chunk persi quando separati dal contesto originale).
//
// Modello: quello LOCALE (secret LOCAL_LLM_MODEL_CONTEXTUALIZE, predefinito LOCAL_LLM_MODEL), via _shared/local-llm.ts.
//
// Pattern Anthropic: passo l'intero documento + il chunk specifico,
// chiedo al modello di generare un contesto che contestualizzi il chunk
// all'interno del documento. Costo input: documentSize + chunkSize.
//
// Auth: JWT utente (Authorization: Bearer <access_token>).
// Body: { documentName: string, documentText: string, chunks: string[] }
// Output: { contexts: string[] } dove ogni context ha 1-2 frasi in italiano.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { denyIfNotApproved } from "../_shared/access.ts";
import { callLocalChat, isTransientLlmError, localLlmFromEnv } from "../_shared/local-llm.ts";
import { parseContexts } from "./parse.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

const { cfg, models } = localLlmFromEnv((k) => Deno.env.get(k));
// Testo del documento passato al modello per dare il contesto ai chunk. Un modello locale ha una finestra di contesto più piccola di
// Gemini (e Ollama, se non lo si configura, ne usa una minuscola): oltre questo limite il documento si tronca. Configurabile.
const MAX_DOC_LENGTH = Number(Deno.env.get("LOCAL_LLM_CONTEXTUALIZE_MAX_CHARS")) || 24000;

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

// Contestualizzazione con il modello locale. Task meccanico: temperature 0, output JSON. Un secondo tentativo solo su errore
// transitorio (server in avvio, modello in caricamento), non su tempo scaduto.
async function callLLM(prompt: string): Promise<string> {
  let lastErr = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (attempt > 1) await new Promise((r) => setTimeout(r, 2000));
    const r = await callLocalChat({ model: models.contextualize, messages: [{ role: "user", content: prompt }], temperature: 0.0, jsonMode: true }, cfg, fetch);
    if (r.ok) return r.content;
    lastErr = `${r.status}: ${String(r.errorText).slice(0, 300)}`;
    if (r.timedOut || !isTransientLlmError(r.status)) break;
    console.warn(`[contextualize] modello "${models.contextualize}" errore ${r.status}, riprovo`);
  }
  throw new Error(`Modello locale non disponibile. Ultimo errore: ${lastErr}`);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") {
    return corsJson({ error: "Method not allowed" }, 405);
  }

  // 1) JWT check
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: { user }, error: authError } = await authClient.auth.getUser(token);
  if (authError || !user) {
    return corsJson({ error: "Autenticazione richiesta." }, 401);
  }

  // Fase 7: solo utenti approvati (is_approved() con il JWT dell'utente; chiuso per difetto).
  const denied = await denyIfNotApproved(createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: `Bearer ${token}` } } }), corsJson, "contextualize");
  if (denied) return denied;

  // 2) Parsing body
  let body: any;
  try {
    body = await req.json();
  } catch {
    return corsJson({ error: "Body JSON non valido." }, 400);
  }

  const documentName = String(body?.documentName ?? "documento");
  const documentText = String(body?.documentText ?? "");
  const chunks: string[] = Array.isArray(body?.chunks) ? body.chunks : [];

  if (documentText.length === 0) {
    return corsJson({ error: "Campo 'documentText' richiesto." }, 400);
  }
  if (chunks.length === 0) {
    return corsJson({ error: "Campo 'chunks' richiesto (array non vuoto)." }, 400);
  }
  // Al massimo 100 chunk per chiamata (documenti grandi: PDF di centinaia di pagine → 40-50 chunk).
  if (chunks.length > 100) {
    return corsJson({
      error: `Troppi chunk in un singolo batch (${chunks.length} > 100). Dividi il batch.`,
    }, 400);
  }
  // Documento lungo: si tronca invece di rifiutare (MAX_DOC_LENGTH, sopra). Il contesto dei chunk della coda degrada un poco: accettabile.
  let truncatedDoc = documentText;
  let docWasTruncated = false;
  if (documentText.length > MAX_DOC_LENGTH) {
    truncatedDoc = documentText.slice(0, MAX_DOC_LENGTH);
    docWasTruncated = true;
    console.warn(
      `[contextualize] documentText troncato: ${documentText.length} → ${MAX_DOC_LENGTH} char`,
    );
  }

  // 3) Prompt Anthropic-style: per ogni chunk, genera contesto di 1-2 frasi.
  // Output atteso: JSON array di stringhe (una per chunk).
  const chunksBlock = chunks
    .map((c, i) => `## CHUNK ${i}\n"""\n${c}\n"""`)
    .join("\n\n");

  const prompt = `<documento>
${documentName}
"""

${truncatedDoc}${docWasTruncated ? "\n\n[... documento troncato per limite di input del modello ...]" : ""}
</documento>

${chunksBlock}

Per ogni chunk sopra, scrivi un contesto di 1-2 frasi (50-100 parole in italiano) che spieghi DOVE si trova quel chunk nel documento e QUALE informazione contiene. Il contesto verrà prependuto al chunk prima dell'embedding per migliorare il retrieval.

Regole:
- Non ripetere il contenuto del chunk, solo il SUO posto nel documento
- Includi: nome doc, pagine/sezioni rilevanti se visibili nel testo, tipo di contenuto (referto, anamnesi, perizia, ecc.)
- Sii sintetico: 1-2 frasi, max 100 parole
- Scrivi in italiano

Rispondi ESCLUSIVAMENTE con un oggetto JSON valido con la chiave "contexts": un array di stringhe, una per chunk, nello stesso ordine. Esempio: {"contexts": ["contesto chunk 0...", "contesto chunk 1..."]}`;

  try {
    const rawText = await callLLM(prompt);

    const parsed = parseContexts(rawText);
    if (!parsed.ok) {
      return corsJson({ error: `Il modello ha risposto ma il JSON non è leggibile: ${parsed.reason}. Raw: ${rawText.slice(0, 300)}` }, 502);
    }
    const contexts = parsed.contexts;

    if (contexts.length !== chunks.length) {
      return corsJson({
        error: `Numero di contesti (${contexts.length}) non corrisponde a numero di chunk (${chunks.length}).`,
      }, 502);
    }

    return corsJson({ contexts });
  } catch (e) {
    const msg = (e as Error).message || String(e);
    // Modello locale spento, in caricamento o sovraccarico (stato 0/429/5xx) → 503 ritentabile.
    const transient = /errore: (0|429|5\d\d):/.test(msg);
    return corsJson(
      { error: msg, retryable: transient, transient },
      transient ? 503 : 500,
    );
  }
});