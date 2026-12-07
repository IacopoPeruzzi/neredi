import { describe, it, expect, vi } from "vitest";
import { embedTexts, cosine, DIM, BATCH, type FetchLike } from "./embed";

const vec = (n: number) => Array.from({ length: DIM }, () => n);
const ok = (count: number): ReturnType<FetchLike> =>
  Promise.resolve({ ok: true, status: 200, json: async () => ({ data: Array.from({ length: count }, (_, i) => ({ index: i, embedding: vec(i + 1) })) }), text: async () => "" });
const inputs = (init: { body: string }) => (JSON.parse(init.body).input as string[]).length;
const opts = { baseUrl: "http://localhost:11434/v1", model: "bge-m3" };

describe("embedTexts (modello locale)", () => {
  it("1024 valori così come arrivano, modello e URL configurati", async () => {
    const f = vi.fn<FetchLike>((_u, init) => ok(inputs(init)));
    const r = await embedTexts(["a", "b"], { ...opts, fetchImpl: f });
    expect(r).toHaveLength(2);
    expect(r[0]).toHaveLength(DIM);
    expect(r[1][0]).toBe(2);
    expect(f.mock.calls[0][0]).toBe("http://localhost:11434/v1/embeddings");
    expect(JSON.parse(f.mock.calls[0][1].body).model).toBe("bge-m3");
  });

  it("divide in batch da BATCH e ritenta (server spento, poi 503 in caricamento) con attesa crescente", async () => {
    let calls = 0;
    const sleep = vi.fn(async (_ms: number) => {});
    const f = vi.fn<FetchLike>((_u, init) => {
      calls++;
      if (calls === 1) return Promise.reject(new Error("ECONNREFUSED"));
      if (calls === 2) return Promise.resolve({ ok: false, status: 503, json: async () => ({}), text: async () => "loading model" });
      return ok(inputs(init));
    });
    const r = await embedTexts(Array.from({ length: BATCH + 1 }, (_, i) => `t${i}`), { ...opts, fetchImpl: f, sleep });
    expect(r).toHaveLength(BATCH + 1);
    expect(f).toHaveBeenCalledTimes(4); // rifiuto + 503 + batch1 + batch2
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([2000, 4000]);
  });

  it("errore non ritentabile (modello inesistente, risposta sbagliata): si ferma subito", async () => {
    const f = vi.fn<FetchLike>(() => Promise.resolve({ ok: false, status: 404, json: async () => ({}), text: async () => "model not found" }));
    await expect(embedTexts(["a"], { ...opts, fetchImpl: f })).rejects.toThrow(/404/);
    expect(f).toHaveBeenCalledTimes(1);
    const g = vi.fn<FetchLike>(() => ok(1));
    await expect(embedTexts(["a", "b"], { ...opts, fetchImpl: g })).rejects.toThrow(/1 embedding per 2/);
    expect(g).toHaveBeenCalledTimes(1);
  });

  it("cosine: vettori uguali = 1, ortogonali = 0", () => {
    expect(cosine([1, 2], [1, 2])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
  });
});
