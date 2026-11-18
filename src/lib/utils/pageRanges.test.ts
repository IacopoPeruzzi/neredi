import { describe, it, expect } from "vitest";
import { parsePageRanges, formatPageRanges } from "./pageRanges";

describe("parsePageRanges", () => {
  it("numeri e intervalli, in ordine e senza doppioni", () => {
    expect(parsePageRanges("1-3, 7", 25).pages).toEqual([1, 2, 3, 7]);
    expect(parsePageRanges("7, 1-3, 2", 25).pages).toEqual([1, 2, 3, 7]);
    expect(parsePageRanges("5", 25).pages).toEqual([5]);
    expect(parsePageRanges("1;3", 25).pages).toEqual([1, 3]);
  });
  it("tollera spazi, virgole in eccesso e trattini tipografici", () => {
    expect(parsePageRanges("  1 - 3 ,, 7 , ", 25).pages).toEqual([1, 2, 3, 7]);
    expect(parsePageRanges("2–4", 25).pages).toEqual([2, 3, 4]); // en dash
    expect(parsePageRanges("2—4", 25).pages).toEqual([2, 3, 4]); // em dash
  });
  it("testo vuoto = nessuna pagina, senza errore", () => {
    expect(parsePageRanges("", 10)).toEqual({ pages: [] });
    expect(parsePageRanges("   ", 10)).toEqual({ pages: [] });
  });
  it("errori chiari: pagina fuori documento, zero, intervallo rovesciato, testo non valido", () => {
    expect(parsePageRanges("30", 25).error).toBe("La pagina 30 non esiste: il documento ha 25 pagine.");
    expect(parsePageRanges("1-30", 25).error).toMatch(/pagina 30 non esiste/);
    expect(parsePageRanges("0", 25).error).toMatch(/pagina 0 non esiste/);
    expect(parsePageRanges("2", 1).error).toBe("La pagina 2 non esiste: il documento ha 1 pagina.");
    expect(parsePageRanges("5-2", 25).error).toMatch(/al contrario/);
    for (const bad of ["a", "1-", "-3", "1..3", "1 2", "uno", "1-2-3", "1.5"]) expect(parsePageRanges(bad, 25).error, bad).toMatch(/non è una pagina valida/);
  });
  it("un errore non lascia pagine a metà", () => {
    expect(parsePageRanges("1-3, 99", 25)).toMatchObject({ pages: [], error: expect.any(String) });
  });
  it("nessun limite al numero di pagine (centinaia)", () => {
    expect(parsePageRanges("1-300", 300).pages).toHaveLength(300);
  });
});

describe("formatPageRanges", () => {
  it("raggruppa le sequenze di almeno 3 pagine; due consecutive restano separate", () => {
    expect(formatPageRanges([1, 2, 3, 7])).toBe("1-3, 7");
    expect(formatPageRanges([1, 2, 5, 6, 7, 9])).toBe("1, 2, 5-7, 9");
    expect(formatPageRanges([3, 1, 2, 2])).toBe("1-3");
    expect(formatPageRanges([])).toBe("");
  });
  it("è l'inverso di parsePageRanges", () => {
    for (const pages of [[1], [1, 2], [1, 2, 3], [2, 4, 6], [1, 2, 3, 10, 11, 12, 13, 20]]) {
      expect(parsePageRanges(formatPageRanges(pages), 50).pages).toEqual(pages);
    }
  });
});
