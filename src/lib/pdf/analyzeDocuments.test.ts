import { describe, it, expect, vi, beforeEach } from "vitest";
import type { FileData } from "../../types";

// pdf.js e canvas non girano in jsdom: si simulano SOLO le funzioni che li usano.
// Le euristiche (looksLike*) restano quelle vere.
const pdf = vi.hoisted(() => ({
  expandPdfPages: vi.fn(async (..._args: unknown[]) => [] as unknown[]),
  renderPagesAsJpeg: vi.fn(async (_b64: string, nums: number[]) =>
    nums.map((pageNum) => ({ pageNum, inlineData: { mimeType: "image/jpeg", data: `JPEG${pageNum}` } })),
  ),
}));
const resize = vi.hoisted(() => ({ downscaleImage: vi.fn(async (img: { mimeType: string; data: string }) => img) }));
vi.mock("./imageResize", () => resize);
vi.mock("./pdfPreprocess", async (importOriginal) => ({ ...(await importOriginal<object>()), ...pdf }));

import { analyzeDocuments, rereadPages, mergePageBlocks, splitIntoGroups, splitGroupsForImages, parseExtractionResponse } from "./index";
import { fake } from "../../test/fakeSupabase";
import { MODEL_PDF_IMAGE, MODEL_PDF_TEXT } from "../../config/constants";
import { createNameMask } from "../privacy/patientName";
import { LONG_TEXT, imagePage, lazyPages, scanPages, textPage, utf8Base64 } from "../../test/pdfFixtures";

// ─── modello finto: instrada per tipo di richiesta ─────────────────────────
interface AiReply {
  classify?: object | string;
  extract?: object | string | Error;
  /** Risposte successive di estrazione (una per gruppo di pagine); finite quelle si usa `extract`. */
  extractSeq?: object[];
  consolidate?: string | Error;
  ocr?: (n: number) => string;
}
let reply: AiReply;
const extractCalls: any[] = [];
const consolidateCalls: string[] = [];

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  reply = {
    classify: { tipo: "medico", sottotipo: "referto", confidenza: 0.9 },
    extract: { data: [{ category: "Esami", value: "Hb 10", source: "p1" }], documentDate: "2026-03-05", esito: null, summary: "Anemia lieve" },
    ocr: (n) => `testo OCR pagina ${n}`,
  };
  extractCalls.length = 0;
  consolidateCalls.length = 0;
  let ocrN = 0;
  fake.client.functions.invoke.mockImplementation(async (_fn: string, { body }: any) => {
    const first: string = body.contents.parts[0].text;
    const asText = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
    if (first.startsWith("Analizza questo documento e rispondi")) return { data: { text: asText(reply.classify) }, error: null };
    if (first.startsWith("Trascrivi FEDELMENTE")) return { data: { text: reply.ocr!(++ocrN) }, error: null };
    if (first.startsWith("Sono sintesi cliniche")) {
      consolidateCalls.push(first);
      if (reply.consolidate instanceof Error) throw reply.consolidate;
      return { data: { text: reply.consolidate ?? "sintesi unica del documento" }, error: null };
    }
    extractCalls.push(body);
    if (reply.extract instanceof Error) throw reply.extract;
    return { data: { text: asText(reply.extractSeq?.shift() ?? reply.extract) }, error: null };
  });
});

const file = (name: string, mimeType: string, content = "", extra: Partial<FileData> = {}): FileData => ({
  id: name,
  name,
  mimeType,
  data: btoa(content),
  previewUrl: "",
  ...extra,
});
const promptText = () => extractCalls[0].contents.parts[0].text as string;
const attachedImages = () => extractCalls[0].contents.parts.filter((p: any) => p.inlineData).map((p: any) => p.inlineData.data);
const instructions = () => extractCalls[0].contents.parts.slice(1).filter((p: any) => p.text).map((p: any) => p.text as string);

const ABG = "ANTIBIOGRAMMA\nAMPICILLINA   S\nVANCOMICINA   R\nGENTAMICINA   I";
const FORM = "Allergie SI ☐ NO ☑\nFumatore SI ☑ NO ☐";
const textPages = (...texts: string[]) => texts.map((t, i) => ({ pageNum: i + 1, mode: "text", text: t }));

describe("analyzeDocuments — documenti testuali", () => {
  it("CSV: testo decodificato, classificato, estratto e normalizzato", async () => {
    const onFullText = vi.fn();
    const onDocumentAnalyzed = vi.fn();
    const [r] = await analyzeDocuments([file("Esami.csv", "text/csv", "Hb;10")], "", { onFullText, onDocumentAnalyzed });

    expect(r).toMatchObject({
      fileId: "Esami.csv",
      summary: "Anemia lieve",
      documentDate: "2026-03-05",
      isValidated: false,
      extractedText: "Hb;10",
      docType: { tipo: "medico", sottotipo: "referto", confidenza: 0.9 },
    });
    expect(r.esito).toBeUndefined();
    expect(r.data).toEqual([{ id: expect.any(String), category: "Esami", value: "Hb 10", source: "p1" }]);
    expect(onFullText).toHaveBeenCalledWith("Esami.csv", "Hb;10");
    expect(onDocumentAnalyzed).toHaveBeenCalledWith(r);
    expect(promptText()).toContain("Analizza il seguente documento medico");
    expect(extractCalls[0].config).toMatchObject({ temperature: 0.1, responseMimeType: "application/json" });
    expect(extractCalls[0].config.reasoning).toBeUndefined();
  });

  it("testo in cache: niente decodifica/OCR e niente onFullText", async () => {
    const onFullText = vi.fn();
    const [r] = await analyzeDocuments([file("a.pdf", "application/pdf")], "", {
      getCachedText: async () => "[Pagina 1]\ntesto già estratto",
      onFullText,
    });
    expect(pdf.expandPdfPages).not.toHaveBeenCalled();
    expect(onFullText).not.toHaveBeenCalled();
    expect(r.extractedText).toBe("[Pagina 1]\ntesto già estratto");
  });

  it("data e esito: data italiana normalizzata, esito 'null' scartato, data illeggibile → undefined", async () => {
    reply.extract = { data: [], documentDate: "05/03/2026", esito: "  paziente stabile ", summary: "s" };
    const [a] = await analyzeDocuments([file("a.txt", "text/plain", "x")]);
    expect(a).toMatchObject({ documentDate: "2026-03-05", esito: "paziente stabile" });

    reply.extract = { data: [], documentDate: "sconosciuta", esito: "null", summary: "s" };
    const [b] = await analyzeDocuments([file("b.txt", "text/plain", "x")]);
    expect(b.documentDate).toBeUndefined();
    expect(b.esito).toBeUndefined();
  });

  it("risposta non JSON: i primi 500 caratteri diventano la sintesi", async () => {
    reply.extract = "Il modello ha risposto in prosa. ".repeat(40);
    const [r] = await analyzeDocuments([file("a.txt", "text/plain", "x")]);
    expect(r.summary).toHaveLength(500);
    expect(r.data).toEqual([]);
  });

  it("classificazione fallita: tipo di default", async () => {
    reply.classify = "non json";
    const [r] = await analyzeDocuments([file("a.txt", "text/plain", "x")]);
    expect(r.docType).toEqual({ tipo: "medico", sottotipo: "altro", confidenza: 0.5 });
  });

  it("qualunque classificazione: il tipo è sempre «medico» e il prompt è quello clinico", async () => {
    reply.classify = { tipo: "altro-tipo", sottotipo: "referto", confidenza: 0.8 };
    const [r] = await analyzeDocuments([file("Referto.txt", "text/plain", "testo")]);
    expect(r.docType).toEqual({ tipo: "medico", sottotipo: "referto", confidenza: 0.8 });
    expect(promptText()).toContain("Analizza il seguente documento medico");
  });

  it("un sottotipo fuori elenco diventa «altro»", async () => {
    reply.classify = { tipo: "medico", sottotipo: "qualcosa-di-nuovo", confidenza: 0.8 };
    const [r] = await analyzeDocuments([file("Referto.txt", "text/plain", "testo")]);
    expect(r.docType?.sottotipo).toBe("altro");
  });

  it("errore di estrazione: documento marcato hasError, gli altri proseguono", async () => {
    let n = 0;
    const original = reply.extract;
    fake.client.functions.invoke.mockImplementationOnce(async () => ({ data: { text: JSON.stringify(reply.classify) }, error: null }));
    fake.client.functions.invoke.mockImplementationOnce(async () => {
      n++;
      return { data: { error: "modello non valido", status: 400 }, error: null };
    });
    const results = await analyzeDocuments([file("a.txt", "text/plain", "x"), file("b.txt", "text/plain", "y")]);
    expect(n).toBe(1);
    expect(results[0]).toMatchObject({ fileId: "a.txt", hasError: true, summary: expect.stringContaining("[Analisi non riuscita: modello non valido") });
    expect(results[1]).toMatchObject({ fileId: "b.txt", summary: (original as { summary: string }).summary });
  });
});

describe("analyzeDocuments — PDF: pagine lette come immagine", () => {
  it("antibiogramma rilevato: pagina resa in JPEG, istruzione critica e thinking attivato", async () => {
    pdf.expandPdfPages.mockResolvedValue(textPages("Referto di laboratorio, emocromo nella norma. ".repeat(3), ABG));
    await analyzeDocuments([file("Lab.pdf", "application/pdf", "pdf")]);
    expect(pdf.renderPagesAsJpeg).toHaveBeenCalledWith(btoa("pdf"), [2]);
    expect(attachedImages()).toEqual(["JPEG2"]);
    expect(instructions()).toHaveLength(1);
    expect(instructions()[0]).toContain("ANTIBIOGRAMMI E TABELLE DI SENSIBILITÀ");
    expect(extractCalls[0].config.reasoning).toEqual({ effort: "low" });
  });

  it("budget immagini: gli antibiogrammi hanno la precedenza, i moduli riempiono il resto (max 6)", async () => {
    // 5 antibiogrammi + 4 moduli: 5 ABG + 1 modulo (budget moduli = 6-5).
    pdf.expandPdfPages.mockResolvedValue(textPages(ABG, ABG, ABG, ABG, ABG, FORM, FORM, FORM, FORM));
    await analyzeDocuments([file("Cartella.pdf", "application/pdf", "pdf")]);
    expect(pdf.renderPagesAsJpeg).toHaveBeenCalledWith(btoa("pdf"), [1, 2, 3, 4, 5, 6]);
    expect(instructions()).toEqual([
      expect.stringContaining("ANTIBIOGRAMMI"),
      expect.stringContaining("MODULI CON CASELLE DI SPUNTA"),
    ]);
  });

  it("solo moduli: al massimo 3 pagine, e nessuna istruzione sugli antibiogrammi", async () => {
    pdf.expandPdfPages.mockResolvedValue(textPages(FORM, FORM, FORM, FORM, FORM));
    await analyzeDocuments([file("Moduli.pdf", "application/pdf", "pdf")]);
    expect(pdf.renderPagesAsJpeg).toHaveBeenCalledWith(btoa("pdf"), [1, 2, 3]);
    expect(instructions().join()).not.toContain("ANTIBIOGRAMMI");
  });

  it("render fallito: nessuna immagine e nessuna istruzione che parli di immagini", async () => {
    pdf.expandPdfPages.mockResolvedValue(textPages("Referto con testo sufficiente per non fare OCR. ".repeat(2), ABG));
    pdf.renderPagesAsJpeg.mockRejectedValueOnce(new Error("canvas"));
    await analyzeDocuments([file("Lab.pdf", "application/pdf", "pdf")]);
    expect(attachedImages()).toEqual([]);
    expect(instructions()).toEqual([]);
  });
});

