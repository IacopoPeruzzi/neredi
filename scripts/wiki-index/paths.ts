// Dove stanno i materiali locali NON versionati (indice della wiki, PDF sintetici di prova, risultati delle prove): una cartella accanto
// al repository, fuori da Git, mai nella home. Si può spostare con NEREDI_MATERIAL_DIR.
//   <cartella che contiene neredi-msk>/neredi-msk-external-material/{wiki-index, didi-test-pdf, didi-test-output}
// Cartella DISTINTA da quella di DiDi (didi-lovable-1-external-material): sta nella stessa cartella madre, e un indice di DiDi
// (embedding Gemini) non deve mai essere riusato da NeReDi (embedding del modello locale).
//
// Da dove si legge la wiki: DUE sorgenti, unite in un solo elenco di articoli.
//   1. la cartella `wiki/` del repository (copia del vault `wiki_neredi/wiki`): solo le pagine con il tag `fisioterapia` nel frontmatter
//      (restano fuori le pagine sul metodo del vault: LLM Wiki, Memex, Obsidian, panoramica…). Per leggere direttamente un altro vault:
//      NEREDI_WIKI_DIR. Per aggiornare la copia: scripts/sync-wiki.sh (che sovrascrive `wiki/`, per questo la sorgente 2 sta fuori).
//   2. la cartella `wiki-metodologia/` del repository: articoli su bias cognitivi e ragionamento diagnostico (ereditati da DiDi, senza
//      frontmatter), tutte le pagine. Non è toccata dal sync.
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { WikiSource } from "./source";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const MATERIAL_DIR = process.env.NEREDI_MATERIAL_DIR ?? path.resolve(repoRoot, "..", "neredi-msk-external-material");
export const WIKI_INDEX_DIR = path.join(MATERIAL_DIR, "wiki-index");
export const TEST_PDF_DIR = path.join(MATERIAL_DIR, "didi-test-pdf");
export const TEST_OUTPUT_DIR = path.join(MATERIAL_DIR, "didi-test-output");

export const REPO_WIKI_DIR = path.join(repoRoot, "wiki");
export const NEREDI_WIKI_DIR = process.env.NEREDI_WIKI_DIR ?? REPO_WIKI_DIR;

export const METODOLOGIA_DIR = path.join(repoRoot, "wiki-metodologia");

export const WIKI_SOURCES: WikiSource[] = [
  { dir: NEREDI_WIKI_DIR, requireTag: "fisioterapia", rootCategory: "Generale" },
  { dir: METODOLOGIA_DIR, rootCategory: "Metodologia" },
];
