import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useChat } from "./useChat";
import { fake, mockFetch, jsonResponse } from "../test/fakeSupabase";
import { geminiResponse, ragChunks } from "../test/llmFixtures";
import type { DocumentAnalysis, FileData, LibraryItem } from "../types";

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

const doc = (fileName: string, extra: Partial<DocumentAnalysis> = {}): DocumentAnalysis => ({
  fileId: fileName,
  fileName,
  summary: `sintesi ${fileName}`,
  data: [],
  isValidated: true,
  extractedText: `testo integrale ${fileName}`,
  ...extra,
});

interface Opts {
  docs?: DocumentAnalysis[];
  files?: FileData[];
  library?: LibraryItem[];
  patientId?: string | null;
}

function setup({ docs = [], files = [], library = [], patientId = "paz-1" }: Opts = {}) {
  return renderHook(
    (p: Opts) => useChat("gemini-test", p.files ?? files, p.docs ?? docs, p.library ?? library, p.patientId === undefined ? patientId : p.patientId),
    { initialProps: {} as Opts },
  );
}

/** Testi di tutte le parti inviate al modello, nell'ordine. */
const sentTexts = (body: any): string[] => body.contents.flatMap((c: any) => c.parts.map((p: any) => p.text));

describe("useChat.sendMessage", () => {
  it("invia la domanda ad ai-proxy col token utente e mostra la risposta formattata", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("Ipotesi: anemia. Vedi Emocromo.pdf"));
    const fetchSpy = mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result } = setup({ docs: [doc("Emocromo.pdf")] });

    await act(() => result.current.sendMessage("Cosa ne pensi?"));

    const [, init] = fetchSpy.mock.calls.find(([u]) => String(u).includes("ai-proxy"))!;
    expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
    const body = ai.mock.calls[0][0] as any;
    expect(body.model).toBe("gemini-test");
    expect(body.config).toMatchObject({ temperature: 0.1, maxOutputTokens: 16384, reasoning: { effort: "low" } });
    expect(body.config.systemInstruction.parts[0].text).toContain("[CARTELLA_CLINICA]");
    expect(body.config.tools).toBeUndefined();
    expect(body.apiKey).toBeUndefined();

    const msgs = result.current.messages;
    expect(msgs.map((m) => m.role)).toEqual(["user", "model"]);
    expect(msgs[1].text).toContain("[Emocromo.pdf](citation:Emocromo.pdf)");
    expect(msgs[1].ragInfo).toEqual({ status: "empty", count: 0 });
    expect(result.current.isProcessing).toBe(false);
  });

  it("RAG con risultati: contesto prioritario, niente testo integrale, citazioni alla pagina giusta", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("Vedi [Emocromo.pdf]"));
    const rag = vi.fn((_body?: any) =>
      ragChunks(
        { documentName: "Emocromo.pdf", content: "Hb 9.8", pageStart: 3, pageEnd: 4 },
        { documentName: "Emocromo.pdf", content: "PLT", pageStart: 7 },
      ),
    );
    mockFetch({ "rag-search": rag, "ai-proxy": ai });
    const { result } = setup({ docs: [doc("Emocromo.pdf")] });

    await act(() => result.current.sendMessage("Emoglobina?"));

    expect(rag.mock.calls[0][0]).toEqual({ query: "Emoglobina?", patientId: "paz-1", topK: 30, topN: 8, includeWiki: true });
    const texts = sentTexts(ai.mock.calls[0][0]).join("\n");
    expect(texts).toContain("[CONTESTO RILEVANTE DAI DOCUMENTI DEL PAZIENTE]");
    expect(texts).toContain("[Emocromo.pdf (pag. 3-4)]\nHb 9.8");
    expect(texts).not.toContain("testo integrale Emocromo.pdf");
    const reply = result.current.messages[1];
    expect(reply.text).toContain("(citation:Emocromo.pdf#3)");
    expect(reply.ragInfo).toEqual({ status: "hit", count: 2, sources: ["Emocromo.pdf"] });
  });

  it("il modello cita «[file, pag. 7]»: il link apre la pagina 7 (è tra i chunk dati), non quella del primo chunk (caso reale 18/10/2026)", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("Hb [Emocromo.pdf, pag. 7] e inventata [Emocromo.pdf, pag. 99]"));
    const rag = vi.fn((_body?: any) =>
      ragChunks(
        { documentName: "Emocromo.pdf", content: "Hb 9.8", pageStart: 3, pageEnd: 4 },
        { documentName: "Emocromo.pdf", content: "PLT", pageStart: 7 },
      ),
    );
    mockFetch({ "rag-search": rag, "ai-proxy": ai });
    const { result } = setup({ docs: [doc("Emocromo.pdf")] });
    await act(() => result.current.sendMessage("Emoglobina?"));
    const text = result.current.messages[1].text;
    expect(text).toContain("(citation:Emocromo.pdf#7)");
    expect(text).toContain("pag. 99](citation:Emocromo.pdf#3)"); // pagina inventata: si torna al chunk più pertinente
  });

  it("chunk che copre molte pagine (1-100): la pagina 75 dichiarata è valida (review Codex)", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("Vedi [Lungo.pdf, pag. 75]"));
    mockFetch({ "rag-search": () => ragChunks({ documentName: "Lungo.pdf", content: "x", pageStart: 1, pageEnd: 100 }), "ai-proxy": ai });
    const { result } = setup({ docs: [doc("Lungo.pdf")] });
    await act(() => result.current.sendMessage("?"));
    expect(result.current.messages[1].text).toContain("(citation:Lungo.pdf#75)");
  });

  it("scheda clinica: entra nel contesto anche SENZA documenti; senza scheda non compare", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ({ chunks: [] }), "ai-proxy": ai });
    const scheda = "[SCHEDA CLINICA DEL PAZIENTE] (…)\n## Anamnesi recente\nFattori aggravanti: lavori sopra la testa";
    const { result } = renderHook(() => useChat("gemini-test", [], [], [], "paz-1", undefined, { name: null, code: null, clinicalRecord: scheda }));
    await act(() => result.current.sendMessage("Da dove parto?"));
    expect(sentTexts(ai.mock.calls[0][0]).join("\n")).toContain("Fattori aggravanti: lavori sopra la testa");

    const ai2 = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ({ chunks: [] }), "ai-proxy": ai2 });
    const senza = renderHook(() => useChat("gemini-test", [], [], [], "paz-1", undefined, { name: null, code: null, clinicalRecord: null }));
    await act(() => senza.result.current.sendMessage("Da dove parto?"));
    expect(sentTexts(ai2.mock.calls[0][0]).join("\n")).not.toContain("SCHEDA CLINICA");
  });

  it("Fase 6b: i chunk della wiki entrano come blocco separato DOPO i documenti del paziente, con l'articolo tra parentesi", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    const rag = vi.fn((_body?: any) => ({
      ...ragChunks({ documentName: "Emocromo.pdf", content: "Hb 9.8", pageStart: 3 }),
      wikiChunks: [{ source: "WIKI:wiki-anemia:2", articleTitle: "ANEMIA", content: "Ferritina bassa: carenza di ferro.", similarity: 0.8 }],
    }));
    mockFetch({ "rag-search": rag, "ai-proxy": ai });
    const { result } = setup({ docs: [doc("Emocromo.pdf")] });
    await act(() => result.current.sendMessage("Emoglobina?"));
    const texts = sentTexts(ai.mock.calls[0][0]);
    const iPaz = texts.findIndex((t) => t.includes("[CONTESTO RILEVANTE DAI DOCUMENTI DEL PAZIENTE]"));
    const iWiki = texts.findIndex((t) => t.includes("[RIFERIMENTI DALLA WIKI DI LIBRERIA]"));
    expect(iPaz).toBeGreaterThanOrEqual(0);
    expect(iWiki).toBeGreaterThan(iPaz);
    expect(texts[iWiki]).toContain("[ANEMIA]\nFerritina bassa");
    expect(texts[iWiki]).toContain("NON dati di questo paziente");
    expect(texts[iPaz]).not.toContain("Ferritina"); // il paziente e la wiki non si mescolano
    expect(result.current.messages[1].ragInfo).toEqual({ status: "hit", count: 1, sources: ["Emocromo.pdf"] });
  });

  it("Fase 6b: nessun chunk del paziente ma la wiki sì → wiki nel contesto, il fallback sul testo del paziente resta com'era", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ({ chunks: [], wikiChunks: [{ source: "WIKI:wiki-x:0", articleTitle: "X", content: "contenuto wiki", similarity: 0.7 }] }), "ai-proxy": ai });
    const { result } = setup({ docs: [doc("Emocromo.pdf")] });
    await act(() => result.current.sendMessage("domanda"));
    const texts = sentTexts(ai.mock.calls[0][0]).join("\n");
    expect(texts).toContain("[X]\ncontenuto wiki");
    expect(texts).toContain("testo integrale Emocromo.pdf");
    expect(result.current.messages[1].ragInfo).toEqual({ status: "empty", count: 0 });
  });

  it("Fase 6b: senza wikiChunks (funzione non aggiornata, indice vuoto, soglia non superata) la chat è identica a prima", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ({ chunks: [], wikiChunks: [] }), "ai-proxy": ai });
    const { result } = setup({ docs: [doc("Emocromo.pdf")] });
    await act(() => result.current.sendMessage("domanda"));
    expect(sentTexts(ai.mock.calls[0][0]).join("\n")).not.toContain("WIKI DI LIBRERIA");
  });

  it("T4.7: due documenti con lo stesso nome (id diversi) → il link NON porta la pagina di uno dei due; stesso documento → pagina", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("Vedi [Referto.pdf]"));
    const rag = vi.fn((_body?: any) =>
      ragChunks(
        { documentName: "Referto.pdf", documentId: "d1", content: "a", pageStart: 3 },
        { documentName: "Referto.pdf", documentId: "d2", content: "b", pageStart: 5 },
      ),
    );
    mockFetch({ "rag-search": rag, "ai-proxy": ai });
    const { result } = setup({ docs: [doc("Referto.pdf")] });
    await act(() => result.current.sendMessage("domanda"));
    expect(result.current.messages[1].text).toContain("(citation:Referto.pdf)"); // nessuna pagina: sarebbe del documento sbagliato

    const rag2 = vi.fn((_body?: any) =>
      ragChunks(
        { documentName: "Referto.pdf", documentId: "d1", content: "a", pageStart: 3 },
        { documentName: "Referto.pdf", documentId: "d1", content: "b", pageStart: 5 },
      ),
    );
    mockFetch({ "rag-search": rag2, "ai-proxy": ai });
    const second = setup({ docs: [doc("Referto.pdf")] });
    await act(() => second.result.current.sendMessage("domanda"));
    expect(second.result.current.messages[1].text).toContain("(citation:Referto.pdf#3)");
  });

  it("RAG non raggiungibile: fallback al testo integrale dei documenti", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => jsonResponse({ error: "x" }, 500), "ai-proxy": ai });
    const { result } = setup({ docs: [doc("Rx.pdf")] });

    await act(() => result.current.sendMessage("?"));

    expect(sentTexts(ai.mock.calls[0][0]).join("\n")).toContain("[DOCUMENTO: Rx.pdf]\ntesto integrale Rx.pdf");
    expect(result.current.messages[1].ragInfo).toEqual({ status: "unavailable", count: 0 });
  });

  it("RAG 200 con nota 'non indicizzati' → unavailable", async () => {
    mockFetch({ "rag-search": () => ({ chunks: [], note: "Documenti non ancora indicizzati" }), "ai-proxy": () => geminiResponse("ok") });
    const { result } = setup();
    await act(() => result.current.sendMessage("?"));
    expect(result.current.messages[1].ragInfo).toEqual({ status: "unavailable", count: 0 });
  });

  it("senza paziente attivo il RAG non viene interrogato", async () => {
    const fetchSpy = mockFetch({ "ai-proxy": () => geminiResponse("ok") });
    const { result } = setup({ patientId: null });
    await act(() => result.current.sendMessage("?"));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(result.current.messages[1].ragInfo).toEqual({ status: "off", count: 0 });
  });

  it("documenti in ordine cronologico, data per prima; contesto temporale in testa", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result } = setup({
      docs: [doc("Recente.pdf", { documentDate: "2026-05-01" }), doc("SenzaData.pdf"), doc("Vecchio.pdf", { documentDate: "01/02/2025" })],
    });
    await act(() => result.current.sendMessage("?"));
    const texts = sentTexts(ai.mock.calls[0][0]);
    expect(texts[0]).toMatch(/^\[CONTESTO TEMPORALE ATTUALE\]/);
    const json = texts.find((t) => t.startsWith("[SINTESI E DATI CLINICI ESTRATTI]"))!;
    const order = ["Vecchio.pdf", "Recente.pdf", "SenzaData.pdf"].map((n) => json.indexOf(n));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("i documenti aggiunti a conversazione in corso vengono marcati come nuovi", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result, rerender } = setup({ docs: [doc("A.pdf")] });
    await act(() => result.current.sendMessage("primo"));
    expect(sentTexts(ai.mock.calls[0][0]).join()).not.toContain("aggiuntoInConversazione");

    rerender({ docs: [doc("A.pdf"), doc("B.pdf")] });
    await act(() => result.current.sendMessage("secondo"));
    const json = sentTexts(ai.mock.calls[1][0]).find((t) => t.startsWith("[SINTESI"))!;
    expect(json).toContain("ATTENZIONE: i documenti con \"aggiuntoInConversazione\": true");
    // Solo nel JSON (la nota ATTENZIONE cita la stessa chiave): marcato B, non A.
    const payload = JSON.parse(json.slice(json.indexOf("\n[") + 1));
    expect(payload.map((d: any) => [d.fileName, d.aggiuntoInConversazione])).toEqual([["A.pdf", undefined], ["B.pdf", true]]);
  });

  it("la cronologia della chat entra nei contents del turno successivo", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("risposta"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result } = setup();
    await act(() => result.current.sendMessage("uno"));
    await act(() => result.current.sendMessage("due"));
    const contents = (ai.mock.calls[1][0] as any).contents.slice(-3);
    expect(contents.map((c: any) => [c.role, c.parts[0].text])).toEqual([
      ["user", "uno"],
      ["model", "risposta"],
      ["user", "due"],
    ]);
  });

  // Metadati di revisione (#31): il valore precedente a una correzione e la provenienza manuale NON sono dati clinici e non vanno mai al modello.
  it("le voci con metadati di revisione (original/manual) arrivano al modello senza quei campi, il resto invariato", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const item = { id: "i1", category: "Esami", value: "Hb 12.0", source: "pag. 1", original: { category: "Esami", value: "Hb 10.0", source: "pag. 1" }, manual: true };
    const { result } = setup({ docs: [doc("Emocromo.pdf", { isValidated: true, data: [item as never] })] });
    await act(() => result.current.sendMessage("Hb?"));
    const texts = sentTexts(ai.mock.calls[0][0]).join("\n");
    expect(texts).toContain("Hb 12.0");
    expect(texts).not.toContain("Hb 10.0");
    expect(texts).not.toContain('"original"');
    expect(texts).not.toContain('"manual"');
    expect(texts).toContain('"id": "i1"'); // gli altri campi restano com'erano
  });

  it("la ricerca web finisce nella richiesta; la richiesta non porta mai una chiave personale (#14)", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    localStorage.setItem("didi_gemini_api_key", "chiave-utente"); // un residuo di vecchie versioni non deve mai partire
    const { result } = setup();
    act(() => result.current.setWebSearch(true));
    await act(() => result.current.sendMessage("?"));
    const body = ai.mock.calls[0][0] as any;
    expect(body.config.tools).toEqual([{ googleSearch: {} }]);
    expect(body.apiKey).toBeUndefined();
  });

  it("ricerca web spenta di default, e di nuovo spenta dopo averla disattivata: nessuno strumento nella richiesta", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result } = setup();
    expect(result.current.webSearch).toBe(false);
    await act(() => result.current.sendMessage("uno"));
    expect((ai.mock.calls[0][0] as any).config.tools).toBeUndefined();
    act(() => result.current.setWebSearch(true));
    await act(() => result.current.sendMessage("due"));
    expect((ai.mock.calls[1][0] as any).config.tools).toEqual([{ googleSearch: {} }]);
    act(() => result.current.setWebSearch(false));
    await act(() => result.current.sendMessage("tre"));
    expect((ai.mock.calls[2][0] as any).config.tools).toBeUndefined();
  });

  it("ricerca web attiva ma il modello non cerca (nessun groundingMetadata): risposta normale, nessuna fonte", async () => {
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": () => geminiResponse("risposta senza ricerca") });
    const { result } = setup();
    act(() => result.current.setWebSearch(true));
    await act(() => result.current.sendMessage("?"));
    const reply = result.current.messages[1];
    expect(reply.text).toContain("risposta senza ricerca");
    expect(reply.sources).toEqual([]);
  });

  it("concatena le parti della risposta escludendo il thinking; espone le fonti web", async () => {
    mockFetch({
      "rag-search": () => ragChunks(),
      "ai-proxy": () =>
        geminiResponse([{ text: "ragionamento interno", thought: true }, { text: "Prima parte, " }, { text: "seconda." }], {
          groundingChunks: [{ web: { title: "PubMed", uri: "https://pubmed.gov/1" } }],
        }),
    });
    const { result } = setup();
    await act(() => result.current.sendMessage("?"));
    const reply = result.current.messages[1];
    expect(reply.text).toBe("Prima parte, seconda.");
    expect(reply.sources).toEqual([{ title: "PubMed", uri: "https://pubmed.gov/1" }]);
  });

  it("risposta vuota → errore ritentabile, non una bolla vuota", async () => {
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": () => geminiResponse([{ text: "  " }], { finishReason: "MAX_TOKENS" }) });
    const { result } = setup();
    await act(() => result.current.sendMessage("?"));
    expect(result.current.messages[1]).toMatchObject({ role: "model", retryable: true });
    expect(result.current.messages[1].text).toContain("Riprova");
  });

  it("errore del gateway: ritentabile solo se il server lo dice", async () => {
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": () => jsonResponse({ error: "503", retryable: true }, 503) });
    const { result } = setup();
    await act(() => result.current.sendMessage("?"));
    expect(result.current.messages[1].retryable).toBe(true);

    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": () => new Response("bad request", { status: 400 }) });
    await act(() => result.current.sendMessage("?"));
    expect(result.current.messages[3]).toMatchObject({ retryable: false });
    expect(result.current.messages[3].text).toContain("si è verificato un errore");
  });

  it("errore di rete → messaggio di connessione e stato non bloccato", async () => {
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": () => Promise.reject(new TypeError("Failed to fetch")) });
    const { result } = setup();
    await act(() => result.current.sendMessage("?"));
    expect(result.current.messages[1].text).toContain("Errore di connessione");
    expect(result.current.isProcessing).toBe(false);
    expect(result.current.thinking).toBe(false);
  });

  it("ignora messaggi vuoti", async () => {
    const fetchSpy = mockFetch({});
    const { result } = setup();
    await act(() => result.current.sendMessage("   "));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.current.messages).toEqual([]);
  });

  it("senza sessione il token è vuoto ma la richiesta parte", async () => {
    fake.session = null;
    const fetchSpy = mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": () => geminiResponse("ok") });
    const { result } = setup();
    await act(() => result.current.sendMessage("?"));
    expect((fetchSpy.mock.calls[0][1]!.headers as Record<string, string>).Authorization).toBe("Bearer ");
  });
});

