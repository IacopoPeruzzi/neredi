import { describe, it, expect } from "vitest";
import { parseContexts } from "./parse";

describe("parseContexts", () => {
  it("oggetto con contexts, array nudo, blocco ```json", () => {
    expect(parseContexts('{"contexts": ["a", "b"]}')).toEqual({ ok: true, contexts: ["a", "b"] });
    expect(parseContexts('["a", null]')).toEqual({ ok: true, contexts: ["a", ""] });
    expect(parseContexts('Ecco:\n```json\n{"contexts": ["a"]}\n```')).toEqual({ ok: true, contexts: ["a"] });
  });

  it("JSON non valido o forma sbagliata: errore con il motivo", () => {
    expect(parseContexts("non json").ok).toBe(false);
    expect(parseContexts('{"altro": 1}')).toMatchObject({ ok: false, reason: expect.stringMatching(/contexts/) });
  });
});
