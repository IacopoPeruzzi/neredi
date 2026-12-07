#!/usr/bin/env tsx
// Script one-shot: RI-EMBEDDA tutti i chunk RAG esistenti dei documenti (document_chunks) con il modello LOCALE di embedding.
//
// QUANDO: dopo aver cambiato modello di embedding (secret LOCAL_EMBED_MODEL dell'Edge Function `embed`). Cambiando modello lo spazio
// vettoriale cambia → i vettori vecchi non sono confrontabili con le nuove domande. content_tsv (BM25) non è toccato.
// Va usato LO STESSO modello dell'Edge Function `embed` e dell'indice della wiki (scripts/wiki-index/build.ts).
//
// Eseguire con: npx tsx scripts/reembed-chunks.ts   (sul PC con il modello locale acceso)
//
// Richiede nel .env (o come variabili d'ambiente):
//   VITE_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY   ← Dashboard Supabase → Settings → API → service_role
// e, se diversi dai predefiniti, NEREDI_EMBED_URL / NEREDI_EMBED_MODEL / NEREDI_EMBED_API_KEY (vedi scripts/wiki-index/embed.ts).

import { createClient } from '@supabase/supabase-js';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from 'dotenv';
import { embedTexts, MODEL as EMBED_MODEL, DIM, BATCH } from './wiki-index/embed';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
config({ path: path.join(ROOT, '.env') });

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error(
    '❌  Mancano variabili d\'ambiente. Aggiungi al .env:\n' +
    '      VITE_SUPABASE_URL=https://xxx.supabase.co\n' +
    '      SUPABASE_SERVICE_ROLE_KEY=eyJ...'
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

// Embedding con il modello locale (stesso client dell'Edge Function `embed`): 1024 valori verificati, nessun adattamento.
const embedBatch = (inputs: string[]) => embedTexts(inputs, { fetchImpl: (url, init) => fetch(url, init), log: () => {} });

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
