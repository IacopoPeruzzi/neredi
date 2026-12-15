import { describe, it, expect, vi } from "vitest";
import {
  callLocalChat,
  localLlmFromEnv,
  hasImages,
  isTransientLlmError,
  stripThinking,
  toGeminiFinishReason,
  toGatewayModel,
  LOVABLE_GATEWAY_URL,
  INVALID_RESPONSE,
  DEFAULT_TIMEOUT_MS,
  type FetchLike,
  type LocalLlmConfig,
} from "./local-llm";

const cfg: LocalLlmConfig = { baseUrl: "http://localhost:11434/v1/", jsonMode: "json_object", timeoutMs: 1000 };
const reply = (body: unknown, status = 200): ReturnType<FetchLike> =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const okBody = (content: string, finish = "stop") => ({ choices: [{ message: { content }, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
const msgs = [{ role: "user" as const, content: "ciao" }];

describe("callLocalChat", () => {
  it("chiama <base>/chat/completions senza streaming, con temperatura, tetto di token e JSON; legge testo e token", async () => {
    const f = vi.fn<FetchLike>(() => reply(okBody('{"a":1}')));
    const r = await callLocalChat({ model: "qwen", messages: msgs, temperature: 0, jsonMode: true, maxTokens: 100 }, cfg, f);
    expect(r).toMatchObject({ ok: true, content: '{"a":1}', promptTokens: 10, completionTokens: 5, totalTokens: 15, finishReason: "stop" });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("http://localhost:11434/v1/chat/completions");
    expect(JSON.parse(init.body)).toEqual({ model: "qwen", messages: msgs, stream: false, temperature: 0, max_tokens: 100, response_format: { type: "json_object" } });
    expect(init.headers.Authorization).toBeUndefined();
  });

  it("jsonMode «none» (LM Studio): nessun response_format; chiave solo nell'intestazione", async () => {
    const f = vi.fn<FetchLike>(() => reply(okBody("x")));
    await callLocalChat({ model: "m", messages: msgs, jsonMode: true }, { ...cfg, jsonMode: "none", apiKey: "SEGRETA" }, f);
    const [url, init] = f.mock.calls[0];
    expect(JSON.parse(init.body).response_format).toBeUndefined();
    expect(url).not.toContain("SEGRETA");
    expect(init.headers.Authorization).toBe("Bearer SEGRETA");
  });

  it("toglie il ragionamento <think> dal testo", async () => {
    const r = await callLocalChat({ model: "m", messages: msgs }, cfg, () => reply(okBody("<think>pensiero</think>\nRisposta")));
    expect(r.content).toBe("Risposta");
  });

  it("errori: HTTP, rete, tempo scaduto, risposta senza choices, configurazione mancante", async () => {
    expect((await callLocalChat({ model: "m", messages: msgs }, cfg, () => reply({ error: "model not found" }, 404))).status).toBe(404);
    const down = await callLocalChat({ model: "m", messages: msgs }, cfg, () => Promise.reject(new Error("ECONNREFUSED")));
    expect(down).toMatchObject({ ok: false, status: 0 });
    expect(down.timedOut).toBeUndefined();
    const slow: FetchLike = (_u, init) => new Promise((_res, rej) => init.signal?.addEventListener("abort", () => rej(new Error("aborted"))));
    const late = await callLocalChat({ model: "m", messages: msgs }, { ...cfg, timeoutMs: 10 }, slow);
    expect(late).toMatchObject({ ok: false, status: 0, timedOut: true });
    expect((await callLocalChat({ model: "m", messages: msgs }, cfg, () => reply({}))).status).toBe(INVALID_RESPONSE);
    expect((await callLocalChat({ model: "m", messages: msgs }, { ...cfg, baseUrl: "" }, vi.fn())).status).toBe(500);
    expect((await callLocalChat({ model: "", messages: msgs }, cfg, vi.fn())).status).toBe(500);
  });
});

describe("local-llm — configurazione e utilità", () => {
  it("dall'ambiente: un solo modello basta, gli altri compiti lo ereditano", () => {
    const env: Record<string, string> = { LOCAL_LLM_URL: "http://pc:11434/v1", LOCAL_LLM_MODEL: "qwen3", LOCAL_LLM_MODEL_VISION: "qwen2.5vl" };
    const { cfg: c, models } = localLlmFromEnv((k) => env[k]);
    expect(c).toEqual({ baseUrl: "http://pc:11434/v1", apiKey: undefined, jsonMode: "json_object", timeoutMs: DEFAULT_TIMEOUT_MS, provider: "local" });
    expect(models).toEqual({ text: "qwen3", chat: "qwen3", vision: "qwen2.5vl", contextualize: "qwen3" });
    expect(localLlmFromEnv((k) => ({ LOCAL_LLM_JSON_MODE: "none", LOCAL_LLM_TIMEOUT_MS: "300000" } as Record<string, string>)[k]).cfg).toMatchObject({ jsonMode: "none", timeoutMs: 300000 });
  });

  it("hasImages, errori transitori, finishReason, <think> troncato", () => {
    expect(hasImages(msgs)).toBe(false);
    expect(hasImages([{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AA" } }] }])).toBe(true);
    expect([0, 429, 500, 503].every(isTransientLlmError)).toBe(true);
    expect([400, 404, INVALID_RESPONSE].some(isTransientLlmError)).toBe(false);
    expect(["stop", "length", "content_filter", ""].map(toGeminiFinishReason)).toEqual(["STOP", "MAX_TOKENS", "SAFETY", "STOP"]);
    expect(stripThinking("<think>senza fine")).toBe("");
  });
});

describe("gateway Lovable AI", () => {
  const env = (o: Record<string, string>) => (k: string) => o[k];

  it("senza LOCAL_LLM_URL e con LOVABLE_API_KEY usa il gateway con i modelli Gemini e inoltra il reasoning", () => {
    const { cfg, models } = localLlmFromEnv(env({ LOVABLE_API_KEY: "K" }));
    expect(cfg).toMatchObject({ baseUrl: LOVABLE_GATEWAY_URL, apiKey: "K", provider: "lovable", passReasoning: true, jsonMode: "json_object" });
    expect(models).toEqual({
      text: "google/gemini-2.5-flash-lite",
      chat: "google/gemini-3.1-flash-lite",
      vision: "google/gemini-2.5-flash-lite",
      contextualize: "google/gemini-2.5-flash-lite",
    });
  });

  it("MODEL_CHAT e i secret LOCAL_LLM_MODEL* sovrascrivono i modelli predefiniti del gateway", () => {
    const { models } = localLlmFromEnv(env({ LOVABLE_API_KEY: "K", MODEL_CHAT: "gemini-3-flash-preview", LOCAL_LLM_MODEL_VISION: "google/gemini-2.5-flash" }));
    expect(models.chat).toBe("google/gemini-3-flash-preview");
    expect(models.vision).toBe("google/gemini-2.5-flash");
  });

  it("con LOCAL_LLM_URL vince il modello locale anche se c'è LOVABLE_API_KEY", () => {
    const { cfg, models } = localLlmFromEnv(env({ LOVABLE_API_KEY: "K", LOCAL_LLM_URL: "http://pc/v1", LOCAL_LLM_MODEL: "qwen" }));
    expect(cfg).toMatchObject({ baseUrl: "http://pc/v1", provider: "local" });
    expect(cfg.apiKey).toBeUndefined();
    expect(cfg.passReasoning).toBeUndefined();
    expect(models.text).toBe("qwen");
  });

  it("toGatewayModel aggiunge google/ solo se manca", () => {
    expect(toGatewayModel("gemini-2.5-pro")).toBe("google/gemini-2.5-pro");
    expect(toGatewayModel("google/gemini-2.5-pro")).toBe("google/gemini-2.5-pro");
  });

  it("il reasoning parte solo se la configurazione lo inoltra", async () => {
    const f = vi.fn<FetchLike>(() => reply(okBody("x")));
    await callLocalChat({ model: "m", messages: msgs, reasoning: { effort: "low" } }, cfg, f);
    expect(JSON.parse(f.mock.calls[0][1].body).reasoning).toBeUndefined();
    await callLocalChat({ model: "m", messages: msgs, reasoning: { effort: "low" } }, { ...cfg, passReasoning: true }, f);
    expect(JSON.parse(f.mock.calls[1][1].body).reasoning).toEqual({ effort: "low" });
  });
});
