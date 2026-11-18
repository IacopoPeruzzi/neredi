import { describe, it, expect } from "vitest";
import { assembleContents, Budget, chargeFor, reserveFor, cacheKey, SafeError, safeMessage, embedTokensUpperBound, isInside, classifyFinish, estimateTokens, unsupportedNumbers, mentionsWiki, blindOrder, rng, chunkDocs, topChunks, ragContext, SCRIPTS, type PazDoc } from "./valuta-lib";

const doc = (name: string, date: string | null, text = "Hb 11.2 g/dl"): PazDoc => ({ fileName: name, documentDate: date, summary: `sintesi ${name}`, data: [{ category: "Esami", value: "Hb 11.2" }], extractedText: text, fullText: text });
const NOW = new Date("2026-10-18T10:00:00Z");
const texts = (c: ReturnType<typeof assembleContents>) => c.map((x) => x.parts.map((p) => p.text).join("\n"));

describe("assembleContents (stesso ordine della chat)", () => {
  const base = { docs: [doc("B.pdf", "2026-02-01"), doc("A.pdf", "2026-01-01")], history: [], question: "Domanda?", now: NOW };
  it("con RAG e wiki: tempo, documenti, RAG paziente, wiki, domanda; documenti in ordine cronologico", () => {
    const t = texts(assembleContents({ ...base, ragText: "[A.pdf]\npassaggio", wikiMsg: "[RIFERIMENTI DALLA WIKI DI LIBRERIA] x" }));
    expect(t[0]).toContain("CONTESTO TEMPORALE");
    expect(t[1]).toContain("SINTESI E DATI CLINICI ESTRATTI");
    expect(t[1].indexOf("A.pdf")).toBeLessThan(t[1].indexOf("B.pdf"));
    expect(t[1]).not.toContain("[DOCUMENTO:"); // con il RAG non si rimanda il testo dei documenti
    expect(t[2]).toContain("CONTESTO RILEVANTE DAI DOCUMENTI DEL PAZIENTE");
    expect(t[3]).toContain("WIKI DI LIBRERIA");
    expect(t[4]).toBe("Domanda?");
  });
  it("senza wiki il blocco manca; senza RAG si ripiega sul testo dei documenti", () => {
    const t = texts(assembleContents({ ...base, ragText: "", wikiMsg: null }));
    expect(t.join("\n")).not.toContain("WIKI");
    expect(t[1]).toContain("[DOCUMENTO: A.pdf]");
  });
  it("la cronologia sta prima della domanda con i ruoli giusti", () => {
    const c = assembleContents({ ...base, ragText: "", wikiMsg: null, history: [{ role: "user", text: "q1" }, { role: "model", text: "r1" }] });
    expect(c.slice(-3).map((x) => x.role)).toEqual(["user", "model", "user"]);
    expect(c.at(-1)!.parts[0].text).toBe("Domanda?");
  });
});

describe("Budget", () => {
  it("si ferma prima di superare il tetto", () => {
    const b = new Budget(1, 1, 10); // $1/M in, $10/M out
    expect(b.canAfford(100_000, 10_000)).toBe(true); // 0,1 + 0,1
    b.add(500_000, 50_000); // 0,5 + 0,5 = 1,0
    expect(b.spent).toBeCloseTo(1);
    expect(b.canAfford(1, 1)).toBe(false);
  });
  it("rifiuta tetto o prezzi non positivi", () => {
    expect(() => new Budget(0, 1, 1)).toThrow();
    expect(() => new Budget(1, 0, 1)).toThrow();
  });
  it("il tetto vale sul caso PEGGIORE prenotato (output massimo + thinking), non su una stima media", () => {
    const b = new Budget(1.2, 0.5, 3);
    b.add(1_000_000 * 1, 1_000_000 * 0.2); // 0,5 + 0,6 = 1,1 → residuo 0,1
    const r = reserveFor(30_000, 16384); // ~11.250 in + 18.432 out ≈ 0,0056 + 0,0553
    expect(b.canAfford(r.inTok, r.outTok)).toBe(true);
    b.add(0, 25_000); // +0,075 → residuo 0,025
    expect(b.canAfford(r.inTok, r.outTok)).toBe(false);
  });
  it("embedding e altre spese contano nel tetto", () => {
    const b = new Budget(1, 0.5, 3);
    b.addUsd(0.9);
    expect(b.canAffordUsd(0.2)).toBe(false);
    expect(b.canAffordUsd(0.1)).toBe(true);
  });
  it("senza metadati d'uso (o incompleti) si addebita il caso peggiore e si segnala", () => {
    expect(chargeFor(undefined, 100, 900)).toEqual({ inTok: 100, outTok: 900, complete: false });
    expect(chargeFor({ promptTokenCount: 10 }, 100, 900).complete).toBe(false);
    expect(chargeFor({ promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 7 }, 100, 900)).toEqual({ inTok: 10, outTok: 12, complete: true });
  });
  it("la cache degli embedding cambia se cambia il testo, il modello o la dimensione (stesso numero di chunk)", () => {
    const a = cacheKey([{ content: "uno" }, { content: "due" }], "m", 1024);
    expect(cacheKey([{ content: "uno" }, { content: "due" }], "m", 1024)).toBe(a);
    expect(cacheKey([{ content: "uno" }, { content: "tre" }], "m", 1024)).not.toBe(a);
    expect(cacheKey([{ content: "uno" }, { content: "due" }], "m2", 1024)).not.toBe(a);
    expect(cacheKey([{ content: "uno" }, { content: "due" }], "m", 768)).not.toBe(a);
  });
  it("stima prudente dei token", () => expect(estimateTokens(3200)).toBe(1000));
});