describe("analyzeDocuments — «guardando le pagine» (T5.14)", () => {
  const TXT = (n: number) => `Contenuto clinico della pagina ${n}: valori e note del referto, abbastanza testo per non essere una pagina vuota. `.repeat(3);
  const pagesOf = (n: number) => textPages(...Array.from({ length: n }, (_, i) => TXT(i + 1)));
  const pdfFile = () => file("Doc.pdf", "application/pdf", "pdf");
  const imagesOf = (call: any): string[] => call.contents.parts.filter((p: any) => p.inlineData).map((p: any) => p.inlineData.data);
  const promptOf = (call: any): string => call.contents.parts[0].text;
  const instrOf = (call: any): string[] => call.contents.parts.slice(1).filter((p: any) => p.text).map((p: any) => p.text as string);

  it("percorso predefinito INVARIATO: nessuna richiesta → nessuna immagine per pagine di solo testo", async () => {
    pdf.expandPdfPages.mockResolvedValue(pagesOf(3));
    await analyzeDocuments([pdfFile()]);
    expect(pdf.renderPagesAsJpeg).not.toHaveBeenCalled();
    expect(imagesOf(extractCalls[0])).toEqual([]);
  });

  it("«tutte»: ogni pagina arriva come immagine INSIEME al testo, con l'istruzione che dice quali pagine sono e come leggerle", async () => {
    pdf.expandPdfPages.mockResolvedValue(pagesOf(3));
    await analyzeDocuments([pdfFile()], "", { getImagePages: () => "all" });
    expect(pdf.renderPagesAsJpeg).toHaveBeenCalledWith(btoa("pdf"), [1, 2, 3]);
    expect(imagesOf(extractCalls[0])).toEqual(["JPEG1", "JPEG2", "JPEG3"]);
    for (const n of [1, 2, 3]) expect(promptOf(extractCalls[0])).toContain(`pagina ${n}:`); // il testo c'è sempre: l'immagine non lo sostituisce
    const instr = instrOf(extractCalls[0]).join("\n");
    expect(instr).toContain("sono le pagine 1, 2, 3");
    expect(instr).toContain("INSIEME al testo");
    expect(instr).toContain("non leggibile");
    expect(extractCalls[0].config.reasoning).toEqual({ effort: "low" });
  });

  it("«alcune»: solo le pagine scelte sono immagini; le altre restano solo testo", async () => {
    pdf.expandPdfPages.mockResolvedValue(pagesOf(5));
    await analyzeDocuments([pdfFile()], "", { getImagePages: () => [2, 4] });
    expect(pdf.renderPagesAsJpeg).toHaveBeenCalledWith(btoa("pdf"), [2, 4]);
    expect(imagesOf(extractCalls[0])).toEqual(["JPEG2", "JPEG4"]);
    expect(instrOf(extractCalls[0]).join("\n")).toContain("sono le pagine 2, 4");
    for (const n of [1, 2, 3, 4, 5]) expect(promptOf(extractCalls[0])).toContain(`pagina ${n}:`);
  });

  it("selezione vuota: nessuna immagine (come il percorso predefinito)", async () => {
    pdf.expandPdfPages.mockResolvedValue(pagesOf(3));
    await analyzeDocuments([pdfFile()], "", { getImagePages: () => [] });
    expect(pdf.renderPagesAsJpeg).not.toHaveBeenCalled();
  });

  it("pagina scelta ma senza testo letto (es. OCR fallito): fallimento visibile con le pagine nominate, nessuna analisi diversa da quella confermata", async () => {
    pdf.expandPdfPages.mockResolvedValue(textPages(TXT(1))); // la pagina 2 non ha testo in cache
    const [r] = await analyzeDocuments([pdfFile()], "", { getImagePages: () => [1, 2] });
    expect(r.hasError).toBe(true);
    expect(extractCalls).toHaveLength(0);
    expect(pdf.renderPagesAsJpeg).not.toHaveBeenCalled();
    expect(JSON.stringify(r)).toContain("pagine 2 non hanno testo");
  });

  it("«tutte» con una pagina senza testo: le pagine con testo si guardano, quella assente è già nel rapporto di lettura", async () => {
    pdf.expandPdfPages.mockResolvedValue(textPages(TXT(1), TXT(2)));
    const [r] = await analyzeDocuments([pdfFile()], "", { getImagePages: () => "all" });
    expect(r.hasError).toBeFalsy();
    expect(pdf.renderPagesAsJpeg).toHaveBeenCalledWith(btoa("pdf"), [1, 2]);
  });

  it("rendering PARZIALE (1 pagina su 2 richieste): fallimento visibile, non si prosegue con immagini mancanti", async () => {
    pdf.expandPdfPages.mockResolvedValue(pagesOf(2));
    pdf.renderPagesAsJpeg.mockResolvedValueOnce([{ pageNum: 1, inlineData: { mimeType: "image/jpeg", data: "JPEG1" } }]);
    const [r] = await analyzeDocuments([pdfFile()], "", { getImagePages: () => [1, 2] });
    expect(r.hasError).toBe(true);
    expect(extractCalls).toHaveLength(0);
  });

  it("pagina lunga in due gruppi riconosciuta anche come antibiogramma: l'immagine parte UNA volta sola (anche dalle regole automatiche)", async () => {
    const filler = "Valore nella norma per questo paziente, nessuna novità clinica.\n".repeat(750);
    pdf.expandPdfPages.mockResolvedValue(textPages(filler + "\n" + ABG));
    await analyzeDocuments([pdfFile()], "", { getImagePages: () => "all" });
    expect(extractCalls.length).toBeGreaterThanOrEqual(2);
    expect(extractCalls.flatMap(imagesOf)).toEqual(["JPEG1"]);
  });

  it("MAI più di 6 immagini per chiamata: 15 pagine → 3 chiamate (6+6+3), tutto il testo coperto, ogni pagina come immagine una sola volta", async () => {
    pdf.expandPdfPages.mockResolvedValue(pagesOf(15));
    await analyzeDocuments([pdfFile()], "", { getImagePages: () => "all" });
    expect(extractCalls).toHaveLength(3);
    expect(extractCalls.map((c) => imagesOf(c).length)).toEqual([6, 6, 3]);
    expect(extractCalls.every((c) => imagesOf(c).length <= 6)).toBe(true);
    expect(pdf.renderPagesAsJpeg.mock.calls.map((c) => c[1])).toEqual([[1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12], [13, 14, 15]]);
    const allText = extractCalls.map(promptOf).join("\n");
    for (let n = 1; n <= 15; n++) expect(allText).toContain(`pagina ${n}:`);
    expect(extractCalls.flatMap(imagesOf)).toEqual(Array.from({ length: 15 }, (_, i) => `JPEG${i + 1}`));
  });

  it("senza limite di pagine: 40 pagine → 7 chiamate", async () => {
    pdf.expandPdfPages.mockResolvedValue(pagesOf(40));
    await analyzeDocuments([pdfFile()], "", { getImagePages: () => "all", confirmLongDocument: async () => true });
    expect(extractCalls).toHaveLength(7);
    expect(extractCalls.flatMap(imagesOf)).toHaveLength(40);
  });

  it("pagine scelte + antibiogramma automatico: le richieste del fisioterapista hanno la precedenza, l'automatico occupa il budget che avanza", async () => {
    pdf.expandPdfPages.mockResolvedValue(textPages(TXT(1), TXT(2), TXT(3), ABG, TXT(5)));
    await analyzeDocuments([pdfFile()], "", { getImagePages: () => [1, 2] });
    expect(pdf.renderPagesAsJpeg).toHaveBeenCalledWith(btoa("pdf"), [1, 2, 4]);
    const instr = instrOf(extractCalls[0]).join("\n");
    expect(instr).toContain("sono le pagine 1, 2, 4");
    expect(instr).toContain("ANTIBIOGRAMMI E TABELLE DI SENSIBILITÀ"); // l'istruzione speciale resta per la pagina che l'ha richiesta
  });

  it("6 pagine richieste riempiono il budget: l'antibiogramma automatico oltre il tetto non toglie spazio al fisioterapista", async () => {
    pdf.expandPdfPages.mockResolvedValue(textPages(TXT(1), TXT(2), TXT(3), TXT(4), TXT(5), TXT(6), ABG));
    await analyzeDocuments([pdfFile()], "", { getImagePages: () => [1, 2, 3, 4, 5, 6] });
    expect(pdf.renderPagesAsJpeg.mock.calls[0][1]).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("immagini NON preparabili (render fallito): il documento risulta fallito, MAI un'analisi silenziosa col solo testo", async () => {
    pdf.expandPdfPages.mockResolvedValue(pagesOf(2));
    pdf.renderPagesAsJpeg.mockRejectedValueOnce(new Error("canvas"));
    const [r] = await analyzeDocuments([pdfFile()], "", { getImagePages: () => "all" });
    expect(r.hasError).toBe(true);
    expect(extractCalls).toHaveLength(0); // nessuna chiamata di estrazione col solo testo
  });

  it("una pagina più lunga del tetto (in due gruppi) viene allegata come immagine UNA volta sola", async () => {
    const filler = "Valore nella norma per questo paziente, nessuna novità clinica.\n".repeat(750); // ≈ 48.000 caratteri
    pdf.expandPdfPages.mockResolvedValue(textPages(filler));
    await analyzeDocuments([pdfFile()], "", { getImagePages: () => "all" });
    expect(extractCalls.length).toBeGreaterThanOrEqual(2);
    expect(extractCalls.flatMap(imagesOf)).toEqual(["JPEG1"]);
    expect(pdf.renderPagesAsJpeg).toHaveBeenCalledTimes(1);
  });

  it("pagina forzata E riconosciuta come antibiogramma: l'immagine ha anche l'istruzione specifica", async () => {
    pdf.expandPdfPages.mockResolvedValue(textPages(TXT(1), ABG));
    await analyzeDocuments([pdfFile()], "", { getImagePages: () => "all" });
    expect(instrOf(extractCalls[0]).join("\n")).toContain("ANTIBIOGRAMMI E TABELLE DI SENSIBILITÀ");
  });

  it("pagina scelta oltre il limite di gruppi letti: fallimento visibile, non una richiesta ignorata", async () => {
    const big = "Valore nella norma per questo paziente, nessuna novità clinica.\n".repeat(650); // una pagina ≈ un gruppo
    pdf.expandPdfPages.mockResolvedValue(textPages(...Array.from({ length: 30 }, () => big)));
    const [r] = await analyzeDocuments([pdfFile()], "", { getImagePages: () => [30], confirmLongDocument: async () => true });
    expect(r.hasError).toBe(true);
    expect(pdf.renderPagesAsJpeg).not.toHaveBeenCalled();
  });

  it("file che non è un PDF (testo, immagine): la richiesta viene ignorata", async () => {
    await analyzeDocuments([file("Esami.csv", "text/csv", "Hb;10")], "", { getImagePages: () => "all" });
    expect(pdf.renderPagesAsJpeg).not.toHaveBeenCalled();
  });

  it("la richiesta è per documento (fileId): un altro file del lotto non riceve immagini", async () => {
    pdf.expandPdfPages.mockResolvedValue(pagesOf(2));
    await analyzeDocuments([file("A.pdf", "application/pdf", "pdf"), file("B.pdf", "application/pdf", "pdf")], "", { getImagePages: (id) => (id === "A.pdf" ? "all" : undefined) });
    expect(extractCalls.flatMap(imagesOf)).toHaveLength(2); // solo le 2 pagine di A
  });

  it("annullamento durante i gruppi: si ferma, nessun risultato", async () => {
    pdf.expandPdfPages.mockResolvedValue(pagesOf(15));
    const [r] = await analyzeDocuments([pdfFile()], "", { getImagePages: () => "all", isCancelled: () => extractCalls.length >= 1 }); // annullato dopo la prima chiamata
    expect(r).toBeUndefined();
    expect(extractCalls).toHaveLength(1); // i gruppi successivi non partono
  });

  describe("splitGroupsForImages", () => {
    const page = (n: number) => `[Pagina ${n}]\nTesto della pagina ${n}`;
    const group = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => page(from + i)).join("\n\n");

    it("spezza a confine di pagina con al massimo `max` pagine forzate per gruppo, senza perdere né riordinare il testo", () => {
      const out = splitGroupsForImages([group(1, 14)], new Set(Array.from({ length: 14 }, (_, i) => i + 1)), 6);
      expect(out).toHaveLength(3);
      expect(out.join("\n\n")).toBe(group(1, 14));
      expect(out[0]).toContain("[Pagina 6]");
      expect(out[0]).not.toContain("[Pagina 7]");
    });
    it("conta SOLO le pagine forzate: le altre viaggiano nel gruppo senza occupare posto", () => {
      const out = splitGroupsForImages([group(1, 20)], new Set([2, 15]), 1);
      expect(out).toHaveLength(2);
      expect(out.join("\n\n")).toBe(group(1, 20));
    });
    it("un gruppo con poche pagine forzate resta intero; nessuna pagina forzata → invariato", () => {
      expect(splitGroupsForImages([group(1, 10)], new Set([3]), 6)).toEqual([group(1, 10)]);
      expect(splitGroupsForImages([group(1, 10)], new Set(), 6)).toEqual([group(1, 10)]);
    });
    it("una pagina ripetuta in due gruppi conta una volta", () => {
      const out = splitGroupsForImages([`${page(1)}\n\n${page(2)}`, `${page(2)}\n\n${page(3)}`], new Set([1, 2, 3]), 2);
      expect(out.join("\n\n")).toBe(`${page(1)}\n\n${page(2)}\n\n${page(2)}\n\n${page(3)}`);
    });
  });
});

describe("analyzeDocuments — OCR", () => {
  const scanned = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ pageNum: i + 1, mode: "image", inlineData: { mimeType: "image/jpeg", data: `P${i + 1}` } }));

  it("PDF scansionato: OCR di tutte le pagine, in ordine, con avanzamento", async () => {
    pdf.expandPdfPages.mockResolvedValue([...scanned(4)]);
    const progress: number[][] = [];
    const onFullText = vi.fn();
    await analyzeDocuments([file("Scan.pdf", "application/pdf", "pdf")], "", {
      onOcrProgress: (_n, done, total) => progress.push([done, total]),
      onFullText,
    });
    const full: string = onFullText.mock.calls[0][1];
    expect(full.split("\n\n").map((b) => b.split("\n")[0])).toEqual([
      "[Pagina 1 (OCR)]",
      "[Pagina 2 (OCR)]",
      "[Pagina 3 (OCR)]",
      "[Pagina 4 (OCR)]",
    ]);
    expect(progress[0]).toEqual([0, 4]);
    expect(progress.at(-1)).toEqual([4, 4]);
  });

  it("testo cifrato da font simbolico: l'OCR vince anche se più corto", async () => {
    pdf.expandPdfPages.mockResolvedValue(scanned(1)); // pdf.js ha già classificato la pagina come «da leggere» (testo cifrato)
    reply.ocr = () => "AMPICILLINA S";
    const onFullText = vi.fn();
    await analyzeDocuments([file("Cifrato.pdf", "application/pdf", "pdf")], "", { onFullText });
    expect(onFullText.mock.calls[0][1]).toBe("[Pagina 1 (OCR)]\nAMPICILLINA S");
  });

  it("documento-immagine (PNG): trascritto via vision e riallegato con l'istruzione dedicata", async () => {
    const onFullText = vi.fn();
    await analyzeDocuments([file("Foto.png", "image/png", "png")], "", { onFullText });
    expect(onFullText).toHaveBeenCalledWith("Foto.png", "testo OCR pagina 1");
    expect(attachedImages()).toEqual([btoa("png")]);
    expect(instructions()[0]).toContain("IL DOCUMENTO È UN'IMMAGINE");
  });
});