describe("useChat — idoneità dei documenti (D2/T6.1)", () => {
  it("un documento NON validato resta fuori dal contesto, dalla lista del prompt e dai passaggi del RAG", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    const rag = vi.fn(() =>
      ragChunks(
        { documentName: "Nuovo.pdf", documentId: "Nuovo.pdf", content: "dato non ancora validato" },
        { documentName: "Vecchio.pdf", documentId: "Vecchio.pdf", content: "dato validato" },
        { documentName: "AltraSessione.pdf", documentId: "id-altra-sessione", content: "documento di un'altra sessione" },
      ),
    );
    mockFetch({ "rag-search": rag, "ai-proxy": ai });
    const { result } = setup({ docs: [doc("Vecchio.pdf"), doc("Nuovo.pdf", { isValidated: false })] });
    await act(() => result.current.sendMessage("?"));
    const all = JSON.stringify(ai.mock.calls[0][0]);
    expect(all).not.toContain("dato non ancora validato");
    expect(all).not.toContain("sintesi Nuovo.pdf");
    expect(all).toContain("dato validato");
    expect(all).toContain("documento di un'altra sessione"); // i documenti di altre sessioni del paziente restano utilizzabili
  });

  it("validato a conversazione in corso → entra e viene marcato «aggiunto ora»", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result, rerender } = setup({ docs: [doc("A.pdf"), doc("B.pdf", { isValidated: false })] });
    await act(() => result.current.sendMessage("primo"));
    expect(JSON.stringify(ai.mock.calls[0][0])).not.toContain("B.pdf");
    rerender({ docs: [doc("A.pdf"), doc("B.pdf")] });
    await act(() => result.current.sendMessage("secondo"));
    const json = sentTexts(ai.mock.calls[1][0]).find((t) => t.startsWith("[SINTESI"))!;
    const payload = JSON.parse(json.slice(json.indexOf("\n[") + 1));
    expect(payload.map((d: any) => [d.fileName, d.aggiuntoInConversazione])).toEqual([["A.pdf", undefined], ["B.pdf", true]]);
  });

  it("documento escluso dal fisioterapista: il contenuto non entra, la sua nota sì (come annotazione non verificata)", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result } = setup({
      docs: [doc("A.pdf"), doc("Rotto.pdf", { isValidated: false, hasError: true, excluded: true, summary: "[Analisi non riuscita]", professionalNote: "Hb 9,8 sull'originale" })],
    });
    await act(() => result.current.sendMessage("?"));
    const texts = sentTexts(ai.mock.calls[0][0]);
    const note = texts.find((t) => t.startsWith("[DOCUMENTI NON LETTI, ESCLUSI DAL FISIOTERAPISTA]"))!;
    expect(note).toContain("Rotto.pdf: Hb 9,8 sull'originale");
    expect(note).toContain("non verificate");
    expect(texts.find((t) => t.startsWith("[SINTESI"))).not.toContain("Rotto.pdf");
  });

  it("un documento escluso non diventa una citazione cliccabile, anche se il suo file è in sessione", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("Vedi Rotto.pdf e A.pdf"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const f = (name: string): FileData => ({ id: name, name, mimeType: "application/pdf", data: "", previewUrl: "" });
    const { result } = setup({ docs: [doc("A.pdf"), doc("Rotto.pdf", { isValidated: false, excluded: true })], files: [f("A.pdf"), f("Rotto.pdf")] });
    await act(() => result.current.sendMessage("?"));
    const reply = result.current.messages[1].text;
    expect(reply).toContain("citation:A.pdf");
    expect(reply).not.toContain("citation:Rotto.pdf");
  });

  it("escluso senza nota: nessun blocco", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result } = setup({ docs: [doc("A.pdf"), doc("Rotto.pdf", { isValidated: false, excluded: true })] });
    await act(() => result.current.sendMessage("?"));
    expect(sentTexts(ai.mock.calls[0][0]).some((t) => t.startsWith("[DOCUMENTI NON LETTI"))).toBe(false);
  });
});

