import { describe, it, expect } from "vitest";
import {
  slugify,
  articleIdFromName,
  articleTitleFromName,
  splitFrontmatter,
  extractLinkNames,
  extractLinkTargetIds,
  wikilinksToText,
  calloutsToText,
  toRagText,
} from "./kb";

describe("kb — id e titoli", () => {
  it("slug: accenti, apostrofi, maiuscole e spazi", () => {
    expect(slugify("Disfunzione dell'articolazione sacroiliaca")).toBe("disfunzione-dell-articolazione-sacroiliaca");
    expect(slugify("Fonte - Godbole 2025 - Instabilità funzionale inferiore di spalla")).toBe("fonte-godbole-2025-instabilita-funzionale-inferiore-di-spalla");
    expect(slugify("Entità")).toBe("entita");
    expect(slugify("cognitive_bias")).toBe("cognitive-bias");
  });

  it("il nome del file e il bersaglio del link danno lo stesso id", () => {
    expect(articleIdFromName("Sindrome del piriforme")).toBe(articleIdFromName("sindrome del piriforme"));
    expect(articleIdFromName("Accesso diretto")).toBe("wiki-accesso-diretto");
  });

  it("titolo: regola di DiDi per i nomi-slug, nome della pagina per le pagine Obsidian", () => {
    expect(articleTitleFromName("shoulder-impingement")).toBe("SHOULDER IMPINGEMENT");
    expect(articleTitleFromName("Sindrome del piriforme")).toBe("Sindrome del piriforme");
    expect(articleTitleFromName("Fonte - Dutton (manuale, 6ª ed.)")).toBe("Fonte - Dutton (manuale, 6ª ed.)");
  });
});

describe("kb — frontmatter", () => {
  it("legge tipo e tags (forma in linea) e toglie il blocco dal corpo", () => {
    const md = `---\ntipo: condizione\naliases: ["MTSS"]\ntags: [fisioterapia, regione/caviglia-piede]\n---\n# Titolo\n\ntesto`;
    const { frontmatter, body } = splitFrontmatter(md);
    expect(frontmatter).toEqual({ tipo: "condizione", tags: ["fisioterapia", "regione/caviglia-piede"] });
    expect(body).toBe("# Titolo\n\ntesto");
  });

  it("tags a elenco, BOM e CRLF", () => {
    const md = `﻿---\r\ntipo: "fonte"\r\ntags:\r\n  - fisioterapia\r\n  - manuale\r\n---\r\ncorpo`;
    expect(splitFrontmatter(md)).toEqual({ frontmatter: { tipo: "fonte", tags: ["fisioterapia", "manuale"] }, body: "corpo" });
  });

  it("senza frontmatter: corpo intatto; un --- più in basso non è frontmatter", () => {
    const md = "# Migraine\n\n**Summary**: x\n\n---\n\n## Management";
    expect(splitFrontmatter(md)).toEqual({ frontmatter: null, body: md });
  });
});

describe("kb — collegamenti", () => {
  it("wikilink con alias, sezione, cartella, barra in tabella; link markdown; niente incorporati", () => {
    const md = [
      "vedi [[Red flags]] e [[Diagnosi differenziale in fisioterapia|diagnosi differenziale]]",
      "| [[Disfunzione del tendine tibiale posteriore\\|tendinopatia]] |",
      "[[condizioni/Fibromialgia#Gestione]] e [testo](Sindrome%20del%20piriforme.md)",
      "![[raw/assets/figura.png]]",
    ].join("\n");
    expect(extractLinkNames(md)).toEqual([
      "Red flags",
      "Diagnosi differenziale in fisioterapia",
      "Disfunzione del tendine tibiale posteriore",
      "Fibromialgia",
      "Sindrome del piriforme",
    ]);
  });

  it("id dei bersagli senza duplicati", () => {
    expect(extractLinkTargetIds("[[Red flags]] [[red flags|rf]] [[Sepsis]]")).toEqual(["wiki-red-flags", "wiki-sepsis"]);
  });
});

describe("kb — testo per il RAG", () => {
  it("wikilink → testo leggibile", () => {
    expect(wikilinksToText("dolore ([[Fonte - Hammad 2026 - Ipertrofia del piriforme]])")).toBe("dolore (Fonte - Hammad 2026 - Ipertrofia del piriforme)");
    expect(wikilinksToText("la [[Ecografia muscoloscheletrica|ecografia]] dinamica")).toBe("la ecografia dinamica");
    expect(wikilinksToText("| [[Patologia calcifica da idrossiapatite\\|tendinopatia calcifica]] |")).toBe("| tendinopatia calcifica |");
    expect(wikilinksToText("[[#Red flags]] e [[Spalla#Test]]")).toBe("Red flags e Spalla");
    expect(wikilinksToText("prima ![[img.png]]dopo")).toBe("prima dopo");
  });

  it("callout → etichetta in grassetto, con o senza titolo", () => {
    const md = "> [!warning] Contraddizione\n> testo A\n\n> [!todo]\n> controllare\n\n>> [!note]- Contesto aggiuntivo";
    expect(calloutsToText(md)).toBe("> **Contraddizione:**\n> testo A\n\n> **Da verificare:**\n> controllare\n\n>> **Contesto aggiuntivo:**");
  });

  it("toRagText combina le due trasformazioni", () => {
    expect(toRagText("> [!info] Scheda\n> [[Fonte - X|X]] · paper")).toBe("> **Scheda:**\n> X · paper");
  });
});