describe("T5.13 — immagini ridimensionate prima della visione", () => {
  it("la trascrizione e il riallegato ricevono l'immagine RIDOTTA, non l'originale", async () => {
    resize.downscaleImage.mockImplementation(async () => ({ mimeType: "image/jpeg", data: "PICCOLA" }));
    await analyzeDocuments([file("Foto.png", "image/png", "png")], "");
    expect(resize.downscaleImage).toHaveBeenCalled();
    expect(attachedImages()).toEqual(["PICCOLA"]);
    const sent = JSON.stringify(fake.client.functions.invoke.mock.calls);
    expect(sent).toContain("PICCOLA");
    expect(sent).not.toContain(btoa("png"));
    resize.downscaleImage.mockImplementation(async (img) => img);
  });

  it("annullato mentre l'immagine si sta ridimensionando: ZERO chiamate AI (nessun credito speso)", async () => {
    let finish!: () => void;
    resize.downscaleImage.mockImplementation(() => new Promise((r) => (finish = () => r({ mimeType: "image/jpeg", data: "X" }))));
    let cancelled = false;
    const run = analyzeDocuments([file("Foto.png", "image/png", "png")], "", { isCancelled: () => cancelled });
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    cancelled = true;
    finish();
    await run;
    expect(fake.client.functions.invoke).not.toHaveBeenCalled();
    resize.downscaleImage.mockImplementation(async (img) => img);
  });

  it("stesso caso con il testo già in cache (solo riallegato all'estrazione): ZERO estrazioni", async () => {
    let finish!: () => void;
    resize.downscaleImage.mockImplementation(() => new Promise((r) => (finish = () => r({ mimeType: "image/jpeg", data: "X" }))));
    let cancelled = false;
    const run = analyzeDocuments([file("Foto.png", "image/png", "png")], "", { isCancelled: () => cancelled, getCachedText: async () => "testo già letto" });
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    cancelled = true;
    finish();
    await run;
    expect(extractCalls).toHaveLength(0); // (la classificazione è partita prima dell'annullamento: l'estrazione no)
    resize.downscaleImage.mockImplementation(async (img) => img);
  });
});

describe("analyzeDocuments — annullamento", () => {
  it("file annullato prima di iniziare: saltato senza lavoro", async () => {
    const onFileStart = vi.fn();
    const results = await analyzeDocuments([file("a.txt", "text/plain", "x"), file("b.txt", "text/plain", "y")], "", {
      isCancelled: (id) => id === "a.txt",
      onFileStart,
    });
    expect(results.map((r) => r.fileId)).toEqual(["b.txt"]);
    expect(onFileStart).toHaveBeenCalledWith("b.txt", 2, 2);
  });

  it("file annullato durante l'analisi: nessun risultato", async () => {
    let cancelled = false;
    fake.client.functions.invoke.mockImplementation(async () => {
      cancelled = true;
      return { data: { text: "{}" }, error: null };
    });
    const onDocumentAnalyzed = vi.fn();
    const results = await analyzeDocuments([file("a.txt", "text/plain", "x")], "", {
      isCancelled: () => cancelled,
      onDocumentAnalyzed,
    });
    expect(results).toEqual([]);
    expect(onDocumentAnalyzed).not.toHaveBeenCalled();
  });

  it("file annullato durante l'analisi e poi fallita: nessun documento d'errore", async () => {
    let cancelled = false;
    fake.client.functions.invoke.mockImplementation(async (_fn: string, { body }: any) => {
      if (body.contents.parts[0].text.startsWith("Analizza questo documento e rispondi")) {
        return { data: { text: JSON.stringify(reply.classify) }, error: null };
      }
      cancelled = true;
      return { data: { error: "modello non valido", status: 400 }, error: null };
    });
    const onDocumentAnalyzed = vi.fn();
    const results = await analyzeDocuments([file("a.txt", "text/plain", "x")], "", {
      isCancelled: () => cancelled,
      onDocumentAnalyzed,
    });
    expect(results).toEqual([]);
    expect(onDocumentAnalyzed).not.toHaveBeenCalled();
  });
});

