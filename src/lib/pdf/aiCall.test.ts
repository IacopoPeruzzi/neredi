import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { callGeminiOnce, callGeminiWithMeta, AiCallError } from "./aiCall";
import { fake } from "../../test/fakeSupabase";
import { MODEL_PDF_TEXT } from "../../config/constants";

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0);
});
afterEach(() => vi.useRealTimers());

const invoke = () => fake.client.functions.invoke;
const contents = { role: "user", parts: [{ text: "ciao" }] };

/** Esegue la chiamata facendo scorrere i timer del backoff. */
async function run<T>(p: Promise<T>): Promise<T> {
  const settled = p.then((v) => ({ v }), (e) => ({ e }));
  await vi.runAllTimersAsync();
  const r = (await settled) as { v?: T; e?: unknown };
  if ("e" in r) throw r.e;
  return r.v as T;
}

describe("callGeminiWithMeta", () => {
  it("costruisce il body per ai-proxy e restituisce testo e token", async () => {
    invoke().mockResolvedValue({ data: { text: "ok", keyUsed: "billing", usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3 } }, error: null });
    const r = await run(
      callGeminiWithMeta({ contents, systemInstruction: "sys", temperature: 0.1, responseMimeType: "application/json", disableThinking: true, reasoning: { effort: "low" } }),
    );
    expect(r).toEqual({ text: "ok", keyUsed: "billing", inputTokens: 10, outputTokens: 3 });
    expect(invoke()).toHaveBeenCalledWith("ai-proxy", {
      body: {
        model: MODEL_PDF_TEXT,
        contents,
        config: { systemInstruction: "sys", temperature: 0.1, responseMimeType: "application/json", thinkingConfig: { thinkingBudget: 0 }, reasoning: { effort: "low" } },
      },
    });
  });

  it("senza sessione: errore, nessuna chiamata", async () => {
    fake.session = null;
    await expect(run(callGeminiOnce({ contents }))).rejects.toThrow("Autenticazione richiesta");
    expect(invoke()).not.toHaveBeenCalled();
  });

  const httpError = (status: number) => ({ data: null, error: { message: "Edge Function returned a non-2xx status code", context: { status } } });

  it("nessun retry automatico: un 5xx è UNA chiamata sola, classificata come transitoria con lo status reale", async () => {
    invoke().mockResolvedValue(httpError(503));
    const err = await run(callGeminiOnce({ contents })).catch((e) => e);
    expect(err).toBeInstanceOf(AiCallError);
    expect(err).toMatchObject({ status: 503, kind: "server", transient: true });
    expect(invoke()).toHaveBeenCalledTimes(1);
  });

  it.each([
    [402, "credits", false],
    [401, "auth", false],
    [403, "auth", false],
    [429, "rate_limit", true],
    [500, "server", true],
    [502, "server", true],
    [400, "client", false],
  ])("status reale %i (error.context) → %s, transitorio=%s", async (status, kind, transient) => {
    invoke().mockResolvedValue(httpError(status));
    const err = await run(callGeminiOnce({ contents })).catch((e) => e);
    expect(err).toMatchObject({ status, kind, transient });
    expect(invoke()).toHaveBeenCalledTimes(1);
  });

  it("errore applicativo con status nel corpo (200 con data.error) e messaggi con il codice", async () => {
    invoke().mockResolvedValueOnce({ data: { error: "upstream", status: 502 }, error: null });
    await expect(run(callGeminiOnce({ contents }))).rejects.toMatchObject({ kind: "server", message: "upstream" });
    invoke().mockResolvedValueOnce({ data: null, error: { message: "401 Unauthorized" } });
    await expect(run(callGeminiOnce({ contents }))).rejects.toMatchObject({ kind: "auth" });
    invoke().mockResolvedValueOnce({ data: { error: "modello non consentito", status: 400 }, error: null });
    await expect(run(callGeminiOnce({ contents }))).rejects.toMatchObject({ kind: "client", message: "modello non consentito" });
  });

  it("errore di rete: nessun retry, classificato come rete (transitorio)", async () => {
    invoke().mockRejectedValue(new TypeError("Failed to fetch"));
    const err = await run(callGeminiOnce({ contents })).catch((e) => e);
    expect(err).toMatchObject({ status: 0, kind: "network", transient: true });
    expect(invoke()).toHaveBeenCalledTimes(1);
  });

  it("AbortSignal già annullato: nessuna chiamata", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(run(callGeminiOnce({ contents, signal: ctrl.signal }))).rejects.toThrow("Operazione annullata");
    expect(invoke()).not.toHaveBeenCalled();
  });
});
