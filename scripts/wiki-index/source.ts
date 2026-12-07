// Lettura della wiki dai file: UN solo elenco di articoli per la libreria (scripts/seed-wiki.ts → wiki_articles) e per l'indice RAG
// (scripts/wiki-index/build.ts → wiki_chunks). Id, titoli e categorie vengono dalle regole di src/lib/wiki/kb.ts, così le due copie
// nel database non possono divergere (in DiDi la regola era ricopiata nei due script). Provata in source.test.ts.
import fs from "node:fs";
import path from "node:path";
import {
  articleIdFromName,
  articleTitleFromName,
  splitFrontmatter,
  toRagText,
  FOLDER_CATEGORIES,
  INDEX_CATEGORY,
  DEFAULT_CATEGORY,
} from "../../src/lib/wiki/kb";

export interface WikiSource {
  /** Cartella radice (letta ricorsivamente; cartelle e file nascosti, come `.obsidian`, esclusi). */
  dir: string;
  /** Se presente, entrano solo le pagine con questo tag nel frontmatter. */
  requireTag?: string;
  /** Categoria delle pagine direttamente nella radice (quelle nelle sottocartelle la prendono da FOLDER_CATEGORIES). */
  rootCategory: string;
}

export interface LoadedArticle {
  id: string;
  title: string;
  category: string;
  /** Percorso leggibile: /<cartella sorgente>/<percorso relativo>. */
  sourcePath: string;
  /** Markdown senza frontmatter, con i [[link]] (libreria e grafo). */
  content: string;
  /** Testo per il RAG: link resi come testo, callout come etichette. */
  ragText: string;
  /** false per le pagine di sola navigazione (index.md): restano in libreria ma non nell'indice, dove farebbero solo rumore. */
  inRag: boolean;
}

const NAVIGATION_ONLY = new Set(["index"]);

function listFiles(dir: string, rel = ""): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listFiles(dir, r));
    else if (e.isFile() && /\.(md|txt)$/i.test(e.name)) out.push(r);
  }
  return out;
}

/** Legge tutte le sorgenti. Errore se una cartella manca o se due pagine danno lo stesso id (meglio fermarsi che citare l'articolo sbagliato). */
export function loadWiki(sources: WikiSource[]): LoadedArticle[] {
  const articles: LoadedArticle[] = [];
  for (const src of sources) {
    if (!fs.existsSync(src.dir) || !fs.statSync(src.dir).isDirectory()) throw new Error(`Cartella della wiki non trovata: ${src.dir}`);
    for (const rel of listFiles(src.dir).sort()) {
      const { frontmatter, body } = splitFrontmatter(fs.readFileSync(path.join(src.dir, rel), "utf-8"));
      if (src.requireTag && !frontmatter?.tags.includes(src.requireTag)) continue;
      const name = path.basename(rel).replace(/\.[^.]+$/, "");
      const folder = rel.includes("/") ? rel.split("/")[0] : null;
      const navigation = NAVIGATION_ONLY.has(name.toLowerCase());
      articles.push({
        id: articleIdFromName(name),
        title: articleTitleFromName(name),
        category: navigation ? INDEX_CATEGORY : folder ? (FOLDER_CATEGORIES[folder] ?? DEFAULT_CATEGORY) : src.rootCategory,
        sourcePath: `/${path.basename(src.dir)}/${rel}`,
        content: body,
        ragText: toRagText(body),
        inRag: !navigation,
      });
    }
  }
  const seen = new Map<string, string>();
  const dup: string[] = [];
  for (const a of articles) {
    const prev = seen.get(a.id);
    if (prev) dup.push(`${prev} e ${a.sourcePath} → ${a.id}`);
    else seen.set(a.id, a.sourcePath);
  }
  if (dup.length) throw new Error(`Pagine con lo stesso id (rinominane una):\n  ${dup.join("\n  ")}`);
  return articles;
}