// ─── T5.1 — caratterizzazione dei casi difficili (fixture sintetiche, AI/OCR/renderer finti) ───────────────────────────
// `it.fails` = bug noto: il test descrive il comportamento CORRETTO e passa finché il bug c'è; chi lo corregge lo converte
// in test normale (T5.2 errori per file · T5.5 decodifica · T5.6 gate OCR per pagina · T5.7 errori OCR · T5.8 documenti lunghi).
describe("analyzeDocuments — T5.1 casi difficili", () => {
  const utf8 = utf8Base64;
  const longText = LONG_TEXT;

  it("T5.6 — misto testo + scansione: si legge con OCR SOLO la pagina scansionata, in ordine", async () => {
    pdf.expandPdfPages.mockResolvedValue([textPage(1, longText), imagePage(2), textPage(3, longText)]);
    const onFullText = vi.fn();
    const progress: number[][] = [];
    await analyzeDocuments([file("Misto.pdf", "application/pdf", "pdf")], "", { onFullText, onOcrProgress: (_n, d, t) => progress.push([d, t]) });
    const full: string = onFullText.mock.calls[0][1];
    expect(full.split("\n\n").map((b) => b.split("\n")[0])).toEqual(["[Pagina 1]", "[Pagina 2 (OCR)]", "[Pagina 3]"]);
    expect(progress).toEqual([[0, 1], [1, 1]]); // una sola chiamata OCR
  });

  it("T5.6 — documento solo testo: nessuna chiamata OCR e nessun avanzamento OCR", async () => {
    pdf.expandPdfPages.mockResolvedValue(textPages(longText, longText));
    const onOcrProgress = vi.fn();
    await analyzeDocuments([file("Solo testo.pdf", "application/pdf", "pdf")], "", { onOcrProgress });
    expect(onOcrProgress).not.toHaveBeenCalled();
    expect(fake.client.functions.invoke.mock.calls.some(([, { body }]: any) => String(body.contents.parts[0].text).startsWith("Trascrivi"))).toBe(false);
  });

  it("T5.6 — scansione con timbro/firma digitale: la pagina è letta con OCR; se l'OCR fallisce resta il testo digitale, ma la pagina risulta non letta", async () => {
    const stamp = "Firmato digitalmente da Rossi Mario il 12/03/2026 alle ore 10:30:00";
    pdf.expandPdfPages.mockResolvedValue([textPage(1, longText), { ...imagePage(2), overlayText: stamp }]);
    const onFullText = vi.fn();
    const [ok] = await analyzeDocuments([file("Timbro.pdf", "application/pdf", "pdf")], "", { onFullText });
    expect(onFullText.mock.calls[0][1]).toContain("[Pagina 2 (OCR)]\ntesto OCR pagina 1");
    expect(ok.extraction).toMatchObject({ ocrPages: 1, failedPages: [] });
    reply.ocr = () => {
      throw new Error("ocr non disponibile");
    };
    onFullText.mockClear();
    const [partial] = await analyzeDocuments([file("Timbro2.pdf", "application/pdf", "pdf")], "", { onFullText });
    expect(onFullText.mock.calls[0][1]).toContain(`[Pagina 2]\n${stamp}`);
    expect(partial.extraction).toMatchObject({ ocrPages: 0, failedPages: [2] });
    expect(partial.hasError).toBeUndefined();
  });

  describe("T5.4 — rapporto di lettura (extraction)", () => {
    it("misto: pagine di testo, pagine OCR riuscite e pagine fallite sono contate a parte", async () => {
      pdf.expandPdfPages.mockResolvedValue([textPage(1, longText), imagePage(2), imagePage(3), textPage(4, longText)]);
      let n = 0;
      reply.ocr = () => {
        if (++n === 2) throw new Error("ocr non disponibile"); // la seconda chiamata (pagina 3) fallisce
        return "testo letto";
      };
      const [r] = await analyzeDocuments([file("Misto.pdf", "application/pdf", "pdf")]);
      expect(r.extraction).toEqual({ pagesTotal: 4, textPages: 2, ocrPages: 1, failedPages: [3], skippedPages: [] });
    });

    it("pagina non elaborabile (testo e rendering falliti) = non letta", async () => {
      pdf.expandPdfPages.mockResolvedValue([textPage(1, longText), textPage(2, "[Pagina non elaborabile: estrazione testo e rendering falliti.]")]);
      const [r] = await analyzeDocuments([file("X.pdf", "application/pdf", "pdf")]);
      expect(r.extraction).toMatchObject({ pagesTotal: 2, textPages: 1, failedPages: [2] });
    });

    it("immagine singola: una pagina; CSV e testo in cache: nessun rapporto", async () => {
      const [img] = await analyzeDocuments([file("Foto.png", "image/png", "png")]);
      expect(img.extraction).toEqual({ pagesTotal: 1, textPages: 0, ocrPages: 1, failedPages: [], skippedPages: [] });
      const [csv] = await analyzeDocuments([file("a.csv", "text/csv", "Hb;10")]);
      expect(csv.extraction).toBeUndefined();
      const [cached] = await analyzeDocuments([file("b.pdf", "application/pdf")], "", { getCachedText: async () => "[Pagina 1]\ntesto" });
      expect(cached.extraction).toBeUndefined();
    });
  });

  describe("T5.8 — documento lungo: 60 pagine × 3000 caratteri", () => {
    const body = Array.from({ length: 60 }, (_, i) => `p${i + 1} ${"Il paziente non presenta alcuna novità clinica. ".repeat(70)}`.slice(0, 3000));
    const full = body.map((t, i) => `[Pagina ${i + 1}]\n${t}`).join("\n\n");
    beforeEach(() => {
      pdf.expandPdfPages.mockResolvedValue(textPages(...body));
    });

    it("senza callback di conferma si analizza tutto, a gruppi: il testo integrale va al chiamante e nessuna pagina resta fuori", async () => {
      const onFullText = vi.fn();
      const [r] = await analyzeDocuments([file("Lungo.pdf", "application/pdf", "pdf")], "", { onFullText });
      expect(onFullText.mock.calls[0][1]).toBe(full);
      expect(extractCalls.length).toBeGreaterThan(1);
      const sent = extractCalls.map((b) => b.contents.parts[0].text as string).join("\n");
      for (let n = 1; n <= 60; n++) expect(sent).toContain(`[Pagina ${n}]`); // tutte le pagine sono state inviate
      for (const b of extractCalls) expect((b.contents.parts[0].text as string).length).toBeLessThan(48000); // ogni gruppo (40.000 caratteri) più le istruzioni del prompt
      expect(r.extractedText).toHaveLength(4000);
      expect(r.extraction?.truncatedAtChar).toBeUndefined();
    });

    it("più gruppi: dati senza doppioni, data = la prima, esito = l'ultimo, UNA sintesi finale", async () => {
      reply.extractSeq = [
        { data: [{ category: "Esami", value: "Hb 10", source: "p1" }], documentDate: "2026-03-05", esito: null, summary: "Parte uno" },
        { data: [{ category: "esami", value: "hb 10 ", source: "P1" }, { category: "Terapie", value: "Ferro", source: "p20" }], documentDate: "2026-04-01", esito: "dimesso stabile", summary: "Parte due" },
      ];
      reply.extract = { data: [], documentDate: null, esito: null, summary: "" };
      const [r] = await analyzeDocuments([file("Lungo.pdf", "application/pdf", "pdf")], "");
      expect(r.data.map((d) => [d.category, d.value])).toEqual([["Esami", "Hb 10"], ["Terapie", "Ferro"]]);
      expect(r.documentDate).toBe("2026-03-05");
      expect(r.esito).toBe("dimesso stabile");
      expect(r.summary).toBe("sintesi unica del documento");
      expect(consolidateCalls).toHaveLength(1);
      expect(consolidateCalls[0]).toContain("Gruppo 1: Parte uno");
      expect(consolidateCalls[0]).toContain("Gruppo 2: Parte due");
    });

    it("la sintesi finale non riesce: il documento resta, con l'elenco delle sintesi parziali", async () => {
      reply.extractSeq = [
        { data: [], summary: "Parte uno" },
        { data: [], summary: "Parte due" },
      ];
      reply.consolidate = new Error("giù");
      const [r] = await analyzeDocuments([file("Lungo.pdf", "application/pdf", "pdf")], "");
      expect(r.hasError).toBeUndefined();
      expect(r.summary).toContain("Parte uno");
      expect(r.summary).toContain("Parte due");
    });

    it("avanzamento dell'analisi a gruppi", async () => {
      const progress: number[][] = [];
      await analyzeDocuments([file("Lungo.pdf", "application/pdf", "pdf")], "", { onAnalysisProgress: (_n, d, t) => progress.push([d, t]) });
      const total = progress[0][1];
      expect(total).toBeGreaterThan(1);
      expect(progress[0]).toEqual([0, total]);
      expect(progress.at(-1)).toEqual([total, total]);
    });

    it("conferma ACCETTATA: la callback riceve i numeri e si analizza tutto", async () => {
      const confirm = vi.fn(async () => true);
      const [r] = await analyzeDocuments([file("Lungo.pdf", "application/pdf", "pdf")], "", { confirmLongDocument: confirm });
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(confirm).toHaveBeenCalledWith({ fileName: "Lungo.pdf", totalPages: 60, ocrPages: 0, estimatedCalls: expect.any(Number), firstPages: 20 });
      expect(r.extraction).toMatchObject({ pagesTotal: 60, textPages: 60, skippedPages: [] });
    });

    it("conferma RIFIUTATA: solo le prime 20 pagine; le altre risultano non lette (saltate) e nessun OCR parte per quelle", async () => {
      const confirm = vi.fn(async () => false);
      const onFullText = vi.fn();
      const [r] = await analyzeDocuments([file("Lungo.pdf", "application/pdf", "pdf")], "", { confirmLongDocument: confirm, onFullText });
      expect(r.extraction).toMatchObject({ pagesTotal: 60, textPages: 20, failedPages: [] });
      expect(r.extraction?.skippedPages).toEqual(Array.from({ length: 40 }, (_, i) => 21 + i));
      const text: string = onFullText.mock.calls[0][1];
      expect(text).toContain("[Pagina 20]");
      expect(text).not.toContain("[Pagina 21]");
      expect(extractCalls.map((b) => b.contents.parts[0].text).join("\n")).not.toContain("[Pagina 21]");
    });

    it("preventivo: conta OCR, gruppi, classificazione e sintesi finale", async () => {
      pdf.expandPdfPages.mockResolvedValue([...textPages(...body.slice(0, 40)), ...Array.from({ length: 20 }, (_, i) => ({ pageNum: 41 + i, mode: "image", inlineData: { mimeType: "image/jpeg", data: "x" } }))]);
      const confirm = vi.fn(async (_info: unknown) => true);
      await analyzeDocuments([file("Misto.pdf", "application/pdf", "pdf")], "", { confirmLongDocument: confirm });
      const info = confirm.mock.calls[0][0] as { ocrPages: number; estimatedCalls: number };
      expect(info.ocrPages).toBe(20);
      expect(info.estimatedCalls).toBeGreaterThanOrEqual(20 + 1 + 3 + 1); // OCR + classificazione + ≥3 gruppi + sintesi finale
    });
  });

  describe("T5.11 — rendering pigro e tetto di pagine", () => {
    const scans = scanPages;
    const lazy = lazyPages;

    it("rifiutando la conferma si renderizzano SOLO le prime 20 pagine e il documento viene chiuso", async () => {
      const render = vi.fn(async () => "QUJD");
      const pages = lazy(scans(60, render));
      pdf.expandPdfPages.mockResolvedValue(pages);
      const confirm = vi.fn(async () => false);
      const [r] = await analyzeDocuments([file("Scansione.pdf", "application/pdf", "pdf")], "", { confirmLongDocument: confirm });
      expect(pdf.expandPdfPages).toHaveBeenCalledWith(expect.any(String), { lazyImages: true });
      expect(render).toHaveBeenCalledTimes(20); // prima: 60 immagini in memoria prima ancora di chiedere
      expect(pages.release).toHaveBeenCalledTimes(1);
      expect(r.extraction).toMatchObject({ pagesTotal: 60, ocrPages: 20 });
      expect(r.extraction!.skippedPages).toHaveLength(40);
    });

    it("il documento viene chiuso anche se la lettura va in errore", async () => {
      const pages = lazy(scans(2, async () => {
        throw new Error("memoria esaurita");
      }));
      pdf.expandPdfPages.mockResolvedValue(pages);
      const [r] = await analyzeDocuments([file("Due.pdf", "application/pdf", "pdf")], "");
      expect(r.hasError).toBe(true);
      expect(pages.release).toHaveBeenCalledTimes(1);
    });

    it("un rendering che lancia blocca solo quella pagina; le altre del batch finiscono prima della chiusura del documento", async () => {
      let finishSecond!: () => void;
      const order: string[] = [];
      const pages = lazy([
        { pageNum: 1, mode: "image", render: async () => { throw new Error("memoria"); } },
        { pageNum: 2, mode: "image", render: () => new Promise<string>((r) => (finishSecond = () => { order.push("render2"); r("QUJD"); })) },
      ]);
      pages.release.mockImplementation(async () => void order.push("release"));
      pdf.expandPdfPages.mockResolvedValue(pages);
      const run = analyzeDocuments([file("Due.pdf", "application/pdf", "pdf")], "");
      await vi.waitFor(() => expect(finishSecond).toBeTypeOf("function"));
      finishSecond();
      const [r] = await run;
      expect(order).toEqual(["render2", "release"]);
      expect(r.extraction).toMatchObject({ pagesTotal: 2, ocrPages: 1, failedPages: [1] });
    });

    it("una pagina che non si riesce a renderizzare risulta non letta (mai attribuita ad altra)", async () => {
      const pages = lazy([{ pageNum: 1, mode: "image", render: async () => null }, { pageNum: 2, mode: "image", render: async () => "QUJD" }]);
      pdf.expandPdfPages.mockResolvedValue(pages);
      const [r] = await analyzeDocuments([file("Due.pdf", "application/pdf", "pdf")], "");
      expect(r.extraction).toMatchObject({ pagesTotal: 2, ocrPages: 1, failedPages: [1] });
    });

    it("oltre il tetto di pagine: la conferma lo dice e le pagine oltre il tetto risultano non lette", async () => {
      pdf.expandPdfPages.mockResolvedValue(lazy(textPages(...Array.from({ length: 30 }, () => longText)), { totalPages: 45 }));
      const confirm = vi.fn(async (_i: unknown) => true);
      const [r] = await analyzeDocuments([file("Enorme.pdf", "application/pdf", "pdf")], "", { confirmLongDocument: confirm });
      expect(confirm.mock.calls[0][0]).toMatchObject({ totalPages: 45, cappedAt: 30 });
      expect(r.extraction).toMatchObject({ pagesTotal: 45, textPages: 30 });
      expect(r.extraction!.skippedPages).toEqual(Array.from({ length: 15 }, (_, i) => 31 + i));
    });
  });

  it("T5.8 — fino a 20 pagine la conferma non viene mai chiesta e si analizza tutto", async () => {
    pdf.expandPdfPages.mockResolvedValue(textPages(...Array.from({ length: 20 }, () => longText)));
    const confirm = vi.fn(async () => false);
    const [r] = await analyzeDocuments([file("Venti.pdf", "application/pdf", "pdf")], "", { confirmLongDocument: confirm });
    expect(confirm).not.toHaveBeenCalled();
    expect(r.extraction).toMatchObject({ pagesTotal: 20, textPages: 20, skippedPages: [] });
  });

  it("T5.8 — l'antibiogramma in fondo a una pagina lunghissima mantiene l'immagine: la continuazione conserva il numero di pagina", async () => {
    const filler = "Valore nella norma per questo paziente, nessuna novità clinica.\n".repeat(750); // ≈ 48.000 caratteri
    pdf.expandPdfPages.mockResolvedValue(textPages(`${filler}${ABG}`));
    await analyzeDocuments([file("Lungo.pdf", "application/pdf", "pdf")], "");
    expect(extractCalls.length).toBeGreaterThanOrEqual(2);
    expect(pdf.renderPagesAsJpeg).toHaveBeenCalledWith(expect.any(String), [1]); // il gruppo con l'antibiogramma allega la pagina 1
  });

  it("T5.8 — oltre 25 gruppi il troncamento è dichiarato anche per un TXT senza pagine", async () => {
    const text = "Riga di testo clinico senza pagine.\n".repeat(32500); // ≈ 1.170.000 caratteri
    const [r] = await analyzeDocuments([file("Enorme.txt", "text/plain", text)], "");
    expect(extractCalls).toHaveLength(25);
    expect(r.extraction).toMatchObject({ pagesTotal: 0, truncatedAtChar: expect.any(Number) });
    expect(r.extraction!.truncatedAtChar).toBeGreaterThan(900000);
  });

  it("T5.8 — il preventivo usa lo stesso raggruppamento del testo digitale (pagine intere non si dividono)", async () => {
    // 21 pagine da ~20.001 caratteri: non ce ne stanno due nello stesso gruppo da 40.000 → 21 gruppi, non 11
    pdf.expandPdfPages.mockResolvedValue(textPages(...Array.from({ length: 21 }, () => "a".repeat(20001))));
    const confirm = vi.fn(async (_i: unknown): Promise<boolean> => {
      throw new Error("stop: serve solo il preventivo");
    });
    await analyzeDocuments([file("Grosse.pdf", "application/pdf", "pdf")], "", { confirmLongDocument: confirm });
    expect((confirm.mock.calls[0][0] as { estimatedCalls: number }).estimatedCalls).toBeGreaterThanOrEqual(1 + 21 + 1);
  });

  it("T5.8 — un testo lungo senza pagine (TXT) non viene più tagliato: si analizza a gruppi", async () => {
    const line = "Valore di laboratorio nella norma per questo paziente.\n";
    const text = line.repeat(1500); // ≈ 82.500 caratteri
    const onFullText = vi.fn();
    await analyzeDocuments([file("Lungo.txt", "text/plain", text)], "", { onFullText });
    expect(extractCalls.length).toBeGreaterThanOrEqual(3);
    expect(extractCalls.map((b) => (b.contents.parts[0].text as string).split(line.trim()).length - 1).reduce((a, b) => a + b, 0)).toBe(1500); // nessuna riga persa
  });

  describe("T5.7 — errori OCR", () => {
    const failOcr = (status?: number) => {
      fake.client.functions.invoke.mockImplementation(async (_fn: string, { body }: any) => {
        const first: string = body.contents.parts[0].text;
        if (first.startsWith("Trascrivi FEDELMENTE")) return { data: null, error: { message: "Edge Function returned a non-2xx status code", context: { status } } };
        return { data: { text: JSON.stringify({ data: [], summary: "x" }) }, error: null };
      });
    };
    const ocrCalls = () => fake.client.functions.invoke.mock.calls.filter(([, { body }]: any) => String(body.contents.parts[0].text).startsWith("Trascrivi")).length;

    it("tutte le pagine OCR in errore: il documento va in errore col motivo, senza «[Documento binario]» né chiamate di estrazione", async () => {
      pdf.expandPdfPages.mockResolvedValue([imagePage(1), imagePage(2), imagePage(3)]);
      failOcr(503);
      const [r] = await analyzeDocuments([file("Scan.pdf", "application/pdf", "pdf")], "");
      expect(r.hasError).toBe(true);
      expect(r.summary).toContain("Nessuna pagina leggibile (servizio AI non raggiungibile)");
      expect(ocrCalls()).toBe(3); // nessun retry automatico: una chiamata per pagina
    });

    it("crediti esauriti (402): si ferma al primo batch, le pagine restanti non vengono tentate e risultano «saltate»", async () => {
      pdf.expandPdfPages.mockResolvedValue([textPage(1, longText), imagePage(2), imagePage(3), imagePage(4), imagePage(5), imagePage(6), imagePage(7)]);
      failOcr(402);
      const [r] = await analyzeDocuments([file("Misto.pdf", "application/pdf", "pdf")], "");
      expect(ocrCalls()).toBe(3); // un solo batch da 3, poi stop
      expect(r.hasError).toBeUndefined(); // la pagina 1 è leggibile: il documento resta, con le altre pagine non lette
      expect(r.extraction).toMatchObject({ textPages: 1, ocrPages: 0, failedPages: [2, 3, 4], skippedPages: [5, 6, 7] });
    });

    it("tutte fallite per crediti: il motivo è nel messaggio", async () => {
      pdf.expandPdfPages.mockResolvedValue([imagePage(1), imagePage(2)]);
      failOcr(402);
      const [r] = await analyzeDocuments([file("Scan.pdf", "application/pdf", "pdf")], "");
      expect(r.summary).toContain("crediti AI esauriti");
    });

    it("risposta vuota senza errore: la pagina NON è considerata letta", async () => {
      pdf.expandPdfPages.mockResolvedValue([textPage(1, longText), imagePage(2)]);
      reply.ocr = () => "   ";
      const [r] = await analyzeDocuments([file("Vuota.pdf", "application/pdf", "pdf")], "");
      expect(r.extraction).toMatchObject({ ocrPages: 0, failedPages: [2] });
    });

    it("immagine singola: trascrizione fallita → pagina non letta, ma l'immagine resta allegata all'estrazione", async () => {
      reply.ocr = () => {
        throw new Error("ocr non disponibile");
      };
      const [r] = await analyzeDocuments([file("Foto.png", "image/png", "png")], "");
      expect(r.hasError).toBeUndefined();
      expect(r.extraction).toEqual({ pagesTotal: 1, textPages: 0, ocrPages: 0, failedPages: [1], skippedPages: [] });
      expect(attachedImages()).toEqual([btoa("png")]);
    });
  });

  it("T5.2 — un PDF che lancia a metà estrazione non interrompe gli altri file del lotto", async () => {
    pdf.expandPdfPages.mockRejectedValueOnce(new Error("PDF corrotto"));
    const out = await analyzeDocuments(
      [file("Rotto.pdf", "application/pdf", "pdf"), file("Esami.csv", "text/csv", "Hb;10")],
      "",
    );
    expect(out.map((r) => [r.fileName, !!r.hasError])).toEqual([
      ["Rotto.pdf", true],
      ["Esami.csv", false],
    ]);
  });

  it("T5.2 — un PDF che non si apre (estrazione del testo fallita) non interrompe gli altri file del lotto", async () => {
    pdf.expandPdfPages.mockRejectedValueOnce(new Error("Invalid PDF structure"));
    const out = await analyzeDocuments(
      [file("Protetto.pdf", "application/pdf", "pdf"), file("Esami.csv", "text/csv", "Hb;10")],
      "",
    );
    expect(out.map((r) => [r.fileName, !!r.hasError])).toEqual([
      ["Protetto.pdf", true],
      ["Esami.csv", false],
    ]);
  });

  it("T5.2 — file eliminato mentre l'estrazione fallisce: nessun documento d'errore", async () => {
    let gone = false;
    pdf.expandPdfPages.mockImplementationOnce(async () => {
      gone = true;
      throw new Error("Invalid PDF structure");
    });
    const onDocumentAnalyzed = vi.fn();
    const out = await analyzeDocuments([file("Rotto.pdf", "application/pdf", "pdf")], "", {
      isCancelled: () => gone,
      onDocumentAnalyzed,
    });
    expect(out).toEqual([]);
    expect(onDocumentAnalyzed).not.toHaveBeenCalled();
  });

  it("T5.5 — CSV UTF-8 con «àèéìòù»: il testo salvato è identico all'originale", async () => {
    const text = "Emoglobina;10 g/dL;àèéìòù";
    const onFullText = vi.fn();
    await analyzeDocuments([file("Esami.csv", "text/csv", "", { data: utf8(text) })], "", { onFullText });
    expect(onFullText).toHaveBeenCalledWith("Esami.csv", text);
  });

  it("T5.5 — BOM UTF-8 scartato; estensione in maiuscolo riconosciuta", async () => {
    const onFullText = vi.fn();
    const bytes = new TextEncoder().encode("\uFEFFa;b\nà;è");
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    await analyzeDocuments([file("ESAMI.CSV", "application/octet-stream", "", { data: btoa(bin) })], "", { onFullText });
    expect(onFullText).toHaveBeenCalledWith("ESAMI.CSV", "a;b\nà;è");
  });

  it("T5.5 — CSV non UTF-8 (Windows-1252, come da Excel): «àèé» restano leggibili", async () => {
    const onFullText = vi.fn();
    // à=E0 è=E8 é=E9 in Windows-1252
    const bin = "Hb;" + String.fromCharCode(0xe0, 0xe8, 0xe9);
    await analyzeDocuments([file("Esami.csv", "text/csv", "", { data: btoa(bin) })], "", { onFullText });
    expect(onFullText).toHaveBeenCalledWith("Esami.csv", "Hb;àèé");
  });

  it("T5.5 — contenuto base64 non valido: il documento va in errore, il modello non riceve «[Testo non decodificabile]»", async () => {
    const [r] = await analyzeDocuments([file("Rotto.txt", "text/plain", "", { data: "@@non-base64@@" })]);
    expect(r.hasError).toBe(true);
    expect(extractCalls).toHaveLength(0);
  });
});

