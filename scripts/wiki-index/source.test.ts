import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadWiki } from "./source";

let root: string;
const write = (rel: string, text: string) => {
  const f = path.join(root, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
const fm = (tags: string) => `---\ntipo: condizione\ntags: [${tags}]\n---\n`;

beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-src-")); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

describe("loadWiki", () => {
  it("vault: sottocartelle, solo pagine col tag richiesto, nascosti esclusi, categoria dalla cartella", () => {
    write("vault/condizioni/Sindrome del piriforme.md", fm("fisioterapia, sport") + "# Sindrome del piriforme\n\nvedi [[Red flags|rf]]");
    write("vault/concetti/Red flags.md", fm("fisioterapia") + "# Red flags\n\n> [!warning] Contraddizione\n> x");
    write("vault/concetti/Memex.md", fm("storia/informatica") + "# Memex");
    write("vault/panoramica.md", "---\ntipo: panoramica\ntags: [meta]\n---\n# Panoramica");
    write("vault/.obsidian/workspace.md", "# no");
    write("vault/fonti/immagine.png", "x");
    const arts = loadWiki([{ dir: path.join(root, "vault"), requireTag: "fisioterapia", rootCategory: "Generale" }]);
    expect(arts.map((a) => [a.id, a.title, a.category, a.sourcePath])).toEqual([
      ["wiki-red-flags", "Red flags", "Concetti", "/vault/concetti/Red flags.md"],
      ["wiki-sindrome-del-piriforme", "Sindrome del piriforme", "Condizioni", "/vault/condizioni/Sindrome del piriforme.md"],
    ]);
    const piriforme = arts[1];
    expect(piriforme.content).toBe("# Sindrome del piriforme\n\nvedi [[Red flags|rf]]"); // libreria: link intatti, niente frontmatter
    expect(piriforme.ragText).toBe("# Sindrome del piriforme\n\nvedi rf");
    expect(arts[0].ragText).toContain("> **Contraddizione:**");
    expect(arts.every((a) => a.inRag)).toBe(true);
  });

  it("cartella in stile DiDi: tutte le pagine, titolo alla DiDi, index.md in libreria ma fuori dal RAG", () => {
    write("wiki/index.md", "# Index\n- [[cognitive_bias]]");
    write("wiki/cognitive_bias.md", "# Cognitive bias");
    const arts = loadWiki([{ dir: path.join(root, "wiki"), rootCategory: "Metodologia" }]);
    expect(arts.map((a) => [a.id, a.title, a.category, a.inRag])).toEqual([
      ["wiki-cognitive-bias", "COGNITIVE_BIAS", "Metodologia", true],
      ["wiki-index", "INDEX", "Indice", false],
    ]);
  });

  it("due sorgenti con la stessa pagina (stesso id): errore", () => {
    write("a/Red flags.md", "# x");
    write("b/red-flags.md", "# y");
    expect(() => loadWiki([{ dir: path.join(root, "a"), rootCategory: "G" }, { dir: path.join(root, "b"), rootCategory: "G" }])).toThrow(/stesso id/);
  });

  it("cartella mancante: errore (non si pubblica una wiki dimezzata)", () => {
    expect(() => loadWiki([{ dir: path.join(root, "manca"), rootCategory: "G" }])).toThrow(/non trovata/);
  });
});
