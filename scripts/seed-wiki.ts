#!/usr/bin/env tsx
// Script one-shot: importa tutti i file .md da wiki/ nella tabella wiki_articles.
// Eseguire con: npx tsx scripts/seed-wiki.ts
//
// Richiede nel .env (o come variabili d'ambiente):
//   VITE_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY   ← dalla Dashboard Supabase → Settings → API → service_role key

import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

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

interface WikiRow {
  id: string;
  title: string;
  content: string;
  category: string;
  role: 'fisioterapista' | 'both';
  source_path: string;
}

// Articoli in wiki/ condivisi (es. medicina di genere) — normalmente wiki/ è role='fisioterapista',
// questi vengono promossi a 'both'.
const BOTH_ROLE_SLUGS = new Set([
  'gender-medicine-5ws-rule',
  'gender-bias-clinical-practice-interventions',
  'gender-medicine-pharmacology',
  'piano-nazionale-medicina-di-genere',
  'gender-bias-cardiovascular-disease',
  'gender-disparities-ischemic-heart-disease',
  'gender-bias-diagnostic-delays-young-women',
  'sex-gender-pharmacovigilance',
  'gender-aware-mental-healthcare',
  'cardiovascular-disease-transgender',
]);

function readFolder(folderName: string, category: string, role: 'fisioterapista' | 'both'): WikiRow[] {
  const folderPath = path.join(ROOT, folderName);
  if (!fs.existsSync(folderPath)) {
    console.warn(`⚠️  Cartella non trovata: ${folderPath}`);
    return [];
  }

  return fs.readdirSync(folderPath)
    .filter(f => f.endsWith('.md') || f.endsWith('.txt'))
    .map(file => {
      const content = fs.readFileSync(path.join(folderPath, file), 'utf-8');
      const baseName = file.replace(/\.[^/.]+$/, '');
      return {
        id: `wiki-${baseName}`,
        title: baseName.replace(/-/g, ' ').toUpperCase(),
        content,
        category,
        role: BOTH_ROLE_SLUGS.has(baseName) ? 'both' : role,
        source_path: `/${folderName}/${file}`,
      };
    });
}

async function seed() {
  console.log('🌱  Avvio seed wiki...\n');

  const medicalRows = readFolder('wiki', 'Wiki Medica', 'fisioterapista');

  const allRows = medicalRows;
  console.log(`📄  Trovati ${allRows.length} articoli`);

  // Upsert in batch da 50
  const BATCH_SIZE = 50;
  let inserted = 0;
  let errors = 0;

  for (let i = 0; i < allRows.length; i += BATCH_SIZE) {
    const batch = allRows.slice(i, i + BATCH_SIZE);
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
