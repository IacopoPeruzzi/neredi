#!/usr/bin/env tsx
// Fase 6b — passo 2 (lo lanci TU): per alcune domande mostra i chunk della wiki più vicini e la loro somiglianza coseno, per scegliere
// la soglia sotto cui NON si aggiunge nulla al contesto. Solo calcolo locale sul file di build.ts: nessuna scrittura, nessun Supabase.
//   (modello locale acceso: lo stesso usato da build.ts, vedi embed.ts)
//   npx tsx scripts/wiki-index/calibra.ts "domanda 1" "domanda 2" ...        (domande in italiano, come le scriverebbe un fisioterapista)
//   npx tsx scripts/wiki-index/calibra.ts --file domande.txt                  (una domanda per riga)
// Nelle domande metti testo GENERICO, mai dati di pazienti (restano sul PC, ma le prove si fanno con casi inventati).
import fs from "node:fs";
import path from "node:path";
import { cosine, embedTexts, MODEL, type FetchLike } from "./embed";
import type { WikiIndex } from "./index-file";
import { WIKI_INDEX_DIR } from "./paths";

const args = process.argv.slice(2);
const queries = args[0] === "--file" ? fs.readFileSync(args[1], "utf-8").split("\n").map((l) => l.trim()).filter(Boolean) : args;
if (!queries.length) { console.error("Dai almeno una domanda."); process.exit(1); }

const index: WikiIndex = JSON.parse(fs.readFileSync(path.join(WIKI_INDEX_DIR, "index.json"), "utf-8"));
if (index.model !== MODEL) { console.error(`L'indice è stato fatto con «${index.model}», le domande userebbero «${MODEL}»: rifai build.ts o imposta NEREDI_EMBED_MODEL.`); process.exit(1); }
const fetchImpl: FetchLike = (url, init) => fetch(url, init) as any;
const vecs = await embedTexts(queries, { fetchImpl });
queries.forEach((q, i) => {
  const top = index.chunks.map((c) => ({ c, s: cosine(vecs[i], c.embedding) })).sort((a, b) => b.s - a.s).slice(0, 5);
  console.log(`\n# ${q}`);
  for (const { c, s } of top) console.log(`  ${s.toFixed(3)}  ${c.source}  ${c.content.replace(/\s+/g, " ").slice(0, 90)}`);
});
