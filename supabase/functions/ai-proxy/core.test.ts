import { describe, it, expect, vi } from "vitest";
import { handleInference, wantsWebSearch, type ProxyDeps } from "./core";
import type { FetchLike } from "../_shared/local-llm";

const reply = (body: unknown, status = 200): ReturnType<FetchLike> =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const okBody = (content: string, finish = "stop") => ({ choices: [{ message: { content }, finish_reason: finish }], usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 } });

function deps(f: FetchLike): ProxyDeps {
  return {
    cfg: { baseUrl: "http://pc:11434/v1", jsonMode: "json_object", timeoutMs: 1000 },
    models: { text: "testo", chat: "chat", vision: "visione", contextualize: "testo" },
    chatLabel: "gemini-3.1-flash-lite",
    fetchImpl: f,
    sleep: vi.fn(async () => {}),
  };
}
const sent = (f: ReturnType<typeof vi.fn<FetchLike>>, i = 0) => JSON.parse(f.mock.calls[i][1].body);

describe("ai-proxy → modello locale", () => {
  it("chat: system prompt + storia (model → assistant), modello della chat, risposta nella forma Gemini", async () => {
    const f = vi.fn<FetchLike>(() => reply(okBody("Risposta clinica")));
    const r = await handleInference(
      {
        model: "gemini-3.1-flash-lite",
        contents: [{ role: "user", parts: [{ text: "caso" }] }, { role: "model", parts: [{ text: "ok" }] }, { role: "user", parts: [{ text: "domanda" }] }],
        config: { systemInstruction: { parts: [{ text: "Sei NeReDi" }] }, temperature: 0.1, maxOutputTokens: 16384, reasoning: { effort: "low" } },
      },
      deps(f),
    );
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      text: "Risposta clinica",
      candidates: [{ content: { parts: [{ text: "Risposta clinica" }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3, totalTokenCount: 10, reasoningTokenCount: 0 },
      modelUsed: "chat",
      keyUsed: "local",
    });
    const body = sent(f);
    expect(body.model).toBe("chat");
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(body).toMatchObject({ temperature: 0.1, max_tokens: 16384 });
    expect(body.reasoning).toBeUndefined();
  });

  it("estrazione da immagine (OCR): modello con visione, immagine come data URL, JSON richiesto", async () => {
    const f = vi.fn<FetchLike>(() => reply(okBody('{"testo":"..."}')));
    const r = await handleInference(
      { model: "gemini-2.5-flash-lite", contents: [{ role: "user", parts: [{ text: "Trascrivi" }, { inlineData: { mimeType: "image/jpeg", data: "QUJD" } }] }], config: { responseMimeType: "application/json", temperature: 0 } },
      deps(f),
    );
    expect(r.status).toBe(200);
    const body = sent(f);
    expect(body.model).toBe("visione");
    expect(body.messages[0].content[1]).toEqual({ type: "image_url", image_url: { url: "data:image/jpeg;base64,QUJD" } });
    expect(body.response_format).toEqual({ type: "json_object" });
  });

  it("estrazione dal testo: modello di base; troncamento riportato come MAX_TOKENS", async () => {
    const f = vi.fn<FetchLike>(() => reply(okBody("parziale", "length")));
    const r = await handleInference({ model: "gemini-2.5-flash-lite", contents: "testo del referto" }, deps(f));
    expect(sent(f).model).toBe("testo");
    expect((r.body.candidates as Array<{ finishReason: string }>)[0].finishReason).toBe("MAX_TOKENS");
  });

  it("ricerca web richiesta: 501 non ritentabile, nessuna chiamata al modello", async () => {
    const f = vi.fn<FetchLike>();
    const r = await handleInference({ model: "gemini-3.1-flash-lite", contents: "x", config: { tools: [{ googleSearch: {} }] } }, deps(f));
    expect(r.status).toBe(501);
    expect(r.body.retryable).toBe(false);
    expect(f).not.toHaveBeenCalled();
    expect(wantsWebSearch([{ google_search_retrieval: {} }])).toBe(true);
    expect(wantsWebSearch(undefined)).toBe(false);
  });

  it("errore transitorio (modello in caricamento): un secondo tentativo, poi la risposta", async () => {
    let n = 0;
    const f = vi.fn<FetchLike>(() => (++n === 1 ? reply({ error: "loading" }, 503) : reply(okBody("ok"))));
    const d = deps(f);
    const r = await handleInference({ contents: "x" }, d);
    expect(r.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(2);
    expect(d.sleep).toHaveBeenCalledWith(2000);
  });

  it("risposta vuota due volte: 503 ritentabile (mai una bolla vuota)", async () => {
    const f = vi.fn<FetchLike>(() => reply(okBody("<think>solo ragionamento</think>")));
    const r = await handleInference({ contents: "x" }, deps(f));
    expect(r).toMatchObject({ status: 503, body: { retryable: true } });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("errore non transitorio (modello inesistente): nessun secondo tentativo, 502 non ritentabile", async () => {
    const f = vi.fn<FetchLike>(() => reply({ error: "model not found" }, 404));
    const r = await handleInference({ contents: "x" }, deps(f));
    expect(r).toMatchObject({ status: 502, body: { retryable: false } });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("tempo scaduto: nessun secondo tentativo (raddoppierebbe l'attesa), errore ritentabile", async () => {
    const f = vi.fn<FetchLike>((_u, init) => new Promise((_res, rej) => init.signal?.addEventListener("abort", () => rej(new Error("aborted")))));
    const d = { ...deps(f), cfg: { ...deps(f).cfg, timeoutMs: 10 } };
    const r = await handleInference({ contents: "x" }, d);
    expect(r).toMatchObject({ status: 503, body: { retryable: true } });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("payload non valido: 400", async () => {
    expect((await handleInference({}, deps(vi.fn()))).status).toBe(400);
    expect((await handleInference({ contents: [] }, deps(vi.fn()))).status).toBe(400);
  });
});

describe("ai-proxy → gateway Lovable AI", () => {
  const gw = (f: FetchLike): ProxyDeps => ({ ...deps(f), cfg: { baseUrl: "https://ai.gateway.lovable.dev/v1", apiKey: "K", jsonMode: "json_object", timeoutMs: 1000, provider: "lovable", passReasoning: true } });
  const req = { model: "gemini-3.1-flash-lite", contents: [{ role: "user", parts: [{ text: "ciao" }] }], config: { reasoning: { effort: "low" } } };

  it("inoltra il reasoning e dichiara keyUsed «lovable»", async () => {
    const f = vi.fn<FetchLike>(() => reply(okBody("ok")));
    const r = await handleInference(req, gw(f));
    expect(r.status).toBe(200);
    expect(r.body.keyUsed).toBe("lovable");
    expect(sent(f).reasoning).toEqual({ effort: "low" });
  });

  it("402 (crediti esauriti): errore non ritentabile, nessun secondo tentativo", async () => {
    const f = vi.fn<FetchLike>(() => reply({ error: "payment required" }, 402));
    const r = await handleInference(req, gw(f));
    expect(r.status).toBe(402);
    expect(r.body).toMatchObject({ retryable: false });
    expect(f).toHaveBeenCalledTimes(1);
  });
});
