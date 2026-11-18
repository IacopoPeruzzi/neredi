import { describe, it, expect } from "vitest";
import { buildPageIndex, pageForPos } from "./pages";

const doc = "[DATI VALIDATI]\n- Hb: 9\n\n[TESTO ORIGINALE]\n[Pagina 1]\nAAA\n\n[Pagina 2 (OCR)]\nBBB\n\n[Pagina 4]\nDDD";
const at = (needle: string) => doc.indexOf(needle);

describe("riferimenti di pagina dei chunk (T5.10)", () => {
  const markers = buildPageIndex(doc);

  it("riconosce i marcatori nei due formati", () => {
    expect(markers.map((m) => m.page)).toEqual([1, 2, 4]);
    expect(buildPageIndex("--- Pagina 3 ---\nx").map((m) => m.page)).toEqual([3]);
  });

  it("l'intestazione dei dati validati NON cita nessuna pagina (prima finiva su «pagina 1»)", () => {
    expect(pageForPos(markers, 0)).toBeNull();
    expect(pageForPos(markers, at("- Hb: 9"))).toBeNull();
  });

  it("il testo di una pagina cita quella pagina; la pagina mancante (3) non viene attribuita ad altre", () => {
    expect(pageForPos(markers, at("AAA"))).toBe(1);
    expect(pageForPos(markers, at("BBB"))).toBe(2);
    expect(pageForPos(markers, at("DDD"))).toBe(4);
    expect([1, 2, 4]).not.toContain(3);
    expect(markers.some((m) => m.page === 3)).toBe(false);
  });

  it("senza marcatori (CSV/TXT) nessuna pagina", () => {
    expect(pageForPos(buildPageIndex("solo testo"), 5)).toBeNull();
  });
});