// ─── T5.7 — «Rileggi pagine mancanti» ─────────────────────────────────────────────────────────────────────────────────
describe("mergePageBlocks", () => {
  const prev = "[Pagina 1]\naaa\n\n[Pagina 3]\nccc\n\n[Pagina 4 (OCR)]\nddd";
  it("inserisce al posto giusto e sostituisce un blocco esistente (anche il ripiego del testo digitale)", () => {
    const merged = mergePageBlocks(prev, new Map([[2, "[Pagina 2 (OCR)]\nbbb"], [3, "[Pagina 3 (OCR)]\nCCC"]]));
    expect(merged).toBe("[Pagina 1]\naaa\n\n[Pagina 2 (OCR)]\nbbb\n\n[Pagina 3 (OCR)]\nCCC\n\n[Pagina 4 (OCR)]\nddd");
  });
  it("in coda, in testa e su testo vuoto", () => {
    expect(mergePageBlocks(prev, new Map([[5, "[Pagina 5 (OCR)]\neee"]])).endsWith("[Pagina 5 (OCR)]\neee")).toBe(true);
    expect(mergePageBlocks("", new Map([[1, "[Pagina 1 (OCR)]\nx"]]))).toBe("[Pagina 1 (OCR)]\nx");
    expect(mergePageBlocks("[Pagina 2]\nbb", new Map([[1, "[Pagina 1 (OCR)]\naa"]]))).toBe("[Pagina 1 (OCR)]\naa\n\n[Pagina 2]\nbb");
  });
  it("un testo che contiene a capo doppi dentro una pagina non viene spezzato", () => {
    const text = "[Pagina 1]\nriga\n\nseconda riga della stessa pagina\n\n[Pagina 2]\nbb";
    expect(mergePageBlocks(text, new Map())).toBe(text);
  });
});

