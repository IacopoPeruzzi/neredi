#!/usr/bin/env tsx
// Fase 6b — passo 1 (lo lanci TU dal tuo terminale): calcola gli embedding della wiki con la tua chiave Gemini e li salva in
// didi-lovable-1-external-material/didi-wiki-index/index.json (fuori dal repository). NON scrive su Supabase, NON usa Lovable.
//   export GEMINI_API_KEY="la-tua-chiave"     (solo in quel terminale; mai in un file)
//   npx tsx scripts/wiki-index/build.ts            # calcola (se si interrompe, rilanciarlo riprende dai chunk già fatti)
//   npx tsx scripts/wiki-index/build.ts --dry      # solo conteggi, nessuna chiamata di rete, nessuna chiave
import fs from "node:fs";
import path from "node:path";
import { embedTexts, type FetchLike } from "./embed";
import { buildIndex, type WikiArticle, type WikiIndex } from "./index-file";
import { chunkArticle } from "./chunk";
import { WIKI_INDEX_DIR } from "./paths";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const OUT_DIR = WIKI_INDEX_DIR;
const OUT = path.join(OUT_DIR, "index.json");

// Stesse regole di scripts/seed-wiki.ts: id `wiki-<file>`, titolo = nome file in maiuscolo con spazi.
// Pagine di sola navigazione (elenchi di link, nessun contenuto clinico): restano nella libreria ma non nell'indice RAG, dove farebbero solo rumore.
const NAVIGATION_ONLY = new Set(["index.md"]);
const articles: WikiArticle[] = fs
  .readdirSync(path.join(ROOT, "wiki"))
  .filter((f) => (f.endsWith(".md") || f.endsWith(".txt")) && !NAVIGATION_ONLY.has(f))
  .sort()
  .map((f) => {
    const base = f.replace(/\.[^/.]+$/, "");
    return { id: `wiki-${base}`, title: base.replace(/-/g, " ").toUpperCase(), content: fs.readFileSync(path.join(ROOT, "wiki", f), "utf-8") };
  });

if (process.argv.includes("--dry")) {
  const n = articles.flatMap(chunkArticle);
  console.log(`${articles.length} articoli, ${n.length} chunk, ~${Math.round(n.reduce((s, c) => s + c.embedText.length, 0) / 4)} token. Nessuna chiamata fatta.`);
  process.exit(0);
}

const apiKey = process.env.GEMINI_API_KEY ?? "";
if (!apiKey) {
  console.error("Manca GEMINI_API_KEY: esegui prima  export GEMINI_API_KEY=\"...\"  in questo terminale.");
  process.exit(1);
}
const fetchImpl: FetchLike = (url, init) => fetch(url, init) as any;
const PARTIAL = path.join(OUT_DIR, "index.partial.json");
const read = (f: string): Array<{ hash: string; embedding: number[] }> => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf-8")).chunks ?? [] : []);
const previous = { chunks: [...read(OUT), ...read(PARTIAL)] };
if (previous.chunks.length) console.log(`Trovati ${previous.chunks.length} embedding già calcolati: riuso quelli invariati.`);

fs.mkdirSync(OUT_DIR, { recursive: true });
// Checkpoint dopo ogni gruppo da 50 chunk, scritto in modo atomico (file temporaneo + rename): un'interruzione non butta il lavoro fatto.
const save = (file: string, data: unknown) => { fs.writeFileSync(file + ".tmp", JSON.stringify(data)); fs.renameSync(file + ".tmp", file); };
const index = await buildIndex(articles, (t) => embedTexts(t, { apiKey, fetchImpl, log: console.log }), previous, (done) => save(PARTIAL, { chunks: done }));
save(OUT, index);
fs.rmSync(PARTIAL, { force: true });
console.log(`Fatto: ${index.chunks.length} chunk, versione ${index.version}, file ${OUT}`);
