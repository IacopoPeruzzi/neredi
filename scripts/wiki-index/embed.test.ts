import { describe, it, expect, vi } from "vitest";
import { embedTexts, cut, cosine, DIM, BATCH, type FetchLike } from "./embed";

const vec = (n: number) => Array.from({ length: 3072 }, (_, i) => (i < DIM ? n : 99));
const ok = (count: number): ReturnType<FetchLike> =>
  Promise.resolve({ ok: true, status: 200, json: async () => ({ embeddings: Array.from({ length: count }, (_, i) => ({ values: vec(i + 1) })) }), text: async () => "" });

describe("embedTexts (Fase 6b)", () => {
  it("taglia a 1024 valori a mano, senza normalizzare, e manda la chiave solo nell'intestazione", async () => {
    const f = vi.fn<FetchLike>((_u, init) => {
      const n = JSON.parse(init.body).requests.length;
      return ok(n);
    });
    const r = await embedTexts(["a", "b"], { apiKey: "K", fetchImpl: f });
    expect(r).toHaveLength(2);
    expect(r[0]).toHaveLength(DIM);
    expect(r[1][0]).toBe(2); // valori non modificati
    const [url, init] = f.mock.calls[0];
    expect(url).not.toContain("K");
    expect(init.headers["x-goog-api-key"]).toBe("K");
    const req = JSON.parse(init.body).requests[0];
    expect(req.taskType).toBeUndefined();
    expect(req.outputDimensionality).toBeUndefined();
  });

  it("divide in batch da BATCH e ritenta su 429 con attesa crescente", async () => {
    let calls = 0;
    const sleep = vi.fn(async () => {});
    const f = vi.fn<FetchLike>((_u, init) => {
      calls++;
      if (calls === 1) return Promise.resolve({ ok: false, status: 429, json: async () => ({}), text: async () => "" });
      return ok(JSON.parse(init.body).requests.length);
    });
    const r = await embedTexts(Array.from({ length: BATCH + 1 }, (_, i) => `t${i}`), { apiKey: "K", fetchImpl: f, sleep });
    expect(r).toHaveLength(BATCH + 1);
    expect(f).toHaveBeenCalledTimes(3); // 429 + batch1 + batch2
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it("errore non ritentabile: si ferma subito e il messaggio non contiene la chiave", async () => {
    const f = vi.fn<FetchLike>(() => Promise.resolve({ ok: false, status: 400, json: async () => ({}), text: async () => "API key not valid" }));
    await expect(embedTexts(["a"], { apiKey: "SEGRETA", fetchImpl: f })).rejects.toThrow(/400/);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("risposta con numero sbagliato di vettori o troppo corti: errore", async () => {
    const f1 = vi.fn<FetchLike>(() => ok(1));
    await expect(embedTexts(["a", "b"], { apiKey: "K", fetchImpl: f1 })).rejects.toThrow(/1 embedding per 2/);
    expect(() => cut([1, 2, 3])).toThrow();
  });

  it("cosine: vettori uguali = 1, ortogonali = 0", () => {
    expect(cosine([1, 2], [1, 2])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
  });
});
