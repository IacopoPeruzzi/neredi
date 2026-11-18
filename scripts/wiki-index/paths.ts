// Dove stanno i materiali locali NON versionati (indice della wiki, PDF sintetici di prova, risultati delle prove): una cartella accanto
// al repository, fuori da Git, mai nella home. Si può spostare con DIDI_MATERIAL_DIR.
//   <cartella che contiene didi-lovable-1>/didi-lovable-1-external-material/{didi-wiki-index, didi-test-pdf, didi-test-output}
import path from "node:path";

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
export const MATERIAL_DIR = process.env.DIDI_MATERIAL_DIR ?? path.resolve(repoRoot, "..", "didi-lovable-1-external-material");
export const WIKI_INDEX_DIR = path.join(MATERIAL_DIR, "didi-wiki-index");
export const TEST_PDF_DIR = path.join(MATERIAL_DIR, "didi-test-pdf");
export const TEST_OUTPUT_DIR = path.join(MATERIAL_DIR, "didi-test-output");
