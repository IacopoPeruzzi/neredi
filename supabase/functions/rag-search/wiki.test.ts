import { describe, it, expect, vi } from "vitest";
import { withTimeout, selectWikiChunks, parseThreshold, DEFAULT_MIN_SIMILARITY, WIKI_MAX_CHARS } from "./wiki";

const row = (similarity: number, content = "testo", i = 0) => ({ source: `WIKI:a:${i}`, article_id: "a", article_title: "A", chunk_index: i, content, similarity });

describe("selectWikiChunks (Fase 6b)", () => {
  it("tiene solo i chunk sopra soglia, in ordine di somiglianza, al massimo 3", () => {
    const r = selectWikiChunks([row(0.5, "x", 0), row(0.8, "y", 1), row(0.9, "z", 2), row(0.7, "w", 3), row(0.75, "v", 4)], 0.65);
    expect(r.map((c) => c.chunkIndex)).toEqual([2, 1, 4]);
  });
  it("zero risultati è un esito valido (nulla sopra soglia, null, undefined)", () => {
    expect(selectWikiChunks([row(0.4)], 0.65)).toEqual([]);
    expect(selectWikiChunks(null, 0.65)).toEqual([]);
    expect(selectWikiChunks(undefined, 0.65)).toEqual([]);
  });
  it("scarta righe malformate e rispetta il tetto di caratteri", () => {
    const big = "x".repeat(WIKI_MAX_CHARS - 10);
    const r = selectWikiChunks([row(0.9, big, 0), row(0.85, "y".repeat(100), 1), row(Number.NaN, "z", 2), row(0.9, "", 3)], 0.65);
    expect(r.map((c) => c.chunkIndex)).toEqual([0]);
  });
  it("la fonte resta distinta dai documenti del paziente (WIKI:…) e porta il titolo dell'articolo", () => {
    const [c] = selectWikiChunks([row(0.9)], 0.65);
    expect(c.source.startsWith("WIKI:")).toBe(true);
    expect(c.articleTitle).toBe("A");
  });
  it("parseThreshold: valori non validi tornano al default", () => {
    expect(parseThreshold("0.72")).toBe(0.72);
    for (const bad of [undefined, "", "abc", "0", "1", "-1", "2"]) expect(parseThreshold(bad as any)).toBe(DEFAULT_MIN_SIMILARITY);
  });

  it("withTimeout: una ricerca che non risponde non blocca; una veloce passa; il timer viene pulito", async () => {
    vi.useFakeTimers();
    try {
      const pending = withTimeout(new Promise<never>(() => {}), 4000);
      const assertion = expect(pending).rejects.toThrow(/timeout 4000/);
      await vi.advanceTimersByTimeAsync(4000);
      await assertion;
      await expect(withTimeout(Promise.resolve(7), 4000)).resolves.toBe(7);
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it("soglia di default calibrata: sopra il rumore fuori tema (≤ 0,51) e il «stesso argomento ma non la risposta» (≤ 0,68), sotto i pertinenti (≥ 0,70)", () => {
    expect(DEFAULT_MIN_SIMILARITY).toBe(0.7);
    const r = selectWikiChunks([row(0.51, "a", 0), row(0.68, "b", 1), row(0.716, "c", 2)], DEFAULT_MIN_SIMILARITY);
    expect(r.map((c) => c.chunkIndex)).toEqual([2]);
  });
});