describe("useChat — note di sistema, rigenera, reset", () => {
  it("addDocumentsNote aggiunge una nota di sistema (singolare/plurale), ignora liste vuote", () => {
    const { result } = setup();
    act(() => result.current.addDocumentsNote([]));
    expect(result.current.messages).toEqual([]);
    act(() => result.current.addDocumentsNote(["A.pdf"]));
    act(() => result.current.addDocumentsNote(["B.pdf", "C.pdf"]));
    const [one, two] = result.current.messages;
    expect(one).toMatchObject({ role: "user", kind: "system-note", noteFiles: ["A.pdf"] });
    expect(one.text).toContain("un nuovo documento");
    expect(two.text).toContain("2 nuovi documenti");
  });

  it("regenerateLast sostituisce l'ultima risposta a video", async () => {
    let n = 0;
    const ai = vi.fn((_body?: any) => geminiResponse(`risposta ${++n}`));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result } = setup();
    await act(() => result.current.sendMessage("domanda"));
    await act(() => result.current.regenerateLast());

    expect(result.current.messages.map((m) => [m.role, m.text])).toEqual([
      ["user", "domanda"],
      ["model", "risposta 2"],
    ]);
    expect(ai).toHaveBeenCalledTimes(2);
  });

  // T6.2: la cronologia si costruisce esplicitamente (prima il modello vedeva [domanda, risposta 1, domanda]).
  it("rigenerando, il modello NON riceve la vecchia risposta né la domanda due volte", async () => {
    let n = 0;
    const ai = vi.fn((_body?: any) => geminiResponse(`risposta ${++n}`));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result } = setup();
    await act(() => result.current.sendMessage("domanda"));
    await act(() => result.current.regenerateLast());
    const history = (ai.mock.calls[1][0] as any).contents.filter((c: any) => c.role === "model" || c.parts[0].text === "domanda");
    expect(history.map((c: any) => c.parts[0].text)).toEqual(["domanda"]);
  });

  // T6.2: con una nota di sistema dopo la risposta (documento caricato) la vecchia risposta si scarta comunque.
  it("rigenerare con una nota di sistema dopo la risposta scarta la vecchia risposta", async () => {
    let n = 0;
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": () => geminiResponse(`risposta ${++n}`) });
    const { result } = setup();
    await act(() => result.current.sendMessage("domanda"));
    act(() => result.current.addDocumentsNote(["X.pdf"]));
    await act(() => result.current.regenerateLast());
    expect(result.current.messages.map((m) => m.text)).not.toContain("risposta 1");
  });

  it("T6.2: con più turni, rigenerare toglie solo l'ultimo scambio e al modello arrivano i turni precedenti + la domanda una volta", async () => {
    let n = 0;
    const ai = vi.fn((_body?: any) => geminiResponse(`risposta ${++n}`));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result } = setup();
    await act(() => result.current.sendMessage("prima"));
    await act(() => result.current.sendMessage("seconda"));
    await act(() => result.current.regenerateLast());
    const chat = (ai.mock.calls[2][0] as any).contents.filter((c: any) => !/^\[/.test(c.parts[0].text)).map((c: any) => `${c.role}:${c.parts[0].text}`);
    expect(chat).toEqual(["user:prima", "model:risposta 1", "user:seconda"]);
    expect(result.current.messages.map((m) => m.text)).toEqual(["prima", "risposta 1", "seconda", "risposta 3"]);
  });

  it("T6.2: con la nota di sistema in coda la nota resta nel discorso, prima della domanda rigenerata", async () => {
    let n = 0;
    const ai = vi.fn((_body?: any) => geminiResponse(`risposta ${++n}`));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result } = setup();
    await act(() => result.current.sendMessage("domanda"));
    act(() => result.current.addDocumentsNote(["X.pdf"]));
    await act(() => result.current.regenerateLast());
    const m = result.current.messages;
    expect(m.map((x) => x.role)).toEqual(["user", "user", "model"]);
    expect(m[0].kind).toBe("system-note");
    expect(m.slice(1).map((x) => x.text)).toEqual(["domanda", "risposta 2"]);
    expect(JSON.stringify(ai.mock.calls[1][0])).not.toContain("risposta 1");
  });

  it("T6.2: se l'ultima richiesta era fallita (nessuna risposta) rigenerare riprova la stessa domanda senza duplicarla", async () => {
    const replies = [new Response("giù", { status: 500 }), geminiResponse("finalmente")];
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": () => replies.shift()! });
    const { result } = setup();
    await act(() => result.current.sendMessage("domanda"));
    await act(() => result.current.regenerateLast());
    expect(result.current.messages.filter((m) => m.text === "domanda")).toHaveLength(1);
    expect(result.current.messages.at(-1)!.text).toContain("finalmente");
  });

  it("clearMessages azzera la chat e il set dei documenti già visti", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result } = setup({ docs: [doc("A.pdf")] });
    await act(() => result.current.sendMessage("uno"));
    act(() => result.current.clearMessages());
    expect(result.current.messages).toEqual([]);
    await act(() => result.current.sendMessage("nuova conversazione"));
    expect(sentTexts(ai.mock.calls[1][0]).join()).not.toContain("aggiuntoInConversazione");
  });
});