// Modello dell'OCR: nelle riletture chieste dal fisioterapista si può usare un modello più capace (provato il 19/10/2026); il caricamento normale non cambia.
describe("modello dell'OCR (riletture)", () => {
  const ocrModels = () =>
    fake.client.functions.invoke.mock.calls.filter(([, { body }]: any) => String(body.contents.parts[0].text).startsWith("Trascrivi")).map(([, { body }]: any) => body.model);
  const nonOcrModels = () =>
    fake.client.functions.invoke.mock.calls.filter(([, { body }]: any) => !String(body.contents.parts[0].text).startsWith("Trascrivi")).map(([, { body }]: any) => body.model);

  it("senza opzione: l'OCR usa il modello di sempre (MODEL_PDF_IMAGE)", async () => {
    pdf.expandPdfPages.mockResolvedValue([imagePage(1), imagePage(2)]);
    await analyzeDocuments([file("Scan.pdf", "application/pdf", "pdf")], "");
    expect(ocrModels()).toEqual([MODEL_PDF_IMAGE, MODEL_PDF_IMAGE]);
  });

  it("con ocrModel: TUTTE le trascrizioni lo usano, mentre classificazione ed estrazione restano sul modello di testo", async () => {
    pdf.expandPdfPages.mockResolvedValue([imagePage(1), imagePage(2), textPage(3, LONG_TEXT)]);
    await analyzeDocuments([file("Misto.pdf", "application/pdf", "pdf")], "", { ocrModel: "gemini-3.8-flash" });
    expect(ocrModels()).toEqual(["gemini-3.8-flash", "gemini-3.8-flash"]);
    expect(new Set(nonOcrModels())).toEqual(new Set([MODEL_PDF_TEXT]));
  });

  it("anche la foto singola (documento immagine) usa il modello indicato", async () => {
    await analyzeDocuments([file("Foto.png", "image/png", "img", { data: "QUJD" })], "", { ocrModel: "gemini-3.8-flash" });
    expect(ocrModels()).toEqual(["gemini-3.8-flash"]);
  });

  it("«guardando le pagine»: l'estrazione con le immagini allegate usa il modello indicato; senza opzione o senza immagini, quello di testo", async () => {
    const TXT = (n: number) => `Contenuto clinico della pagina ${n}: valori e note del referto, abbastanza testo per non essere una pagina vuota. `.repeat(3);
    pdf.expandPdfPages.mockResolvedValue(textPages(TXT(1), TXT(2)));
    const extractModels = () => fake.client.functions.invoke.mock.calls.filter(([, { body }]: any) => body.config?.responseMimeType === "application/json" && body.contents.parts.some((p: any) => p.inlineData)).map(([, { body }]: any) => body.model);
    await analyzeDocuments([file("Doc.pdf", "application/pdf", "pdf")], "", { getImagePages: () => "all", ocrModel: "gemini-3.8-flash" });
    expect(extractModels()).toEqual(["gemini-3.8-flash"]);
    fake.client.functions.invoke.mockClear();
    await analyzeDocuments([file("Doc.pdf", "application/pdf", "pdf")], "", { getImagePages: () => "all" });
    expect(extractModels()).toEqual([MODEL_PDF_TEXT]);
    fake.client.functions.invoke.mockClear();
    await analyzeDocuments([file("Doc.pdf", "application/pdf", "pdf")], "", { ocrModel: "gemini-3.8-flash" });
    expect(extractModels()).toEqual([]);
  });

  it("rereadPages: le pagine mancanti si rileggono con il modello indicato; senza opzione, quello di sempre", async () => {
    const f = file("Misto.pdf", "application/pdf", "pdf");
    const previous = { text: "[Pagina 1]\nuno", extraction: { pagesTotal: 3, textPages: 1, ocrPages: 0, failedPages: [2, 3], skippedPages: [] } };
    pdf.expandPdfPages.mockImplementation(async (_b: string, o?: { onlyPages?: number[] }) => (o?.onlyPages ?? []).map((n) => imagePage(n)));
    await rereadPages(f, previous, { ocrModel: "gemini-3.8-flash" });
    expect(ocrModels()).toEqual(["gemini-3.8-flash", "gemini-3.8-flash"]);
    fake.client.functions.invoke.mockClear();
    await rereadPages(f, previous, {});
    expect(ocrModels()).toEqual([MODEL_PDF_IMAGE, MODEL_PDF_IMAGE]);
  });
});

