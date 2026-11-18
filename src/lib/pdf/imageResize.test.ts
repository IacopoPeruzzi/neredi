import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fitWithin, downscaleImage, IMAGE_MAX_SIDE, IMAGE_MAX_B64_CHARS } from "./imageResize";

describe("T5.13 — ridimensionamento delle immagini", () => {
  it("fitWithin: riduce il lato lungo mantenendo le proporzioni, senza mai ingrandire", () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(3000, 6000)).toEqual({ width: 1024, height: 2048 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });

  describe("downscaleImage (canvas e decodifica simulati)", () => {
    let drawn: Array<[number, number]>;
    let counter = 0;
    const jpegOut = "data:image/jpeg;base64,QUJD";
    const fresh = (len = 100) => ({ mimeType: "image/png", data: "A".repeat(Math.ceil(len / 4) * 4) + String(counter++).padStart(4, "0") });
    const bitmap = (w: number, h: number) => ({ width: w, height: h, close: vi.fn() });

    beforeEach(() => {
      drawn = [];
      HTMLCanvasElement.prototype.getContext = (() => ({ fillRect() {}, drawImage: (_b: unknown, _x: number, _y: number, w: number, h: number) => drawn.push([w, h]), set fillStyle(_v: string) {} })) as never;
      HTMLCanvasElement.prototype.toDataURL = (() => jpegOut) as never;
    });
    afterEach(() => vi.unstubAllGlobals());

    it("foto grande (4000×3000) → JPEG 2048×1536, molto più leggero", async () => {
      vi.stubGlobal("createImageBitmap", vi.fn(async () => bitmap(4000, 3000)));
      const big = fresh(IMAGE_MAX_B64_CHARS + 10);
      const out = await downscaleImage(big);
      expect(out).toEqual({ mimeType: "image/jpeg", data: "QUJD" });
      expect(drawn).toEqual([[2048, 1536]]);
    });

    it("immagine già piccola (lati e peso sotto soglia) → invariata, nessun canvas", async () => {
      vi.stubGlobal("createImageBitmap", vi.fn(async () => bitmap(1200, 900)));
      const small = fresh();
      expect(await downscaleImage(small)).toBe(small);
      expect(drawn).toEqual([]);
    });

    it("lato piccolo ma file pesantissimo → ricompressa alle stesse dimensioni", async () => {
      vi.stubGlobal("createImageBitmap", vi.fn(async () => bitmap(1800, 1800)));
      const out = await downscaleImage(fresh(IMAGE_MAX_B64_CHARS + 10));
      expect(out.mimeType).toBe("image/jpeg");
      expect(drawn).toEqual([[1800, 1800]]);
    });

    it("se il risultato non pesa meno dell'originale si tiene l'originale", async () => {
      vi.stubGlobal("createImageBitmap", vi.fn(async () => bitmap(5000, 5000)));
      HTMLCanvasElement.prototype.toDataURL = (() => "data:image/jpeg;base64," + "A".repeat(500)) as never;
      const tiny = fresh(200);
      expect(await downscaleImage(tiny)).toBe(tiny);
    });

    it("formato non decodificabile o decodifica che fallisce → originale, mai un errore", async () => {
      vi.stubGlobal("createImageBitmap", vi.fn(async () => { throw new Error("formato"); }));
      const img = fresh();
      expect(await downscaleImage(img)).toBe(img);
    });

    it("ambiente senza createImageBitmap → originale", async () => {
      vi.stubGlobal("createImageBitmap", undefined);
      const img = fresh();
      expect(await downscaleImage(img)).toBe(img);
    });

    it("la stessa immagine non viene decodificata due volte (trascrizione + riallegato)", async () => {
      const decode = vi.fn(async () => bitmap(4000, 3000));
      vi.stubGlobal("createImageBitmap", decode);
      const img = fresh(IMAGE_MAX_B64_CHARS + 10);
      await Promise.all([downscaleImage(img), downscaleImage({ ...img })]);
      expect(decode).toHaveBeenCalledTimes(1);
    });
  });
});