// ─── Isolamento fra pazienti e ripristino (Fase 1, T1.1: SOLO caratterizzazione) ──────────────────
// I bug sono marcati `it.fails`: diventano rossi quando vengono corretti e vanno allora convertiti in test
// normali. Ogni `it.fails` ha un test "di controllo" con lo stesso scenario senza il passo difettoso.
describe("useChat — isolamento (T1.1)", () => {
  /** ai-proxy resta in sospeso finché non si chiama `release()`. */
  function slowAi() {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const ai = vi.fn(async (_body?: any) => {
      await gate;
      return geminiResponse("risposta per il paziente 1");
    });
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    return { ai, release };
  }

  it("controllo: risposta in volo senza cambio di paziente → domanda e risposta in chat", async () => {
    const { ai, release } = slowAi();
    const { result } = setup({ patientId: "paz-1" });
    let pending!: Promise<void>;
    await act(async () => {
      pending = result.current.sendMessage("domanda");
    });
    await waitFor(() => expect(ai).toHaveBeenCalled());
    await act(async () => {
      release();
      await pending;
    });
    expect(result.current.messages.map((m) => m.role)).toEqual(["user", "model"]);
    expect(result.current.messages[1].text).toContain("risposta per il paziente 1");
  });

  // F08 (corretto da T1.3): la risposta completata veniva accodata a `messages` correnti senza sapere per quale
  // paziente era stata chiesta: compariva nella chat del paziente aperto dopo e veniva salvata nella SUA sessione.
  // Ora la richiesta cattura il contesto all'avvio e, se è cambiato (paziente o conversazione sostituita), scarta la risposta.
  it("la risposta in volo di un paziente non entra nella chat del paziente aperto dopo", async () => {
    const { ai, release } = slowAi();
    const { result, rerender } = setup({ patientId: "paz-1" });
    let pending!: Promise<void>;
    await act(async () => {
      pending = result.current.sendMessage("domanda");
    });
    await waitFor(() => expect(ai).toHaveBeenCalled());

    // Cambio paziente, come fa selectPatient/backToPatientsHome in App.tsx.
    rerender({ patientId: "paz-2" });
    act(() => result.current.clearMessages());

    await act(async () => {
      release();
      await pending;
    });
    expect(result.current.messages).toEqual([]);
  });

  it("cambio paziente con richiesta in volo: la nuova chat non resta bloccata e può inviare subito", async () => {
    const { ai, release } = slowAi();
    const { result, rerender } = setup({ patientId: "paz-1" });
    let pending!: Promise<void>;
    await act(async () => {
      pending = result.current.sendMessage("domanda");
    });
    await waitFor(() => expect(ai).toHaveBeenCalled());
    expect(result.current.isProcessing).toBe(true);

    rerender({ patientId: "paz-2" });
    act(() => result.current.clearMessages());
    expect(result.current.isProcessing).toBe(false);
    expect(result.current.thinking).toBe(false);

    // La vecchia richiesta termina dopo: non deve toccare né i messaggi né lo stato di attesa della nuova chat.
    await act(async () => {
      release();
      await pending;
    });
    expect(result.current.messages).toEqual([]);
    expect(result.current.isProcessing).toBe(false);
  });

  it("la vecchia richiesta che termina mentre la nuova è in attesa non spegne l'attesa della nuova", async () => {
    const gates: Array<() => void> = [];
    const ai = vi.fn(async (_body?: any) => {
      const i = gates.length;
      await new Promise<void>((resolve) => gates.push(resolve));
      return geminiResponse(`risposta ${i + 1}`);
    });
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result, rerender } = setup({ patientId: "paz-1" });

    let first!: Promise<void>;
    await act(async () => {
      first = result.current.sendMessage("vecchia");
    });
    await waitFor(() => expect(ai).toHaveBeenCalledTimes(1));
    rerender({ patientId: "paz-2" });
    act(() => result.current.clearMessages());

    let second!: Promise<void>;
    await act(async () => {
      second = result.current.sendMessage("nuova");
    });
    await waitFor(() => expect(ai).toHaveBeenCalledTimes(2));
    expect(result.current.isProcessing).toBe(true);

    await act(async () => {
      gates[0](); // finisce la VECCHIA richiesta: scartata, e non deve toccare l'attesa della nuova
      await first;
    });
    expect(result.current.isProcessing).toBe(true);
    expect(result.current.messages.map((m) => m.text)).toEqual(["nuova"]);

    await act(async () => {
      gates[1]();
      await second;
    });
    expect(result.current.messages.map((m) => m.role)).toEqual(["user", "model"]);
    expect(result.current.messages[1].text).toContain("risposta 2");
    expect(result.current.isProcessing).toBe(false);
  });

  describe("risposte orfane: consegnate alla sessione di origine", () => {
    /** Come `setup` ma con sessione aperta (id + epoca modificabili) e gestore delle risposte orfane. */
    function setupWithSession(initialSession: string | null, onOrphanReply: (origin: { id: string; epoch: number; }, reply: any) => void) {
      const session = { id: initialSession as string | null, epoch: 1 };
      const hook = renderHook(
        (p: { patientId: string }) =>
          useChat("gemini-test", [], [], [], p.patientId, { getSession: () => ({ ...session }), onOrphanReply }),
        { initialProps: { patientId: "paz-1" } },
      );
      /** Simula il cambio di sessione dell'app: nuovo id e nuova epoca. */
      const switchTo = (id: string | null, patientId: string) => {
        session.id = id;
        session.epoch++;
        hook.rerender({ patientId });
      };
      return { ...hook, switchTo };
    }

    it("la risposta di una richiesta superata va a onOrphanReply con la sessione di ORIGINE e non entra nella chat", async () => {
      const { ai, release } = slowAi();
      const orphan = vi.fn();
      const { result, switchTo } = setupWithSession("sess-1", orphan);
      let pending!: Promise<void>;
      await act(async () => {
        pending = result.current.sendMessage("domanda");
      });
      await waitFor(() => expect(ai).toHaveBeenCalled());

      switchTo("sess-2", "paz-2"); // l'utente apre un altro paziente
      act(() => result.current.clearMessages());
      await act(async () => {
        release();
        await pending;
      });

      expect(result.current.messages).toEqual([]);
      expect(orphan).toHaveBeenCalledTimes(1);
      expect(orphan.mock.calls[0][0]).toEqual({ id: "sess-1", epoch: 1 }); // sessione ed epoca di ORIGINE
      expect(orphan.mock.calls[0][1]).toMatchObject({ role: "model", text: "risposta per il paziente 1" });
    });

    it("senza cambio di contesto la risposta entra nella chat e onOrphanReply non viene chiamato", async () => {
      const { ai, release } = slowAi();
      const orphan = vi.fn();
      const { result } = setupWithSession("sess-1", orphan);
      let pending!: Promise<void>;
      await act(async () => {
        pending = result.current.sendMessage("domanda");
      });
      await waitFor(() => expect(ai).toHaveBeenCalled());
      await act(async () => {
        release();
        await pending;
      });
      expect(result.current.messages.map((m) => m.role)).toEqual(["user", "model"]);
      expect(orphan).not.toHaveBeenCalled();
    });

    it("una richiesta superata finita in ERRORE non viene salvata nella sessione di origine", async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      mockFetch({
        "rag-search": () => ragChunks(),
        "ai-proxy": async () => {
          await gate;
          return jsonResponse({ error: "giù" }, 500);
        },
      });
      const orphan = vi.fn();
      const { result, switchTo } = setupWithSession("sess-1", orphan);
      let pending!: Promise<void>;
      await act(async () => {
        pending = result.current.sendMessage("domanda");
      });
      switchTo("sess-2", "paz-2");
      act(() => result.current.clearMessages());
      await act(async () => {
        release();
        await pending;
      });
      expect(orphan).not.toHaveBeenCalled();
      expect(result.current.messages).toEqual([]);
    });

    it("appendMessages aggiunge senza cambiare il contesto: una richiesta in volo non viene scartata", async () => {
      const { ai, release } = slowAi();
      const orphan = vi.fn();
      const { result } = setupWithSession("sess-1", orphan);
      let pending!: Promise<void>;
      await act(async () => {
        pending = result.current.sendMessage("domanda");
      });
      await waitFor(() => expect(ai).toHaveBeenCalled());
      act(() => result.current.appendMessages([{ role: "model", text: "extra" }]));
      await act(async () => {
        release();
        await pending;
      });
      expect(result.current.messages.map((m) => m.text)).toEqual(["domanda", "extra", "risposta per il paziente 1"]);
      expect(orphan).not.toHaveBeenCalled();
    });
  });

  it("sostituire la conversazione dall'esterno (ripristino di una sessione) scarta la risposta in volo", async () => {
    const { ai, release } = slowAi();
    const { result } = setup({ patientId: "paz-1" });
    let pending!: Promise<void>;
    await act(async () => {
      pending = result.current.sendMessage("domanda");
    });
    await waitFor(() => expect(ai).toHaveBeenCalled());

    const restored = [{ role: "user" as const, text: "vecchia domanda" }, { role: "model" as const, text: "vecchia risposta" }];
    act(() => result.current.setMessages(restored));
    await act(async () => {
      release();
      await pending;
    });
    expect(result.current.messages).toEqual(restored);
  });

  it("controllo: un documento aggiunto a conversazione in corso è segnalato come nuovo", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result, rerender } = setup({ docs: [doc("A.pdf")] });
    await act(() => result.current.sendMessage("uno"));
    rerender({ docs: [doc("A.pdf"), doc("B.pdf")] });
    await act(() => result.current.sendMessage("due"));
    expect(sentTexts(ai.mock.calls[0][0]).join()).not.toContain("aggiuntoInConversazione");
    expect(sentTexts(ai.mock.calls[1][0]).join()).toContain("aggiuntoInConversazione");
  });

  // C-1 (corretto da T1.6): dopo il ripristino i documenti già presenti non sono «aggiunti ora». Chi ripristina/importa
  // dichiara i documenti della conversazione con `seedSeenDocs`; quelli che arrivano dopo sono aggiunte in corso.
  const restore = (result: { current: any }, ids: string[]) =>
    act(() => {
      result.current.setMessages([
        { role: "user", text: "domanda di ieri" },
        { role: "model", text: "risposta di ieri" },
      ]);
      result.current.seedSeenDocs(ids);
    });
  const aiMock = () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    return ai;
  };

  it("C-1: ripristinando una conversazione i documenti già presenti non sono segnalati come aggiunti ora", async () => {
    const ai = aiMock();
    const { result } = setup({ docs: [doc("A.pdf")] });
    restore(result, ["A.pdf"]);
    await act(() => result.current.sendMessage("riprendo"));
    expect(sentTexts(ai.mock.calls[0][0]).join()).not.toContain("aggiuntoInConversazione");
  });

  it("C-1: un documento caricato DOPO il ripristino è segnalato come aggiunto in corso, anche prima del primo invio", async () => {
    const ai = aiMock();
    const { result, rerender } = setup({ docs: [doc("A.pdf")] });
    restore(result, ["A.pdf"]);
    rerender({ docs: [doc("A.pdf"), doc("B.pdf")] }); // aggiunto dalla chat prima del primo messaggio
    await act(() => result.current.sendMessage("ora c'è B"));
    const sent = sentTexts(ai.mock.calls[0][0]).join();
    expect(sent).toContain("aggiuntoInConversazione");
    expect(sent.match(/aggiuntoInConversazione/g)).toHaveLength(2); // nel JSON di B (e nell'avviso testuale), non di A
  });

  it("C-1: import dopo un invio precedente → i documenti dell'import sono iniziali, uno successivo è nuovo", async () => {
    const ai = aiMock();
    const { result, rerender } = setup({ docs: [doc("A.pdf")] });
    await act(() => result.current.sendMessage("uno")); // A diventa «visto» nel contesto precedente
    rerender({ docs: [doc("B.pdf")] }); // l'import sostituisce conversazione e documenti
    restore(result, ["B.pdf"]);
    await act(() => result.current.sendMessage("dopo l'import"));
    expect(sentTexts(ai.mock.calls[1][0]).join()).not.toContain("aggiuntoInConversazione");
    rerender({ docs: [doc("B.pdf"), doc("C.pdf")] });
    await act(() => result.current.sendMessage("ora C"));
    expect(sentTexts(ai.mock.calls[2][0]).join()).toContain("aggiuntoInConversazione");
  });

  it("C-1: il primo documento caricato dopo un turno senza documenti è segnalato", async () => {
    const ai = aiMock();
    const { result, rerender } = setup({ docs: [] });
    await act(() => result.current.sendMessage("uno"));
    rerender({ docs: [doc("A.pdf")] });
    await act(() => result.current.sendMessage("due"));
    expect(sentTexts(ai.mock.calls[1][0]).join()).toContain("aggiuntoInConversazione");
  });
});

