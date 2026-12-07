#!/usr/bin/env tsx
// Importa la wiki nella tabella wiki_articles (libreria dell'app, grafo, apertura degli articoli citati in chat).
// Legge con le STESSE regole dell'indice RAG (scripts/wiki-index/source.ts): id, titoli e categorie coincidono con wiki_chunks,
// così le citazioni [TITOLO] della chat aprono sempre l'articolo giusto. Rilanciarlo dopo ogni modifica della wiki, insieme a
// scripts/wiki-index/build.ts e publish.ts.
// Eseguire con: npx tsx scripts/seed-wiki.ts            (prova a secco: solo conteggi)
//               npx tsx scripts/seed-wiki.ts --apply    (scrive)
//
// Richiede nel .env (o come variabili d'ambiente):
//   VITE_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY   ← dalla Dashboard Supabase → Settings → API → service_role key

import { createClient } from '@supabase/supabase-js';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from 'dotenv';
import { loadWiki } from './wiki-index/source';
import { WIKI_SOURCES } from './wiki-index/paths';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

interface WikiRow {
  id: string;
  title: string;
  content: string;
  category: string;
  role: 'fisioterapista' | 'both';
  source_path: string;
}

const rows: WikiRow[] = loadWiki(WIKI_SOURCES).map((a) => ({
  id: a.id,
  title: a.title,
  content: a.content,
  category: a.category,
  role: 'fisioterapista',
  source_path: a.sourcePath,
}));

async function seed() {
  console.log(`📄  Trovati ${rows.length} articoli`);
  if (!process.argv.includes('--apply')) {
    console.log('Prova a secco: non ho scritto nulla. Aggiungi --apply per importare.');
    return;
  }

  // Carica .env dalla root del progetto
  config({ path: path.join(ROOT, '.env') });
  const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    console.error(
      '❌  Mancano le variabili d\'ambiente.\n' +
      '    Aggiungi al .env:\n' +
      '      VITE_SUPABASE_URL=https://xxx.supabase.co\n' +
      '      SUPABASE_SERVICE_ROLE_KEY=eyJ...'
    );
    process.exit(1);
  }
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  // Upsert in batch da 50
  const BATCH_SIZE = 50;
  let inserted = 0;
  let errors = 0;

  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE);
    const { error } = await supabase
      .from('wiki_articles')
      .upsert(batch, { onConflict: 'id' });

    if (error) {
      console.error(`❌  Errore nel batch ${i / BATCH_SIZE + 1}:`, error.message);
      errors += batch.length;
    } else {
      inserted += batch.length;
      console.log(`✅  Batch ${Math.floor(i / BATCH_SIZE) + 1}: inseriti ${batch.length} articoli`);
    }
  }

  console.log(`\n🎉  Seed completato: ${inserted} inseriti, ${errors} errori`);
}

seed().catch(err => {
  console.error('Seed fallito:', err);
  process.exit(1);
});
