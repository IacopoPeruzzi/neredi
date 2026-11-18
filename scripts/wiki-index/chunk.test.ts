import { describe, it, expect } from "vitest";
import { chunkArticle, MAX_CHARS } from "./chunk";

const art = (content: string) => ({ id: "wiki-migraine", title: "MIGRAINE", content });

describe("chunkArticle (Fase 6b)", () => {
  it("un articolo breve dà un solo chunk con fonte WIKI:<id>:0 e contesto anteposto", () => {
    const [c, ...rest] = chunkArticle(art("# Migraine\n\n**Summary**: x\n\n---\n\n## Management\n- triptani"));
    expect(rest).toHaveLength(0);
    expect(c.source).toBe("WIKI:wiki-migraine:0");
    expect(c.embedText.startsWith("MIGRAINE")).toBe(true);
    expect(c.content).toContain("triptani");
    expect(c.content).not.toContain("---");
  });

  it("sezioni lunghe si dividono sotto MAX_CHARS, con indici consecutivi e senza perdere testo", () => {
    const body = Array.from({ length: 40 }, (_, i) => `- voce ${i} ${"x".repeat(150)}`).join("\n");
    const chunks = chunkArticle(art(`# Migraine\n\n## Management\n\n${body}`));
    expect(chunks.length).toBeGreaterThan(1);
    chunks.forEach((c, i) => {
      expect(c.chunkIndex).toBe(i);
      expect(c.content.length).toBeLessThanOrEqual(MAX_CHARS + 40);
    });
    expect(chunks.map((c) => c.content).join("\n")).toContain("voce 39");
    expect(chunks.map((c) => c.content).join("\n")).toContain("voce 0 ");
  });

  it("il percorso delle intestazioni entra nel testo da incorporare ma non nel contenuto", () => {
    const text = `# Migraine\n\n## Management\n\n### Acute therapy\n\n${"triptani ".repeat(80)}`;
    const chunks = chunkArticle(art(text));
    const c = chunks.find((x) => x.content.includes("triptani"))!;
    expect(c.embedText).toContain("MIGRAINE › Management › Acute therapy");
    expect(c.content.startsWith("MIGRAINE ›")).toBe(false);
  });

  it("una riga più lunga del limite viene spezzata e testo vuoto non dà chunk", () => {
    expect(chunkArticle(art("")).length).toBe(0);
    const chunks = chunkArticle(art(`# T\n\n${"a".repeat(MAX_CHARS * 2 + 10)}`));
    expect(chunks.length).toBeGreaterThanOrEqual(3);
  });

  it("intestazioni con livelli saltati (## senza #, ### dopo #) non fanno fallire la build", () => {
    expect(chunkArticle(art("## Management\n\nTesto sintetico")).length).toBe(1);
    const [c] = chunkArticle(art("# Titolo\n\n### Therapy\n\nTesto sintetico"));
    expect(c.embedText).toContain("MIGRAINE › Titolo › Therapy");
  });
});