describe("useChat — nome del paziente mai inviato all'AI", () => {
  const setupNamed = (name: string | null, docs: DocumentAnalysis[] = []) =>
    renderHook(() => useChat("gemini-test", [], docs, [], "paz-1", undefined, { name, code: "PZ-001" }));
  const everything = (...calls: Array<{ mock: { calls: any[][] } }>) => JSON.stringify(calls.map((c) => c.mock.calls.map((x) => x[0])));

  it("domanda, cronologia, documenti, passaggi RAG e query di ricerca partono senza il nome (segnaposto con l'ID paziente); nella risposta torna il nome vero", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("Per [PAZIENTE_PZ-001] vedi [Emocromo.pdf]. Globuli rossi nella norma."));
    const rag = vi.fn((_body?: any) => ragChunks({ documentName: "Emocromo.pdf", content: "Paziente Rossi Mario: Hb 9.8; globuli rossi 4,1", pageStart: 1 }));
    mockFetch({ "rag-search": rag, "ai-proxy": ai });
    const { result } = setupNamed("Mario Rossi", [doc("Emocromo.pdf", { extractedText: "Mario Rossi, Hb 9.8", summary: "Mario Rossi ha anemia" })]);

    await act(() => result.current.sendMessage("Cosa ne pensi di Mario Rossi?"));
    await act(() => result.current.sendMessage("E la terapia per Rossi Mario?")); // il turno successivo porta la cronologia (la risposta ha il nome vero)

    const sent = everything(ai, rag);
    expect(sent).not.toMatch(/Mario/);
    expect(sent).not.toMatch(/Rossi/);
    expect(sent).toContain("globuli rossi 4,1"); // la parola comune resta
    expect(rag.mock.calls[0][0].query).toBe("Cosa ne pensi di [PAZIENTE_PZ-001]?");

    const [u1, m1] = result.current.messages;
    expect(u1.text).toBe("Cosa ne pensi di Mario Rossi?"); // il fisioterapista vede quello che ha scritto
    expect(m1.text).toContain("Per Mario Rossi vedi");
    expect(m1.text).not.toContain("PAZIENTE");
  });

  it("il prompt di sistema dice al modello che il segnaposto è il nome del paziente; con un nome di comodo non c'è nessuna nota", async () => {
    const systemOf = (ai: { mock: { calls: any[][] } }) => ai.mock.calls[0][0].config.systemInstruction.parts[0].text as string;
    const ai1 = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai1 });
    const a = setupNamed("Mario Rossi");
    await act(() => a.result.current.sendMessage("Come si chiama il paziente?"));
    expect(systemOf(ai1)).toContain("[RISERVATEZZA]");
    expect(systemOf(ai1)).toContain("[PAZIENTE_PZ-001]");
    expect(systemOf(ai1)).not.toMatch(/Mario|Rossi/);

    const ai2 = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai2 });
    const b = setupNamed("Paziente 1");
    await act(() => b.result.current.sendMessage("Come si chiama il paziente?"));
    expect(systemOf(ai2)).not.toContain("[RISERVATEZZA]");
  });

  it("ricerca web: il prompt di sistema dice al modello se ha o non ha il web, a seconda del toggle", async () => {
    const systemOf = (ai: { mock: { calls: any[][] } }) => ai.mock.calls[0][0].config.systemInstruction.parts[0].text as string;
    const run = async (webSearch: boolean) => {
      const ai = vi.fn((_body?: any) => geminiResponse("ok"));
      mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
      const { result } = renderHook(() => useChat("gemini-test", [], [], [], "paz-1", undefined, { name: null, code: null }));
      act(() => result.current.setWebSearch(webSearch));
      await act(() => result.current.sendMessage("Linee guida KDIGO sul potassio?"));
      return systemOf(ai);
    };
    expect(await run(true)).toContain("[RICERCA WEB ATTIVA]");
    const off = await run(false);
    expect(off).not.toContain("[RICERCA WEB ATTIVA]");
    expect(off).toContain("[RICERCA WEB NON ATTIVA]"); // senza web il modello non deve far passare la memoria per aggiornamenti verificati
  });

  it("nomi di file col nome del paziente (anche con spazi): il modello cita la forma mascherata e la citazione punta al file VERO", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("Hb bassa [[PAZIENTE_PZ-001] referto.pdf, pag. 3]"));
    // l'indice può contenere il nome mascherato (indicizzato con la maschera) oppure quello vero (indicizzato prima)
    const rag = vi.fn((_body?: any) => ragChunks({ documentName: "[PAZIENTE_PZ-001] referto.pdf", content: "Hb 9.8", pageStart: 3 }));
    mockFetch({ "rag-search": rag, "ai-proxy": ai });
    const { result } = setupNamed("Mario Rossi", [doc("Rossi Mario referto.pdf")]);

    await act(() => result.current.sendMessage("Hb?"));

    const sent = everything(ai);
    expect(sent).not.toMatch(/Mario|Rossi/);
    expect(sent).toContain("[PAZIENTE_PZ-001] referto.pdf");
    expect(result.current.messages[1].text).toContain("(citation:Rossi%20Mario%20referto.pdf#3)");
    expect(result.current.messages[1].ragInfo).toEqual({ status: "hit", count: 1, sources: ["Rossi Mario referto.pdf"] });
  });

  it("il turno successivo non porta il nome nei link delle citazioni della cronologia", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("Hb bassa [[PAZIENTE_PZ-001] referto.pdf, pag. 3]"));
    const rag = vi.fn((_body?: any) => ragChunks({ documentName: "Rossi Mario referto.pdf", content: "Hb 9.8", pageStart: 3 }));
    mockFetch({ "rag-search": rag, "ai-proxy": ai });
    const { result } = setupNamed("Mario Rossi", [doc("Rossi Mario referto.pdf")]);
    await act(() => result.current.sendMessage("Hb?"));
    expect(result.current.messages[1].text).toContain("(citation:Rossi%20Mario%20referto.pdf#3)"); // il fisioterapista vede il file vero
    await act(() => result.current.sendMessage("E poi?"));
    expect(decodeURIComponent(everything(ai))).not.toMatch(/Mario|Rossi/);
  });

  it("nomi RAG ripristinati per id del documento: due file che dopo la maschera sono uguali non si scambiano, qualunque sia l'ordine", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok [[PAZIENTE_PZ-001]_a.pdf, pag. 1]"));
    // l'indice ha il nome mascherato SENZA alias (identico per i due file)
    const rag = vi.fn((_body?: any) => ragChunks({ documentId: "Mario Rossi_a.pdf", documentName: "[PAZIENTE_PZ-001]_a.pdf", content: "x", pageStart: 1 }));
    mockFetch({ "rag-search": rag, "ai-proxy": ai });
    const { result } = setupNamed("Mario Rossi", [doc("Rossi_Mario_a.pdf"), doc("Mario Rossi_a.pdf")]);
    await act(() => result.current.sendMessage("x?"));
    expect(result.current.messages[1].ragInfo).toEqual({ status: "hit", count: 1, sources: ["Mario Rossi_a.pdf"] });
  });

  it("il body effettivo non porta il cognome nemmeno nelle sintesi serializzate in JSON (a capo, virgolette)", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result } = setupNamed("Mario Rossi", [
      doc("Emocromo.pdf", {
        summary: 'Paziente "Rossi", 54 anni.\nCognome:\nRossi\nGlobuli rossi nella norma',
        data: [{ id: "1", category: "Cognome", value: "Rossi", source: "p1" }, { id: "2", category: "Globuli", value: "rossi 4,1", source: "p1" }] as any,
      }),
    ]);
    await act(() => result.current.sendMessage("Che ne pensi?"));
    const sent = everything(ai);
    expect(sent).not.toMatch(/Mario/);
    expect(sent.match(/Rossi/g)).toBeNull();
    expect(sent).toContain("Globuli rossi nella norma");
    expect(sent).toContain("rossi 4,1"); // il valore clinico resta
  });

  it("citazione a un documento di UN'ALTRA sessione (non è nei file correnti): il nome vero si legge dall'archivio per id, una volta sola", async () => {
    fake.respond = (c) => (c.table === "patient_documents" ? { data: [{ id: "old-doc", file_name: "Rossi_Mario_emocromo.pdf" }] } : undefined);
    const ai = vi.fn((_body?: any) => geminiResponse("ok [[PAZIENTE_PZ-001]_emocromo.pdf, pag. 1]"));
    const rag = vi.fn((_body?: any) => ragChunks({ documentId: "old-doc", documentName: "[PAZIENTE_PZ-001]_emocromo.pdf", content: "Hb 9.8", pageStart: 1 }));
    mockFetch({ "rag-search": rag, "ai-proxy": ai });
    const { result } = setupNamed("Mario Rossi", []);
    await act(() => result.current.sendMessage("Hb?"));
    expect(result.current.messages[1].ragInfo).toEqual({ status: "hit", count: 1, sources: ["Rossi_Mario_emocromo.pdf"] });
    expect(result.current.messages[1].text).toContain("(citation:Rossi_Mario_emocromo.pdf#1)");
    const reads = () => fake.queries.filter((q) => q.table === "patient_documents").length;
    expect(reads()).toBe(1);
    await act(() => result.current.sendMessage("E ancora?"));
    expect(reads()).toBe(1); // lo stesso documento non si rilegge
    fake.respond = () => undefined;
  });

  it("lettura dell'archivio fallita: il documento non entra con un nome inventato; al messaggio dopo si riprova", async () => {
    let fail = true;
    fake.respond = (c) => (c.table === "patient_documents" ? (fail ? { data: null, error: { message: "giù" } } : { data: [{ id: "old-doc", file_name: "Rossi_Mario_emocromo.pdf" }] }) : undefined);
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    const rag = vi.fn((_body?: any) => ragChunks({ documentId: "old-doc", documentName: "[PAZIENTE_PZ-001]_emocromo.pdf", content: "Hb 9.8", pageStart: 1 }));
    mockFetch({ "rag-search": rag, "ai-proxy": ai });
    const { result } = setupNamed("Mario Rossi", []);
    await act(() => result.current.sendMessage("Hb?"));
    expect(result.current.messages[1].ragInfo?.status).not.toBe("hit"); // niente passaggi di quel documento
    expect(JSON.stringify(result.current.messages)).not.toContain("Mario Rossi_emocromo");
    fail = false;
    await act(() => result.current.sendMessage("Hb ancora?"));
    expect(result.current.messages[3].ragInfo).toEqual({ status: "hit", count: 1, sources: ["Rossi_Mario_emocromo.pdf"] });
    expect(fake.queries.filter((q) => q.table === "patient_documents").length).toBe(2);
    fake.respond = () => undefined;
  });

  it("cambio di paziente DURANTE la lettura dei nomi dall'archivio: la richiesta resta del paziente di partenza (niente nome in chiaro, niente nome dell'altro)", async () => {
    let who = { name: "Mario Rossi", code: "PZ-001" };
    const ai = vi.fn((_body?: any) => geminiResponse("Risposta per [PAZIENTE_PZ-001]"));
    const rag = vi.fn((_body?: any) => ragChunks({ documentId: "old-doc", documentName: "[PAZIENTE_PZ-001]_emocromo.pdf", content: "Paziente Mario Rossi: Hb 9.8", pageStart: 1 }));
    mockFetch({ "rag-search": rag, "ai-proxy": ai });
    const { result, rerender } = renderHook(() => useChat("gemini-test", [], [], [], "paz-1", undefined, who));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let reading = false;
    fake.respond = (c) => {
      if (c.table !== "patient_documents") return undefined;
      reading = true;
      return gate.then(() => ({ data: [{ id: "old-doc", file_name: "Rossi_Mario_emocromo.pdf" }] })) as never; // lettura sospesa finché non la si libera
    };
    let sending!: Promise<unknown>;
    await act(async () => {
      sending = result.current.sendMessage("Mario Rossi ha anemia?");
      await waitFor(() => expect(reading).toBe(true));
    });
    who = { name: "Giulia Verdi", code: "PZ-002" }; // il fisioterapista apre un'altra paziente mentre il nome del file si sta leggendo
    rerender();
    await act(async () => {
      release();
      await sending;
    });
    fake.respond = () => undefined;
    expect(everything(ai)).not.toMatch(/Mario|Rossi/);
    expect(everything(ai)).not.toMatch(/Giulia|Verdi/);
    expect(result.current.messages[1].text).toBe("Risposta per Mario Rossi");
  });

  it("senza nome (o nome di comodo) la richiesta è identica a prima", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result } = setupNamed("Paziente 1");
    await act(() => result.current.sendMessage("Paziente 1 ha febbre"));
    expect(everything(ai)).toContain("Paziente 1 ha febbre");
  });

  it("ricerca web attiva: anche lì il nome non parte", async () => {
    const ai = vi.fn((_body?: any) => geminiResponse("ok"));
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": ai });
    const { result } = setupNamed("Mario Rossi");
    act(() => result.current.setWebSearch(true));
    await act(() => result.current.sendMessage("Linee guida per Mario Rossi, 54 anni"));
    expect(ai.mock.calls[0][0].config.tools).toEqual([{ googleSearch: {} }]);
    expect(everything(ai)).not.toMatch(/Mario|Rossi/);
  });
});
