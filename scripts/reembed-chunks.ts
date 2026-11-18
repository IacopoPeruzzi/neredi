#!/usr/bin/env tsx
// Script one-shot: RI-EMBEDDA tutti i chunk RAG esistenti (document_chunks) con
// il nuovo modello del Lovable AI Gateway (gemini-embedding-001, 1024 dim).
//
// PERCHÉ: prima gli embedding erano bge-m3 (HuggingFace). Cambiando modello lo
// spazio vettoriale cambia → i vettori vecchi non sono confrontabili con le nuove
// query. Va rigenerato l'embedding di OGNI chunk una volta sola, dopo il deploy
// della edge function `embed` aggiornata. content_tsv (BM25) non è toccato.
//
// Eseguire con: npx tsx scripts/reembed-chunks.ts
//
// Passa dal BRIDGE llm-gateway (non dal gateway Lovable diretto): la LOVABLE_API_KEY
// non è disponibile fuori da Lovable Cloud. Lo script chiama il bridge come fanno
// le edge function, con lo shared secret.
//
// Richiede nel .env (o come variabili d'ambiente):
//   VITE_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY   ← Dashboard Supabase → Settings → API → service_role
//   LLM_BRIDGE_URL              ← URL della function llm-gateway su Lovable Cloud
//   LLM_BRIDGE_SECRET           ← shared secret del bridge

import { createClient } from '@supabase/supabase-js';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
config({ path: path.join(ROOT, '.env') });

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const BRIDGE_URL = process.env.LLM_BRIDGE_URL ?? '';
const BRIDGE_SECRET = process.env.LLM_BRIDGE_SECRET ?? '';
const EMBED_MODEL = process.env.RAG_EMBED_MODEL ?? 'google/gemini-embedding-001';
const DIM = 1024;
const BATCH = 50; // input per chiamata embeddings

if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !BRIDGE_URL || !BRIDGE_SECRET) {
  console.error(
    '❌  Mancano variabili d\'ambiente. Aggiungi al .env:\n' +
    '      VITE_SUPABASE_URL=https://xxx.supabase.co\n' +
    '      SUPABASE_SERVICE_ROLE_KEY=eyJ...\n' +
    '      LLM_BRIDGE_URL=https://<lovable-cloud>/functions/v1/llm-gateway\n' +
    '      LLM_BRIDGE_SECRET=...'
  );
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

interface ChunkRow {
  id: number;
  content_with_context: string;
}

// Formatta un vettore nel literal pgvector: '[0.1,0.2,...]'.
function toVectorLiteral(vec: number[]): string {
  return `[${vec.join(',')}]`;
}

async function embedBatch(inputs: string[]): Promise<number[][]> {
  const resp = await fetch(BRIDGE_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${BRIDGE_SECRET}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'embed', model: EMBED_MODEL, input: inputs, dimensions: DIM }),
  });
  const text = await resp.text();
  if (!resp.ok) throw new Error(`Bridge embed ${resp.status}: ${text.slice(0, 400)}`);
  const data = JSON.parse(text);
  // Il bridge ritorna { embeddings: number[][] } già ordinati.
  const rows: number[][] = Array.isArray(data?.embeddings) ? data.embeddings : [];
  return rows.map((e) => {
    const v = Array.isArray(e) ? e : [];
    // Difensivo: adegua a DIM se il gateway ignora `dimensions`.
    if (v.length > DIM) return v.slice(0, DIM);
    if (v.length < DIM) return [...v, ...new Array(DIM - v.length).fill(0)];
    return v;
  });
}

async function main() {
  console.log('🔎  Conteggio chunk da ri-embeddare…');
  const { count, error: countErr } = await supabase
    .from('document_chunks')
    .select('id', { count: 'exact', head: true });
  if (countErr) throw countErr;
  console.log(`📦  Totale chunk: ${count ?? 0}`);

  let processed = 0;
  let lastId = 0;
  const PAGE = 500; // righe lette per pagina (keyset su id)

  while (true) {
    const { data, error } = await supabase
      .from('document_chunks')
      .select('id, content_with_context')
      .gt('id', lastId)
      .order('id', { ascending: true })
      .limit(PAGE);
    if (error) throw error;
    const rows = (data ?? []) as ChunkRow[];
    if (rows.length === 0) break;

    for (let i = 0; i < rows.length; i += BATCH) {
      const batch = rows.slice(i, i + BATCH);
      const inputs = batch.map((r) => r.content_with_context || '');
      const embeddings = await embedBatch(inputs);

      // Update sequenziale (una riga per volta) per aggiornare la colonna vector.
      await Promise.all(
        batch.map((row, j) =>
          supabase
            .from('document_chunks')
            .update({ embedding: toVectorLiteral(embeddings[j]) })
            .eq('id', row.id)
            .then(({ error: upErr }) => {
              if (upErr) throw new Error(`Update chunk ${row.id} fallito: ${upErr.message}`);
            })
        )
      );

      processed += batch.length;
      console.log(`   ↳ ri-embeddati ${processed}/${count ?? '?'}`);
    }

    lastId = rows[rows.length - 1].id;
  }

  console.log(`✅  Completato: ${processed} chunk ri-embeddati con ${EMBED_MODEL} (${DIM} dim).`);
  console.log('   Suggerimento: dopo il re-embed, esegui in SQL "REINDEX INDEX idx_document_chunks_embedding;"');
}

main().catch((e) => {
  console.error('❌  Errore:', e?.message || e);
  process.exit(1);
});
