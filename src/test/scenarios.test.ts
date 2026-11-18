import { describe, it, expect, afterEach, vi } from "vitest";
import { deferred, TWO_PATIENTS, useFakeClock } from "./scenarios";
import { cipheredText, flattenedTable, imagePage, lazyPages, longDocumentPages, scanPages, textPage, utf8Base64 } from "./pdfFixtures";
import { looksLikeCipheredText } from "@/lib/pdf/pdfPreprocess";

describe("scenari (T0.6)", () => {
  afterEach(() => vi.useRealTimers()); // anche se un'asserzione fallisce

  it("deferred: la risposta arriva solo quando il test la risolve (o la rifiuta)", async () => {
    const d = deferred<number>();
    let seen: number | undefined;
    void d.promise.then((v) => (seen = v));
    await Promise.resolve();
    expect(seen).toBeUndefined();
    d.resolve(7);
    expect(await d.promise).toBe(7);
    const e = deferred();
    e.reject(new Error("x"));
    await expect(e.promise).rejects.toThrow("x");
  });

  it("due pazienti con id distinti", () => {
    expect(new Set(TWO_PATIENTS.patients.map((p) => p.id)).size).toBe(2);
  });

  it("orologio finto: data fissa e timer che avanzano solo a comando", async () => {
    const clock = useFakeClock("2026-10-16T09:00:00Z");
    let fired = false;
    setTimeout(() => (fired = true), 1000);
    expect(new Date().toISOString()).toBe("2026-10-16T09:00:00.000Z");
    await clock.advance(999);
    expect(fired).toBe(false);
    await clock.advance(1);
    expect(fired).toBe(true);
    clock.restore();
  });
});

describe("fixture PDF sintetiche (T0.5)", () => {
  it("pagine: testo, scansione, pigre con renderer iniettato", async () => {
    expect(textPage(1, "a")).toEqual({ pageNum: 1, mode: "text", text: "a" });
    expect(imagePage(2).inlineData.data).toBe("P2");
    const pages = lazyPages(scanPages(3, async () => "QUJD"), { totalPages: 3 });
    expect(pages).toHaveLength(3);
    expect(await (pages[1] as unknown as { render: () => Promise<string> }).render()).toBe("QUJD");
    await pages.release();
    expect(pages.release).toHaveBeenCalled();
  });

  it("documento lungo 60 × 3000, tabella appiattita, testo cifrato, CSV UTF-8", () => {
    const doc = longDocumentPages();
    expect(doc).toHaveLength(60);
    expect(doc.every((p) => p.length === 3000)).toBe(true);
    expect(flattenedTable().split("\n")).toHaveLength(9);
    expect(looksLikeCipheredText(cipheredText())).toBe(true);
    expect(atob(utf8Base64("Città;perché"))).toBe(new TextDecoder("latin1").decode(new TextEncoder().encode("Città;perché")));
  });
});
