import { describe, it, expect, vi } from "vitest";
import { callLocalEmbeddings, embedFromEnv, embeddingsUrl, isTransientEmbedError, EMBED_DIM, INVALID_RESPONSE, type FetchLike } from "./local-embed";

const vec = (n: number, dim = EMBED_DIM) => Array.from({ length: dim }, () => n);
const reply = (body: unknown, status = 200): ReturnType<FetchLike> =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const cfg = { baseUrl: "http://localhost:11434/v1/", model: "bge-m3" };

describe("callLocalEmbeddings", () => {
  it("chiama <base>/embeddings con modello e testi, riordina per index; chiave solo se configurata", async () => {
    const f = vi.fn<FetchLike>(() => reply({ data: [{ index: 1, embedding: vec(2) }, { index: 0, embedding: vec(1) }] }));
    const r = await callLocalEmbeddings(["a", "b"], cfg, f);
    expect(r.ok).toBe(true);
    expect(r.embeddings.map((e) => e[0])).toEqual([1, 2]);
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("http://localhost:11434/v1/embeddings");
    expect(JSON.parse(init.body)).toEqual({ model: "bge-m3", input: ["a", "b"] });
    expect(init.headers.Authorization).toBeUndefined();
  });

  it("chiave facoltativa nell'intestazione Authorization, mai nell'URL", async () => {
    const f = vi.fn<FetchLike>(() => reply({ data: [{ index: 0, embedding: vec(1) }] }));
    await callLocalEmbeddings(["a"], { ...cfg, apiKey: "SEGRETA" }, f);
    expect(f.mock.calls[0][0]).not.toContain("SEGRETA");
    expect(f.mock.calls[0][1].headers.Authorization).toBe("Bearer SEGRETA");
  });

  it("dimensione diversa da 1024: rifiutata, niente troncamento", async () => {
    const r = await callLocalEmbeddings(["a"], cfg, () => reply({ data: [{ index: 0, embedding: vec(1, 768) }] }));
    expect(r).toMatchObject({ ok: false, status: INVALID_RESPONSE });
    expect(r.errorText).toMatch(/768 valori/);
  });

  it("numero di vettori sbagliato o valori non numerici: risposta non valida", async () => {
    expect((await callLocalEmbeddings(["a", "b"], cfg, () => reply({ data: [{ index: 0, embedding: vec(1) }] }))).status).toBe(INVALID_RESPONSE);
    expect((await callLocalEmbeddings(["a"], cfg, () => reply({ data: [{ index: 0, embedding: ["x"] }] }))).status).toBe(INVALID_RESPONSE);
  });

  it("server irraggiungibile → stato 0; errore HTTP → suo stato; configurazione mancante → 500", async () => {
    const down = await callLocalEmbeddings(["a"], cfg, () => Promise.reject(new Error("ECONNREFUSED")));
    expect(down).toMatchObject({ ok: false, status: 0 });
    expect((await callLocalEmbeddings(["a"], cfg, () => reply({ error: "model not found" }, 404))).status).toBe(404);
    expect((await callLocalEmbeddings(["a"], { baseUrl: "", model: "m" }, vi.fn())).status).toBe(500);
  });

  it("errori transitori e URL", () => {
    expect([0, 429, 500, 503].every(isTransientEmbedError)).toBe(true);
    expect([400, 404, INVALID_RESPONSE].some(isTransientEmbedError)).toBe(false);
    expect(embeddingsUrl("http://x/v1")).toBe("http://x/v1/embeddings");
  });
});

describe("embedFromEnv e gateway Lovable AI", () => {
  const env = (o: Record<string, string>) => (k: string) => o[k];

  it("con LOVABLE_API_KEY e senza URL locale: gateway, gemini-embedding-001 a 1024 valori", () => {
    expect(embedFromEnv(env({ LOVABLE_API_KEY: "K" }))).toEqual({
      baseUrl: "https://ai.gateway.lovable.dev/v1",
      model: "google/gemini-embedding-001",
      apiKey: "K",
      dimensions: EMBED_DIM,
    });
  });

  it("con un URL locale vince il modello locale (bge-m3), senza `dimensions`", () => {
    const c = embedFromEnv(env({ LOVABLE_API_KEY: "K", LOCAL_LLM_URL: "http://pc/v1", LOCAL_LLM_API_KEY: "L" }));
    expect(c).toEqual({ baseUrl: "http://pc/v1", model: "bge-m3", apiKey: "L" });
  });

  it("`dimensions` viaggia nel corpo solo se configurata", async () => {
    const f = vi.fn<FetchLike>(() => reply({ data: [{ index: 0, embedding: vec(1) }] }));
    await callLocalEmbeddings(["a"], { ...cfg, dimensions: EMBED_DIM }, f);
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ model: "bge-m3", input: ["a"], dimensions: EMBED_DIM });
  });
});
