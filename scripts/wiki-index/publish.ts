#!/usr/bin/env tsx
// Fase 6b — passo 3 (lo lanci TU, DOPO aver applicato la migrazione wiki_chunks): carica l'indice in Supabase con la service role.
// Usa variabili d'ambiente del tuo terminale (NON legge .env, come richiede il progetto):
//   export SUPABASE_URL="https://....supabase.co"   export SUPABASE_SERVICE_ROLE_KEY="..."
//   npx tsx scripts/wiki-index/publish.ts            # prova a secco: solo conteggi
//   npx tsx scripts/wiki-index/publish.ts --apply    # scrive davvero
// Pubblicazione a versioni: i chunk nuovi sono invisibili finché non si sposta il puntatore. Le versioni vecchie NON si cancellano da sole:
//   npx tsx scripts/wiki-index/publish.ts --prune     (da sola, senza altre pubblicazioni in corso)
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { publishIndex, pruneOldVersions, type WikiIndex } from "./index-file";
import { WIKI_INDEX_DIR } from "./paths";

if (process.argv.includes("--prune")) {
  // Pulizia delle versioni vecchie: da sola, senza altre pubblicazioni in corso.
  const url = process.env.SUPABASE_URL ?? "", key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (!url || !key) { console.error("Mancano SUPABASE_URL e/o SUPABASE_SERVICE_ROLE_KEY (export nel terminale)."); process.exit(1); }
  await pruneOldVersions(createClient(url, key) as any, console.log);
  process.exit(0);
}
const index: WikiIndex = JSON.parse(fs.readFileSync(path.join(WIKI_INDEX_DIR, "index.json"), "utf-8"));
const bad = index.chunks.filter((c) => c.embedding.length !== 1024);
if (bad.length) { console.error(`${bad.length} chunk senza 1024 valori: rifare build.ts`); process.exit(1); }
console.log(`Indice ${index.version}: ${index.chunks.length} chunk, ${new Set(index.chunks.map((c) => c.articleId)).size} articoli.`);
if (!process.argv.includes("--apply")) { console.log("Prova a secco: non ho scritto nulla. Aggiungi --apply per pubblicare."); process.exit(0); }

const url = process.env.SUPABASE_URL ?? "";
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!url || !key) { console.error("Mancano SUPABASE_URL e/o SUPABASE_SERVICE_ROLE_KEY (export nel terminale)."); process.exit(1); }
await publishIndex(createClient(url, key) as any, index, console.log);
console.log("Pubblicato.");