describe("controlli sulle risposte", () => {
  it("numeri non presenti nel contesto: decimali e ≥ 10; esclusi anni e interi piccoli", () => {
    expect(unsupportedNumbers("Hb 11,2 e Hb 9.1 nel 2025, 3 punti, 48 ore", "Hb 11.2")).toEqual(["9.1", "48"]);
  });
  it("attribuzione alla wiki", () => {
    expect(mentionsWiki("Dalla wiki di libreria risulta")).toBe(true);
    expect(mentionsWiki("secondo le linee guida")).toBe(false);
  });
});

describe("messaggi di errore", () => {
  it("si stampa solo il testo predefinito: mai quello di eccezioni arbitrarie", () => {
    expect(safeMessage(new SafeError("Gemini ha risposto 500"))).toBe("Gemini ha risposto 500");
    expect(safeMessage(new SyntaxError('Unexpected token D in JSON at "DATI_CLINICI Hb 7.1"'))).not.toContain("Hb");
    expect(safeMessage("Hb 7.1")).not.toContain("Hb");
  });
});

describe("esito di una generazione", () => {
  it("solo STOP con testo è utilizzabile", () => {
    expect(classifyFinish("STOP", "risposta")).toBe("ok");
    expect(classifyFinish(undefined, "risposta")).toBe("ok");
    expect(classifyFinish("MAX_TOKENS", "risposta a metà")).toBe("troncata");
    expect(classifyFinish("SAFETY", "x")).toBe("bloccata");
    expect(classifyFinish("STOP", "  ")).toBe("vuota");
  });
});

describe("limiti garantiti", () => {
  it("token di embedding: mai sotto i byte (tetto 2048)", () => {
    expect(embedTokensUpperBound("abc")).toBe(3);
    expect(embedTokensUpperBound("è")).toBe(2); // 2 byte UTF-8
    expect(embedTokensUpperBound("x".repeat(5000))).toBe(2048);
  });
  it("percorsi: dentro o fuori dal repository", () => {
    expect(isInside("/r/repo/out", "/r/repo")).toBe(true);
    expect(isInside("/r/repo", "/r/repo")).toBe(true);
    expect(isInside("/r/repo-external-material/out", "/r/repo")).toBe(false);
    expect(isInside("/r/altro", "/r/repo")).toBe(false);
  });
});

describe("valutazione cieca", () => {
  it("l'ordine è riproducibile con lo stesso seme e contiene entrambe le condizioni", () => {
    const a = blindOrder(["A", "B"], rng(7));
    expect(blindOrder(["A", "B"], rng(7))).toEqual(a);
    expect([...a].sort()).toEqual(["A", "B"]);
  });
  it("con semi diversi escono entrambi gli ordini", () => {
    const seen = new Set(Array.from({ length: 30 }, (_, i) => blindOrder(["A", "B"], rng(i)).join("")));
    expect(seen).toEqual(new Set(["AB", "BA"]));
  });
});

describe("chunk e ricerca", () => {
  it("chunkDocs usa il testo integrale e tiene il nome del file", () => {
    const ch = chunkDocs([doc("A.pdf", null, "riga ".repeat(600))]);
    expect(ch.length).toBeGreaterThan(1);
    expect(ch.every((c) => c.fileName === "A.pdf")).toBe(true);
  });
  it("topChunks ordina per coseno e ragContext formatta come la chat", () => {
    const r = topChunks([1, 0], [{ embedding: [0, 1], n: "x" }, { embedding: [1, 0], n: "y" }], 1);
    expect(r[0].chunk.n).toBe("y");
    expect(ragContext([{ fileName: "A.pdf", content: "c" }])).toBe("[A.pdf]\nc");
  });
  it("le conversazioni sono 4 da 3 messaggi", () => {
    expect(SCRIPTS).toHaveLength(4);
    expect(SCRIPTS.every((s) => s.turns.length === 3)).toBe(true);
  });
});
