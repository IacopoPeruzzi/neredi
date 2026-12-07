// Dove stanno i materiali locali NON versionati (indice della wiki, PDF sintetici di prova, risultati delle prove): una cartella accanto
// al repository, fuori da Git, mai nella home. Si può spostare con NEREDI_MATERIAL_DIR.
//   <cartella che contiene neredi-msk>/neredi-msk-external-material/{wiki-index, didi-test-pdf, didi-test-output}
// Cartella DISTINTA da quella di DiDi (didi-lovable-1-external-material): sta nella stessa cartella madre, e un indice di DiDi
// (embedding Gemini) non deve mai essere riusato da NeReDi (embedding del modello locale).
//
// Da dove si legge la wiki: due sorgenti, unite in un solo elenco di articoli (scripts/wiki-index/source.ts).
//   1. il vault di NeReDi `wiki_neredi/wiki` accanto al repository (spostabile con NEREDI_WIKI_DIR): solo le pagine con il tag
//      `fisioterapia` nel frontmatter (restano fuori le pagine sul metodo del vault: LLM Wiki, Memex, Obsidian, panoramica…);
//   2. la cartella `wiki/` del repository (articoli di metodologia ereditati da DiDi, senza frontmatter): tutte le pagine.
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { WikiSource } from "./source";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const MATERIAL_DIR = process.env.NEREDI_MATERIAL_DIR ?? path.resolve(repoRoot, "..", "neredi-msk-external-material");
export const WIKI_INDEX_DIR = path.join(MATERIAL_DIR, "wiki-index");
export const TEST_PDF_DIR = path.join(MATERIAL_DIR, "didi-test-pdf");
export const TEST_OUTPUT_DIR = path.join(MATERIAL_DIR, "didi-test-output");

export const NEREDI_WIKI_DIR = process.env.NEREDI_WIKI_DIR ?? path.resolve(repoRoot, "..", "wiki_neredi", "wiki");
export const REPO_WIKI_DIR = path.join(repoRoot, "wiki");

export const WIKI_SOURCES: WikiSource[] = [
  { dir: NEREDI_WIKI_DIR, requireTag: "fisioterapia", rootCategory: "Generale" },
  { dir: REPO_WIKI_DIR, rootCategory: "Metodologia" },
];
