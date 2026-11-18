// Supabase Edge Function: /functions/v1/contextualize
// Contextual Retrieval (Anthropic, 2024 → standard 2026).
// Per ogni chunk di un documento, genera un BREVE contesto (1-2 frasi)
// che prependiamo al chunk prima dell'embedding. Questo riduce del 35% i
// retrieval failures (chunk persi quando separati dal contesto originale).
//
// Modello: Gemini 2.5 Flash Lite (veloce, economico, sufficiente per questo task).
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
import { callBridgeChat, isTransientBridgeError } from "../_shared/bridge-client.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

// Modello primario configurabile (secret Supabase: MODEL_CONTEXTUALIZE) +
// modello "full" di emergenza (MODEL_FALLBACK_FULL). Default: lite + flash.
// L'inferenza passa dal Lovable AI Gateway (LOVABLE_API_KEY).
const MODEL = Deno.env.get("MODEL_CONTEXTUALIZE") ?? "gemini-2.5-flash-lite";
const FALLBACK_FULL_MODEL = Deno.env.get("MODEL_FALLBACK_FULL") ?? "gemini-2.5-flash";
// Il fallback full si usa SOLO quando il primario dà un errore transient del gateway.
const MODEL_CHAIN = [MODEL, FALLBACK_FULL_MODEL];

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

// Contestualizzazione via bridge llm-gateway. Task meccanico: temperature 0,
// output JSON. Prova il primario; su errore transient passa al full.
async function callLLM(prompt: string): Promise<string> {
  let lastErr = "";
  for (const model of MODEL_CHAIN) {
    const r = await callBridgeChat({
      model,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.0,
      jsonMode: true,
    });
    if (r.ok) return r.content;
    lastErr = `${r.status}: ${String(r.errorText).slice(0, 300)}`;
    // Cambiamo modello solo per errori transient; 400/402/ecc. no.
    if (!isTransientBridgeError(r.status)) break;
    console.warn(`[contextualize] modello "${model}" errore ${r.status}, provo successivo`);
  }
  throw new Error(`Bridge llm-gateway fallito su tutti i modelli. Ultimo errore: ${lastErr}`);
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
  // FIX 21/06/2026: aumentato limite da 20 a 100 chunks per supportare ingestion
  // di documenti grandi (PDF 512+ pagine → 40-50 chunks). Gemini Flash supporta
  // fino a 100 input per chiamata.
  if (chunks.length > 100) {
    return corsJson({
      error: `Troppi chunk in un singolo batch (${chunks.length} > 100). Dividi il batch.`,
    }, 400);
  }
  // FIX 21/06/2026: documentText lungo viene troncato invece di rifiutare.
  // Limite Gemini Flash input è ~60k char (1M token ≈ 4M char, ma prompt + output
  // + chunks consumano il budget). Per doc 512 pagine, il summary aggregato può
  // superare 60k. La qualità del contesto degrada leggermente (chunk senza
  // coda del doc) ma è accettabile.
  const MAX_DOC_LENGTH = 60000;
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

${truncatedDoc}${docWasTruncated ? "\n\n[... documento troncato per limite input Gemini Flash ...]" : ""}
</documento>

${chunksBlock}

Per ogni chunk sopra, scrivi un contesto di 1-2 frasi (50-100 parole in italiano) che spieghi DOVE si trova quel chunk nel documento e QUALE informazione contiene. Il contesto verrà prependuto al chunk prima dell'embedding per migliorare il retrieval.

Regole:
- Non ripetere il contenuto del chunk, solo il SUO posto nel documento
- Includi: nome doc, pagine/sezioni rilevanti se visibili nel testo, tipo di contenuto (referto, anamnesi, perizia, ecc.)
- Sii sintetico: 1-2 frasi, max 100 parole
- Scrivi in italiano

Rispondi ESCLUSIVAMENTE con un JSON valido: array di stringhe, una per chunk, nello stesso ordine. Esempio: ["contesto chunk 0...", "contesto chunk 1..."]`;

  try {
    const rawText = await callLLM(prompt);

    // Parse JSON dalla risposta Gemini
    let contexts: string[];
    try {
      const parsed = JSON.parse(rawText);
      if (Array.isArray(parsed)) {
        contexts = parsed.map((c: any) => String(c ?? ""));
      } else if (Array.isArray(parsed?.contexts)) {
        contexts = parsed.contexts.map((c: any) => String(c ?? ""));
      } else {
        throw new Error("Formato JSON non valido: atteso array di stringhe");
      }
    } catch (parseErr) {
      return corsJson({
        error: `Gemini ha risposto ma il JSON non è parsabile: ${(parseErr as Error).message}. Raw: ${rawText.slice(0, 300)}`,
      }, 502);
    }

    if (contexts.length !== chunks.length) {
      return corsJson({
        error: `Numero di contesti (${contexts.length}) non corrisponde a numero di chunk (${chunks.length}).`,
      }, 502);
    }

    return corsJson({ contexts });
  } catch (e) {
    const msg = (e as Error).message || String(e);
    // Errore transient del gateway su tutti i modelli → 503 retryable.
    const transient = /\b(429|500|502|503|504)\b/.test(msg);
    return corsJson(
      { error: msg, retryable: transient, transient },
      transient ? 503 : 500,
    );
  }
});