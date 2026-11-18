import { describe, it, expect } from "vitest";
import { modelLadder, allowedModels, escalationChain, isOptionalModel, type ModelConfig } from "./models";

const cfg: ModelConfig = { primary: "lite25", chat: "chat31", fallbackFull: "flash3p", lastResort: "pro25", ocrReanalyze: "flash38" };

describe("modelli di ai-proxy", () => {
  it("scala senza duplicati; allowlist: l'ultima spiaggia NON è richiedibile, il modello OCR sì", () => {
    expect(modelLadder(cfg)).toEqual(["lite25", "flash3p", "pro25"]);
    const a = allowedModels(cfg);
    expect(a.has("flash38")).toBe(true);
    expect(a.has("pro25")).toBe(false);
    expect(a.has("qualunque")).toBe(false);
  });

  it("catene: nella scala → i gradini successivi; chat → lei + sopra il primario (invariato)", () => {
    expect(escalationChain("lite25", cfg)).toEqual(["lite25", "flash3p", "pro25"]);
    expect(escalationChain("flash3p", cfg)).toEqual(["flash3p", "pro25"]);
    expect(escalationChain("chat31", cfg)).toEqual(["chat31", "flash3p", "pro25"]);
  });

  it("modello OCR delle riletture: lui, poi TUTTA la scala compreso il primario (ripiego sul modello di sempre)", () => {
    expect(escalationChain("flash38", cfg)).toEqual(["flash38", "lite25", "flash3p", "pro25"]);
  });

  it("è opzionale solo il modello OCR (non quelli della scala né la chat); un errore suo non blocca la catena", () => {
    expect(isOptionalModel("flash38", cfg)).toBe(true);
    for (const m of ["lite25", "flash3p", "pro25", "chat31"]) expect(isOptionalModel(m, cfg)).toBe(false);
  });

  it("se il secret lo fa coincidere con il primario (modo per spegnerlo) non è opzionale e la catena è quella normale", () => {
    const off = { ...cfg, ocrReanalyze: "lite25" };
    expect(isOptionalModel("lite25", off)).toBe(false);
    expect(escalationChain("lite25", off)).toEqual(["lite25", "flash3p", "pro25"]);
  });
});
