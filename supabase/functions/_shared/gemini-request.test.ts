import { describe, it, expect } from "vitest";
import { toNativePayload, toGroundedPayload, fromNativeResponse, classifyNativeStatus } from "./gemini-request";

describe("toNativePayload", () => {
  it("chat: contents invariati, systemInstruction stringa → parts, reasoning.effort low su un modello 3.x → thinkingLevel; campi del contratto non inoltrati", () => {
    const body = {
      model: "gemini-3.1-flash-lite",
      contents: [{ role: "user", parts: [{ text: "ciao" }] }],
      config: { systemInstruction: "sei un fisioterapista", temperature: 0.2, maxOutputTokens: 16384, reasoning: { effort: "low" }, apiKey: "SEGRETA", foo: 1 },
    };
    const p = toNativePayload(body);
    expect(p.contents).toEqual(body.contents);
    expect(p.systemInstruction).toEqual({ parts: [{ text: "sei un fisioterapista" }] });
    expect(p.generationConfig).toEqual({ temperature: 0.2, maxOutputTokens: 16384, thinkingConfig: { thinkingLevel: "low" } });
    expect(JSON.stringify(p)).not.toContain("SEGRETA");
    expect(JSON.stringify(p)).not.toContain("reasoning");
  });
  it("modello 2.5: reasoning → thinkingBudget; thinkingConfig esplicito del client vince", () => {
    expect(toNativePayload({ model: "gemini-2.5-flash-lite", contents: [], config: { reasoning: { effort: "low" } } }).generationConfig).toEqual({ thinkingConfig: { thinkingBudget: 1024 } });
    expect(toNativePayload({ model: "gemini-2.5-flash-lite", contents: [], config: { reasoning: { effort: "high" }, thinkingConfig: { thinkingBudget: 0 } } }).generationConfig).toEqual({ thinkingConfig: { thinkingBudget: 0 } });
  });
  it("PDF: contents come oggetto singolo (testo + immagine) → array; JSON mode e tools passano; nessuna systemInstruction vuota", () => {
    const content = { parts: [{ text: "leggi" }, { inlineData: { mimeType: "image/png", data: "AAA" } }] };
    const p = toNativePayload({ model: "gemini-2.5-flash-lite", contents: content, config: { responseMimeType: "application/json", systemInstruction: "", tools: [{ googleSearch: {} }] } });
    expect(p.contents).toEqual([content]);
    expect(p.generationConfig).toEqual({ responseMimeType: "application/json" });
    expect(p.systemInstruction).toBeUndefined();
    expect(p.tools).toEqual([{ googleSearch: {} }]);
  });
  it("stringhe nei contents diventano turni utente; contents assente → array vuoto", () => {
    expect(toNativePayload({ contents: ["a"] }).contents).toEqual([{ role: "user", parts: [{ text: "a" }] }]);
    expect(toNativePayload({}).contents).toEqual([]);
  });
});

describe("toGroundedPayload (ricerca web)", () => {
  it("regressione: la config della chat (con reasoning) non porta `reasoning` né thinking nel payload nativo, e restano strumenti, istruzioni e temperatura", () => {
    const p = toGroundedPayload({
      model: "gemini-3.1-flash-lite",
      contents: [{ role: "user", parts: [{ text: "ciao" }] }],
      config: { systemInstruction: { parts: [{ text: "sei un fisioterapista" }] }, temperature: 0.2, reasoning: { effort: "low" }, tools: [{ googleSearch: {} }] },
    });
    expect(p.generationConfig).toEqual({ temperature: 0.2 });
    expect(JSON.stringify(p)).not.toMatch(/reasoning|thinking/);
    expect(p.tools).toEqual([{ googleSearch: {} }]);
    expect(p.systemInstruction).toEqual({ parts: [{ text: "sei un fisioterapista" }] });
  });
});

describe("fromNativeResponse", () => {
  it("esclude i part di thinking, conta il ragionamento fra i candidati e riporta il modello", () => {
    const r = fromNativeResponse({
      candidates: [{ content: { parts: [{ text: "pensiero", thought: true }, { text: "Risposta " }, { text: "finale" }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, thoughtsTokenCount: 30, totalTokenCount: 180 },
    }, "m1");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.out.text).toBe("Risposta finale");
      expect(r.out.usageMetadata).toEqual({ promptTokenCount: 100, candidatesTokenCount: 80, totalTokenCount: 180, reasoningTokenCount: 30 });
      expect(r.out.modelUsed).toBe("m1");
      expect(r.out.keyUsed).toBe("gemini");
      expect(r.out.candidates).toHaveLength(1);
    }
  });
  it("nessun testo (filtro, troncamento, solo thinking) = errore ritentabile con il motivo, mai una bolla vuota", () => {
    for (const data of [{}, { candidates: [] }, { candidates: [{ content: { parts: [{ text: "x", thought: true }] }, finishReason: "MAX_TOKENS" }] }, { promptFeedback: { blockReason: "SAFETY" } }]) {
      const r = fromNativeResponse(data, "m");
      expect(r.ok).toBe(false);
      if (!r.ok) { expect(r.retryable).toBe(true); expect(r.reason).toMatch(/finishReason/); }
    }
  });
  it("mantiene i candidati completi (groundingMetadata della ricerca web)", () => {
    const cand = { content: { parts: [{ text: "ok" }] }, groundingMetadata: { webSearchQueries: ["q"] } };
    const r = fromNativeResponse({ candidates: [cand] }, "m", "gemini-grounding");
    expect(r.ok && (r.out.candidates[0] as any).groundingMetadata.webSearchQueries).toEqual(["q"]);
  });
});

describe("classifyNativeStatus", () => {
  it("429/5xx/rete ritentabili (429 = quota); 400/401/403/404 no", () => {
    expect(classifyNativeStatus(429)).toEqual({ retryable: true, quota: true });
    for (const s of [0, 500, 503]) expect(classifyNativeStatus(s)).toEqual({ retryable: true, quota: false });
    for (const s of [400, 401, 403, 404]) expect(classifyNativeStatus(s)).toEqual({ retryable: false, quota: false });
  });
});