describe("rereadPages (T5.7)", () => {
  const f = file("Misto.pdf", "application/pdf", "pdf");
  const prev = (failed: number[], skipped: number[] = []) => ({
    text: "[Pagina 1]\nuno\n\n[Pagina 4]\nquattro",
    extraction: { pagesTotal: 5, textPages: 2, ocrPages: 0, failedPages: failed, skippedPages: skipped },
  });
  const image = (n: number) => ({ pageNum: n, mode: "image", inlineData: { mimeType: "image/jpeg", data: `P${n}` } });
  const asked = () => (pdf.expandPdfPages.mock.calls.at(-1) as unknown as [string, { onlyPages: number[] }])[1].onlyPages;
  // di default le pagine richieste sono scansioni da leggere con OCR
  beforeEach(() => {
    pdf.expandPdfPages.mockImplementation(async (_b64: string, opts?: { onlyPages?: number[] }) => (opts?.onlyPages ?? []).map(image));
  });

  it("rilegge SOLO le pagine mancanti (fallite + saltate), le inserisce al loro posto e aggiorna il rapporto", async () => {
    const progress: number[][] = [];
    const r = await rereadPages(f, prev([2, 3], [5]), { onProgress: (d, t) => progress.push([d, t]) });
    expect(asked()).toEqual([2, 3, 5]);
    expect(r.text).toBe("[Pagina 1]\nuno\n\n[Pagina 2 (OCR)]\ntesto OCR pagina 1\n\n[Pagina 3 (OCR)]\ntesto OCR pagina 2\n\n[Pagina 4]\nquattro\n\n[Pagina 5 (OCR)]\ntesto OCR pagina 3");
    expect(r.extraction).toEqual({ pagesTotal: 5, textPages: 2, ocrPages: 3, failedPages: [], skippedPages: [] });
    expect(progress.at(-1)).toEqual([3, 3]);
  });

  it("le pagine con testo digitale leggibile NON vanno in OCR: si usa il testo (gratis)", async () => {
    pdf.expandPdfPages.mockImplementation(async () => [{ pageNum: 2, mode: "text", text: "testo digitale due" }, image(3)]);
    const before = fake.client.functions.invoke.mock.calls.length;
    const r = await rereadPages(f, prev([2, 3]));
    expect(fake.client.functions.invoke.mock.calls.length - before).toBe(1); // una sola chiamata OCR (pagina 3)
    expect(r.text).toContain("[Pagina 2]\ntesto digitale due");
    expect(r.text).toContain("[Pagina 3 (OCR)]");
    expect(r.extraction).toMatchObject({ textPages: 3, ocrPages: 1, failedPages: [], skippedPages: [] });
  });

  it("una pagina che fallisce ancora resta tra le non lette; le altre sono recuperate", async () => {
    let n = 0;
    reply.ocr = () => {
      if (++n === 1) throw new Error("ocr non disponibile");
      return "ok";
    };
    const r = await rereadPages(f, prev([2, 3]));
    expect(r.extraction).toMatchObject({ ocrPages: 1, failedPages: [2], skippedPages: [] });
    expect(r.text).toContain("[Pagina 3 (OCR)]\nok");
    expect(r.text).not.toContain("[Pagina 2");
  });

  it("crediti esauriti: ci si ferma, le pagine non tentate restano «saltate» e il motivo è riportato", async () => {
    fake.client.functions.invoke.mockImplementation(async () => ({ data: null, error: { message: "x", context: { status: 402 } } }));
    pdf.expandPdfPages.mockImplementation(async (_b64: string, opts?: { onlyPages?: number[] }) => (opts?.onlyPages ?? []).map(image));
    const r = await rereadPages(f, { text: "", extraction: { pagesTotal: 8, textPages: 0, ocrPages: 0, failedPages: [2, 3, 4, 5, 6], skippedPages: [] } });
    expect(r.failure).toBe("crediti AI esauriti");
    expect(r.extraction.ocrPages).toBe(0);
    expect(r.extraction.failedPages).toEqual([2, 3, 4]); // il primo batch (3 pagine) è stato tentato
    expect(r.extraction.skippedPages).toEqual([5, 6]); // le altre no
  });

  it("nessuna pagina mancante: nessuna chiamata, testo invariato", async () => {
    const before = fake.client.functions.invoke.mock.calls.length;
    const p = prev([]);
    const r = await rereadPages(f, p);
    expect(r).toEqual({ text: p.text, extraction: p.extraction });
    expect(fake.client.functions.invoke.mock.calls.length).toBe(before);
  });

  it("pagine fuori dal documento (rapporto incoerente) ignorate", async () => {
    const r = await rereadPages(f, prev([2, 99]));
    expect(asked()).toEqual([2]);
    expect(r.extraction.failedPages).toEqual([]);
  });

  it("molte pagine da leggere con OCR (> 20): una sola conferma; rifiutata = nessun OCR e nulla cambia", async () => {
    const many = Array.from({ length: 25 }, (_, i) => i + 2);
    const p = { text: "", extraction: { pagesTotal: 30, textPages: 3, ocrPages: 2, failedPages: [], skippedPages: many } };
    const confirm = vi.fn(async (_info: unknown) => false);
    const before = fake.client.functions.invoke.mock.calls.length;
    const r = await rereadPages(f, p, { confirm });
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ totalPages: 30, ocrPages: 25, firstPages: 20 }));
    expect(r).toEqual({ text: "", extraction: p.extraction });
    expect(fake.client.functions.invoke.mock.calls.length).toBe(before);
    const accepted = await rereadPages(f, p, { confirm: async () => true });
    expect(accepted.extraction.ocrPages).toBe(2 + 25);
  });

  it("un marcatore di pagina scritto DENTRO il contenuto di una pagina non altera la scomposizione né fa perdere testo", async () => {
    // pagina 1 letta con OCR: il referto cita «[Pagina 2]»; la vera pagina 2 manca e viene riletta
    pdf.expandPdfPages.mockResolvedValue([1, 2].map(image));
    let n = 0;
    reply.ocr = () => (++n === 1 ? "Vedi esami\n\n[Pagina 2]\ncitati nel referto" : "ocr");
    const onFullText = vi.fn();
    const [first] = await analyzeDocuments([file("Scan.pdf", "application/pdf", "pdf")], "", { onFullText });
    expect(first.extraction?.ocrPages).toBe(2);
    const full: string = onFullText.mock.calls[0][1];
    expect(full.match(/\[Pagina 2/g)).toHaveLength(1); // un solo marcatore vero per la pagina 2
    expect(full).toContain("[ Pagina 2]\ncitati nel referto"); // il contenuto è conservato, solo neutralizzato
    // rilettura di una pagina mancante: il testo citato della pagina 1 resta
    pdf.expandPdfPages.mockImplementation(async (_b64: string, opts?: { onlyPages?: number[] }) => (opts?.onlyPages ?? []).map(image));
    const merged = await rereadPages(f, {
      text: "[Pagina 1 (OCR)]\nVedi esami\n\n[ Pagina 2]\ncitati nel referto",
      extraction: { pagesTotal: 2, textPages: 0, ocrPages: 1, failedPages: [2], skippedPages: [] },
    });
    expect(merged.text).toBe("[Pagina 1 (OCR)]\nVedi esami\n\n[ Pagina 2]\ncitati nel referto\n\n[Pagina 2 (OCR)]\nocr");
  });

  it("immagine singola: ritrascrive la pagina 1", async () => {
    const img = file("Foto.png", "image/png", "png");
    const r = await rereadPages(img, { text: "", extraction: { pagesTotal: 1, textPages: 0, ocrPages: 0, failedPages: [1], skippedPages: [] } });
    expect(r.text).toBe("[Pagina 1 (OCR)]\ntesto OCR pagina 1");
    expect(r.extraction).toMatchObject({ ocrPages: 1, failedPages: [] });
  });

  it("l'analisi sul testo completato conserva il rapporto aggiornato (getCachedText + getCachedExtraction)", async () => {
    const r = await rereadPages(f, prev([2]));
    const [a] = await analyzeDocuments([f], "", { getCachedText: async () => r.text, getCachedExtraction: () => r.extraction });
    expect(a.extraction).toEqual(r.extraction);
    expect(a.extractedText).toContain("[Pagina 2 (OCR)]");
  });
});

describe("splitIntoGroups (T5.8)", () => {
  const page = (n: number, len: number) => `[Pagina ${n}]\n${"x".repeat(len)}`;
  it("testo corto: un solo gruppo, invariato", () => {
    expect(splitIntoGroups("breve", 100)).toEqual({ groups: ["breve"] });
  });
  it("accumula pagine intere fino al tetto e non ne perde", () => {
    const text = [1, 2, 3, 4, 5].map((n) => page(n, 40)).join("\n\n"); // 5 pagine da ~50 caratteri
    const { groups, truncatedAtChar } = splitIntoGroups(text, 120);
    expect(truncatedAtChar).toBeUndefined();
    expect(groups.every((g) => g.length <= 120)).toBe(true);
    expect(groups.join("\n\n")).toBe(text); // ricomponendo si riottiene l'originale
    expect(groups.length).toBeGreaterThan(1);
    for (const g of groups) expect(g.startsWith("[Pagina")).toBe(true); // nessuna pagina spezzata a metà
  });
  it("una pagina più lunga del tetto si divide a fine riga, senza perdere nulla; ogni continuazione ripete il marcatore della pagina", () => {
    const rows = Array.from({ length: 50 }, (_, i) => `riga ${i}`);
    const longPage = `[Pagina 1]\n${rows.join("\n")}`;
    const { groups } = splitIntoGroups(longPage, 100);
    expect(groups.length).toBeGreaterThan(1);
    expect(groups.every((g) => g.length <= 100)).toBe(true);
    expect(groups.every((g) => g.startsWith("[Pagina 1]\n"))).toBe(true);
    const recomposed = groups.map((g) => g.replace(/^\[Pagina 1\]\n/, "")).join("\n");
    expect(recomposed.split("\n")).toEqual(rows); // nessuna riga persa né duplicata
  });
  it("una riga unica enorme viene tagliata al tetto (nulla perso)", () => {
    const { groups } = splitIntoGroups("y".repeat(250), 100);
    expect(groups.map((g) => g.length)).toEqual([100, 100, 50]);
  });
  it("oltre il massimo di gruppi: il resto è escluso e truncatedAtChar dice quanto è incluso", () => {
    const text = Array.from({ length: 10 }, (_, i) => page(i + 1, 40)).join("\n\n");
    const r = splitIntoGroups(text, 60, 3);
    expect(r.groups).toHaveLength(3);
    expect(r.truncatedAtChar).toBe(r.groups.reduce((n, g) => n + g.length, 0));
  });
});

