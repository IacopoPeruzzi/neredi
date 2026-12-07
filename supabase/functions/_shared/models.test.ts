import { describe, it, expect } from "vitest";
import { pickLocalModel, DEFAULT_CHAT_LABEL } from "./models";

const models = { text: "qwen-testo", chat: "qwen-chat", vision: "qwen-vl", contextualize: "qwen-testo" };

describe("pickLocalModel", () => {
  it("immagini → modello con visione, qualunque etichetta (anche la rilettura OCR)", () => {
    expect(pickLocalModel("gemini-2.5-flash-lite", true, models)).toBe("qwen-vl");
    expect(pickLocalModel("gemini-3.8-flash", true, models)).toBe("qwen-vl");
  });

  it("etichetta della chat → modello della chat; ogni altra etichetta → modello di base", () => {
    expect(pickLocalModel(DEFAULT_CHAT_LABEL, false, models)).toBe("qwen-chat");
    expect(pickLocalModel("gemini-2.5-flash-lite", false, models)).toBe("qwen-testo");
    expect(pickLocalModel("qualunque", false, models)).toBe("qwen-testo");
  });

  it("etichetta della chat configurabile", () => {
    expect(pickLocalModel("chat-x", false, models, "chat-x")).toBe("qwen-chat");
    expect(pickLocalModel(DEFAULT_CHAT_LABEL, false, models, "chat-x")).toBe("qwen-testo");
  });
});
