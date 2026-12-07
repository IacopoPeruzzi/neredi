#!/usr/bin/env tsx
// Passo 1 dell'indice RAG della wiki (lo lanci TU dal tuo terminale, sul PC con il modello locale): legge la wiki con le stesse regole
// della libreria (source.ts), la divide in chunk, calcola gli embedding con il modello locale e salva
// neredi-msk-external-material/wiki-index/index.json (fuori dal repository). NON scrive su Supabase.
//   (modello locale acceso, es. Ollama con `ollama pull bge-m3`)
//   npx tsx scripts/wiki-index/build.ts            # calcola (se si interrompe, rilanciarlo riprende dai chunk già fatti)
//   npx tsx scripts/wiki-index/build.ts --dry      # solo conteggi, nessuna chiamata
// Configurazione: NEREDI_WIKI_DIR, NEREDI_EMBED_URL, NEREDI_EMBED_MODEL, NEREDI_EMBED_API_KEY (vedi paths.ts ed embed.ts).
import fs from "node:fs";
import path from "node:path";
import { embedTexts, MODEL, BASE_URL, type FetchLike } from "./embed";
import { buildIndex, type WikiArticle } from "./index-file";
import { chunkArticle } from "./chunk";
import { loadWiki } from "./source";
import { WIKI_INDEX_DIR, WIKI_SOURCES } from "./paths";

const OUT_DIR = WIKI_INDEX_DIR;
const OUT = path.join(OUT_DIR, "index.json");

const loaded = loadWiki(WIKI_SOURCES).filter((a) => a.inRag);
const articles: WikiArticle[] = loaded.map((a) => ({ id: a.id, title: a.title, content: a.ragText }));

if (process.argv.includes("--dry")) {
  const n = articles.flatMap(chunkArticle);
  const perCat = new Map<string, number>();
  for (const a of loaded) perCat.set(a.category, (perCat.get(a.category) ?? 0) + 1);
  console.log(`Sorgenti: ${WIKI_SOURCES.map((s) => s.dir).join(", ")}`);
  console.log(`${articles.length} articoli (${[...perCat].map(([c, k]) => `${c} ${k}`).join(", ")}), ${n.length} chunk, ~${Math.round(n.reduce((s, c) => s + c.embedText.length, 0) / 4)} token.`);
  console.log(`Modello: ${MODEL} su ${BASE_URL}. Nessuna chiamata fatta.`);
  process.exit(0);
}

const fetchImpl: FetchLike = (url, init) => fetch(url, init);
const PARTIAL = path.join(OUT_DIR, "index.partial.json");
const read = (f: string): Array<{ hash: string; embedding: number[] }> => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf-8")).chunks ?? [] : []);
const previous = { chunks: [...read(OUT), ...read(PARTIAL)] };
if (previous.chunks.length) console.log(`Trovati ${previous.chunks.length} embedding già calcolati: riuso quelli invariati (stesso testo e stesso modello).`);

fs.mkdirSync(OUT_DIR, { recursive: true });
// Checkpoint dopo ogni gruppo da 50 chunk, scritto in modo atomico (file temporaneo + rename): un'interruzione non butta il lavoro fatto.
const save = (file: string, data: unknown) => { fs.writeFileSync(file + ".tmp", JSON.stringify(data)); fs.renameSync(file + ".tmp", file); };
console.log(`Modello ${MODEL} su ${BASE_URL}`);
const index = await buildIndex(articles, (t) => embedTexts(t, { fetchImpl, log: console.log }), previous, (done) => save(PARTIAL, { chunks: done }), MODEL);
save(OUT, index);
fs.rmSync(PARTIAL, { force: true });
console.log(`Fatto: ${index.chunks.length} chunk, versione ${index.version}, file ${OUT}`);
