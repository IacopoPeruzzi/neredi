import { describe, it, expect } from "vitest";
import { buildWikiContextMessage } from "./wikiContext";

describe("buildWikiContextMessage (Fase 6b)", () => {
  it("nessun chunk (null, undefined, vuoto, senza testo) → null: la chat resta identica a prima", () => {
    for (const v of [null, undefined, [], [{ articleTitle: "A", content: "" }]]) expect(buildWikiContextMessage(v as any)).toBeNull();
  });
  it("etichetta l'articolo tra parentesi, separa i chunk e dichiara che NON sono dati del paziente", () => {
    const m = buildWikiContextMessage([{ articleTitle: "ANEMIA", content: "uno" }, { content: "due" }])!;
    expect(m).toContain("[ANEMIA]\nuno");
    expect(m).toContain("[Wiki]\ndue");
    expect(m).toContain("\n\n---\n\n");
    expect(m).toContain("NON dati di questo paziente");
  });
});