describe("Risposta di estrazione troncata o malformata (prova reale con Gemini, 14/10/2026)", () => {
  const item = (n: number) => `{"category":"Terapie","value":"Farmaco ${n} 10 mg","source":"p1"}`;

  it("risposta valida (anche in blocco ```json): invariata", () => {
    expect(parseExtractionResponse('```json\n{"summary":"ok","data":[]}\n```')).toEqual({ summary: "ok", data: [] });
  });

  it("risposta che non è JSON (il modello ha ignorato il formato): come prima, un riassunto senza parametri", () => {
    expect(parseExtractionResponse("Il documento è un referto.")).toEqual({ summary: "Il documento è un referto.", data: [] });
  });

  it("JSON troncato a metà di un elemento: si recuperano gli elementi COMPLETI e si dichiara che altri possono mancare", () => {
    const cut = `{"summary":"Terapia","data":[${item(1)},${item(2)},{"category":"Terapie","value":"Farma`;
    const r = parseExtractionResponse(cut);
    expect(r.data!.map((d) => d.value)).toEqual(["Farmaco 1 10 mg", "Farmaco 2 10 mg"]);
    expect(r.summary).toContain("Terapia");
    expect(r.summary).toContain("troncata");
  });

  it("troncato prima della sintesi (la chiave `data` viene per prima): elementi recuperati e avviso, mai la risposta grezza come sintesi", () => {
    const r = parseExtractionResponse(`{"data":[${item(1)},${item(2)},{"category":"Te`);
    expect(r.data).toHaveLength(2);
    expect(r.summary).toMatch(/^\[Attenzione/);
    expect(r.summary).not.toContain("{");
  });

  it("JSON irrecuperabile → errore (il documento risulta «non letto» e si può ri-analizzare), non una sintesi di spazzatura", () => {
    expect(() => parseExtractionResponse('{"data":[{"category":"Te')).toThrow(/non interpretabile/);
  });

  it("nell'analisi: risposta troncata → parametri completi conservati + avviso nella sintesi", async () => {
    pdf.expandPdfPages.mockResolvedValue(textPages("Terapia farmacologica del paziente, " + "x".repeat(60)));
    reply.extract = `{"data":[${item(1)},${item(2)},{"category":"Te`;
    const [r] = await analyzeDocuments([file("Scheda.pdf", "application/pdf", "pdf")], "");
    expect(r.hasError).toBeFalsy();
    expect(r.data.map((d) => d.value)).toEqual(["Farmaco 1 10 mg", "Farmaco 2 10 mg"]);
    expect(r.summary).toContain("troncata");
  });

  it("nell'analisi: JSON irrecuperabile → documento in errore, mai una sintesi con JSON grezzo", async () => {
    pdf.expandPdfPages.mockResolvedValue(textPages("Terapia farmacologica del paziente, " + "x".repeat(60)));
    reply.extract = '{"data":[{"category":"Te';
    const [r] = await analyzeDocuments([file("Scheda.pdf", "application/pdf", "pdf")], "");
    expect(r.hasError).toBe(true);
    expect(r.summary).not.toContain('{"data"');
  });

  it("l'estrazione chiede un tetto di risposta alto (32768 token): la scheda lunga non si tronca più al limite predefinito", async () => {
    pdf.expandPdfPages.mockResolvedValue(textPages("Terapia farmacologica del paziente, " + "x".repeat(60)));
    await analyzeDocuments([file("Scheda.pdf", "application/pdf", "pdf")], "");
    expect(extractCalls[0].config.maxOutputTokens).toBe(32768);
  });
});

describe("Prompt di estrazione: terapie, esami e parametri vitali una voce ciascuno (decisione della responsabile, 15/10/2026)", () => {
  it("le terapie vanno in una voce per farmaco; le regole di sintesi per gli altri dati restano", async () => {
    await analyzeDocuments([file("Scheda.txt", "text/plain", "Terapia: lercanidipina 10 mg, allopurinolo 300 mg")], "");
    const p = promptText();
    expect(p).toContain("ECCEZIONE alla sintesi per TERAPIE, ESAMI e PARAMETRI VITALI: una voce per OGNI farmaco");
    expect(p).toContain("un pannello di laboratorio resta UNA voce con i suoi valori");
    expect(p).toContain("una per OGNI rilevazione di parametri vitali");
    expect(p).toContain("RAGGRUPPA i valori correlati in un'unica voce"); // il resto della regola di sintesi non cambia
    expect(p).toContain("per una cartella complessa al massimo ~15-20");
  });

  it("valori COMPLETI degli esami e dei parametri vitali: normali compresi, niente frasi al posto dei numeri (decisione della responsabile, 18/10/2026)", async () => {
    await analyzeDocuments([file("Emocromo.txt", "text/plain", "WBC 7.1; MCV 90; MPV 8.0")], "");
    const p = promptText();
    expect(p).toContain("VALORI COMPLETI DI ESAMI E PARAMETRI VITALI");
    expect(p).toContain("riporta TUTTI i valori presenti nel documento, NORMALI COMPRESI");
    expect(p).toContain("NON omettere un valore perché è normale");
    expect(p).toContain("«altri parametri nei limiti»");
    // le vecchie istruzioni che inducevano l'omissione non ci sono più
    expect(p).not.toContain("valori normali ridondanti");
    expect(p).not.toContain("evidenziando solo i valori alterati");
    expect(p).not.toContain("con i valori chiave insieme");
  });
});

// Nome del paziente: dal testo inviato all'AI sparisce (diventa «[PAZIENTE]») e nella risposta il segnaposto torna il nome vero.
describe("mascheramento del nome del paziente", () => {
  const sentBodies = () => JSON.stringify(fake.client.functions.invoke.mock.calls.map(([, { body }]: any) => body));
  const CSV = "Paziente: Mario Rossi\nEmocromo: Hb 10 g/dL, globuli rossi 4,1\nMario riferisce astenia";

  it("classificazione ed estrazione non ricevono il nome; i dati tornano col nome vero e «globuli rossi» resta", async () => {
    reply.extract = { data: [{ category: "Anagrafica", value: "[PAZIENTE]", source: "p1" }, { category: "Esami", value: "globuli rossi 4,1", source: "p1" }], documentDate: null, esito: null, summary: "[PAZIENTE] ha anemia lieve" };
    const [r] = await analyzeDocuments([file("Esami.csv", "text/csv", CSV)], "", { nameMask: createNameMask("Mario Rossi") });
    const sent = sentBodies();
    expect(sent).not.toContain("Mario");
    expect(sent).not.toContain("Rossi");
    expect(sent).toContain("Paziente: [PAZIENTE]");
    expect(sent).toContain("globuli rossi 4,1");
    expect(r.summary).toBe("Mario Rossi ha anemia lieve");
    expect(r.data.map((d) => d.value)).toEqual(["Mario Rossi", "globuli rossi 4,1"]);
    expect(r.extractedText).toContain("Mario Rossi"); // ciò che si salva in locale resta com'era
  });

  it("senza maschera (nome non scritto o di comodo) il testo parte com'è: nessun cambio di comportamento", async () => {
    await analyzeDocuments([file("Esami.csv", "text/csv", CSV)], "", { nameMask: createNameMask("Paziente 1") });
    expect(sentBodies()).toContain("Mario Rossi");
  });

  it("documento lungo: anche la sintesi finale (le sintesi parziali hanno il nome vero) esce mascherata", async () => {
    pdf.expandPdfPages.mockResolvedValue(textPages(...Array.from({ length: 60 }, (_, i) => `p${i + 1} ${"Mario Rossi non presenta novità. ".repeat(90)}`.slice(0, 3000))));
    reply.extractSeq = [
      { data: [], documentDate: null, esito: null, summary: "Mario Rossi: parte uno" },
      { data: [], documentDate: null, esito: null, summary: "Rossi Mario: parte due" },
    ];
    reply.extract = { data: [], documentDate: null, esito: null, summary: "" };
    reply.consolidate = "Il decorso di [PAZIENTE] è stabile";
    const [r] = await analyzeDocuments([file("Lungo.pdf", "application/pdf", "pdf")], "", { nameMask: createNameMask("Mario Rossi") });
    expect(consolidateCalls).toHaveLength(1);
    expect(consolidateCalls[0]).not.toMatch(/Mario|Rossi/);
    expect(consolidateCalls[0]).toContain("Gruppo 1: [PAZIENTE]: parte uno");
    expect(sentBodies()).not.toMatch(/Mario|Rossi/);
    expect(r.summary).toBe("Il decorso di Mario Rossi è stabile");
  });

  it("le immagini delle pagine NON si toccano (limite dichiarato: il filtro lavora sul testo)", async () => {
    pdf.expandPdfPages.mockResolvedValue([imagePage(1)]);
    await analyzeDocuments([file("Scan.pdf", "application/pdf", "pdf")], "", { nameMask: createNameMask("Mario Rossi") });
    const ocr = fake.client.functions.invoke.mock.calls.map(([, { body }]: any) => body).find((b: any) => String(b.contents.parts[0].text).startsWith("Trascrivi"));
    expect(ocr.contents.parts[1].inlineData).toEqual(expect.objectContaining({ mimeType: expect.any(String), data: expect.any(String) }));
  });
});
