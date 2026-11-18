import { describe, it, expect, vi, beforeEach } from "vitest";

// pdf.js non gira in jsdom: si simula il documento (pagine con testo, operator list e rendering) per provare il VERO gate di
// expandPdfPages (testo / immagine / scansione con timbro).
const pdfjs = vi.hoisted(() => ({ pages: [] as any[], total: undefined as number | undefined, failGetPage: false, rejectDoc: false, destroy: vi.fn(async () => {}) }));
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  version: "test",
  OPS: { save: 1, restore: 2, transform: 3, paintImageXObject: 4, paintInlineImageXObject: 5, paintImageMaskXObject: 6 },
  getDocument: () => ({
    promise: pdfjs.rejectDoc ? Promise.reject(new Error("PDF corrotto")) : Promise.resolve({
      numPages: pdfjs.total ?? pdfjs.pages.length,
      getPage: async (n: number) => {
        if (pdfjs.failGetPage) throw new Error("pagina illeggibile");
        return pdfjs.pages[(n - 1) % pdfjs.pages.length];
      },
    }),
    destroy: pdfjs.destroy,
  }),
}));
import {
  looksLikeSusceptibilityTable,
  looksLikeCheckboxForm,
  looksLikeCipheredText,
  hasFullPageImage,
  expandPdfPages,
  reconstructPageText,
  renderPagesAsJpeg,
  PDF_DEFAULTS,
} from "./pdfPreprocess";

describe("looksLikeSusceptibilityTable", () => {
  it("vuoto → false", () => {
    expect(looksLikeSusceptibilityTable("")).toBe(false);
  });

  it("titolo + legenda R/S", () => {
    expect(looksLikeSusceptibilityTable("ANTIBIOGRAMMA\nR: Resistente I: Intermedio S: Sensibile")).toBe(true);
  });

  it("righe incolonnate NOME  sigla con sigle diverse, senza titolo", () => {
    const t = "AMPICILLINA   S\nVANCOMICINA   R\nGENTAMICINA   I";
    expect(looksLikeSusceptibilityTable(t)).toBe(true);
  });

  it("tutte le sigle uguali: riconosciuto dai nomi dei farmaci", () => {
    const t = "AMPICILLINA   S\nVANCOMICINA   S\nLINEZOLID   S";
    expect(looksLikeSusceptibilityTable(t)).toBe(true);
  });

  it("falso positivo evitato: tre righe 'ALLEGATO I' non sono un antibiogramma", () => {
    expect(looksLikeSusceptibilityTable("ALLEGATO I\nSEZIONE I\nCAPITOLO I")).toBe(false);
  });

  // Regressione issue #6 (#18): pdf.js consegna la pagina su UNA riga sola.
  it("griglia appiattita su riga unica (pagina di continuazione, senza titolo né legenda)", () => {
    const t = "Enterococcus faecalis AMPICILLINA S 2 CEFTAZIDIME I 4 PIPERACILLINA-TAZOBACTAM S 8 VANCOMICINA R 32";
    expect(looksLikeSusceptibilityTable(t)).toBe(true);
  });

  it("griglia appiattita su righe separate (OCR)", () => {
    expect(looksLikeSusceptibilityTable("Ampicillina\nS\nCeftazidime\nI\nVancomicina\nR\n")).toBe(true);
  });

  // Regressione issue #6 (#19): la sigla deve essere maiuscola.
  it("prosa con l'articolo 'i' dopo i farmaci NON è un antibiogramma", () => {
    const t = "Si consiglia ciprofloxacina i controlli, poi amoxicillina i prelievi e gentamicina i dosaggi.";
    expect(looksLikeSusceptibilityTable(t)).toBe(false);
  });

  it("referto di routine senza farmaci → false", () => {
    expect(looksLikeSusceptibilityTable("Emocromo completo. Emoglobina 13.5 g/dL. Valori nella norma.")).toBe(false);
  });
});

describe("looksLikeCheckboxForm", () => {
  it("glifi checkbox + coppie SI/NO", () => {
    expect(looksLikeCheckboxForm("Allergie SI ☐ NO ☑\nFumatore SI ☑ NO ☐")).toBe(true);
  });

  it("prosa normale → false", () => {
    expect(looksLikeCheckboxForm("Il paziente riferisce dolore addominale da tre giorni.")).toBe(false);
    expect(looksLikeCheckboxForm("")).toBe(false);
  });
});

describe("looksLikeCipheredText", () => {
  it("testo italiano sano → false", () => {
    const t = "Il paziente presenta una lieve anemia e viene indicato un controllo ematico. ".repeat(5);
    expect(looksLikeCipheredText(t)).toBe(false);
  });

  it("font rimappato (poche vocali) → true", () => {
    const t = "$03,&,//,1$ BCDFG HJKLM NPQRST VWXZ ".repeat(12);
    expect(looksLikeCipheredText(t)).toBe(true);
  });

  it("troppo poco testo per giudicare → false", () => {
    expect(looksLikeCipheredText("BCDFG")).toBe(false);
  });
});

describe("hasFullPageImage (T5.6: scansione con testo sovrapposto)", () => {
  const OPS = { save: 1, restore: 2, transform: 3, paintImageXObject: 4, paintInlineImageXObject: 5, paintImageMaskXObject: 6 };
  const W = 595;
  const H = 842;
  const V: [number, number, number, number] = [0, 0, W, H];
  /** Operator list sintetica: [codice, argomenti]. */
  const ol = (...ops: Array<[number, number[]?]>) => ({ fnArray: ops.map((o) => o[0]), argsArray: ops.map((o) => o[1] ?? []) });

  it("un'immagine grande quanto la pagina → true", () => {
    expect(hasFullPageImage(ol([OPS.save], [OPS.transform, [W, 0, 0, H, 0, 0]], [OPS.paintImageXObject], [OPS.restore]), OPS, V)).toBe(true);
  });

  it("un logo piccolo → false", () => {
    expect(hasFullPageImage(ol([OPS.save], [OPS.transform, [60, 0, 0, 40, 20, 780]], [OPS.paintImageXObject], [OPS.restore]), OPS, V)).toBe(false);
  });

  it("quasi a pagina piena (≥ 60% dell'area) → true; sotto → false", () => {
    expect(hasFullPageImage(ol([OPS.transform, [W * 0.8, 0, 0, H * 0.8, 10, 10]], [OPS.paintImageXObject]), OPS, V)).toBe(true); // 64%
    expect(hasFullPageImage(ol([OPS.transform, [W * 0.7, 0, 0, H * 0.7, 10, 10]], [OPS.paintImageXObject]), OPS, V)).toBe(false); // 49%
  });

  it("segue le trasformazioni annidate e save/restore", () => {
    // scala 0.5 poi 2 → 1: la pagina intera; l'immagine disegnata dopo il restore usa la matrice precedente (identità: 1×1 → piccola)
    const nested = ol([OPS.save], [OPS.transform, [0.5, 0, 0, 0.5, 0, 0]], [OPS.transform, [2 * W, 0, 0, 2 * H, 0, 0]], [OPS.paintImageXObject], [OPS.restore]);
    expect(hasFullPageImage(nested, OPS, V)).toBe(true);
    const afterRestore = ol([OPS.save], [OPS.transform, [W, 0, 0, H, 0, 0]], [OPS.restore], [OPS.paintImageXObject]);
    expect(hasFullPageImage(afterRestore, OPS, V)).toBe(false);
  });

  it("riconosce anche immagini inline e maschere; la rotazione non cambia l'area", () => {
    expect(hasFullPageImage(ol([OPS.transform, [W, 0, 0, H, 0, 0]], [OPS.paintInlineImageXObject]), OPS, V)).toBe(true);
    expect(hasFullPageImage(ol([OPS.transform, [W, 0, 0, H, 0, 0]], [OPS.paintImageMaskXObject]), OPS, V)).toBe(true);
    expect(hasFullPageImage(ol([OPS.transform, [0, W, -H, 0, H, 0]], [OPS.paintImageXObject]), OPS, V)).toBe(true);
  });

  it("trasformazione obliqua: conta l'area vera, non il prodotto delle lunghezze (falso positivo evitato)", () => {
    expect(hasFullPageImage(ol([OPS.transform, [W, 0, W, 1, 0, 0]], [OPS.paintImageXObject]), OPS, V)).toBe(false); // area ≈ 595, 0,1% della pagina
  });

  it("immagine fuori pagina o solo in parte: conta soltanto la parte dentro", () => {
    expect(hasFullPageImage(ol([OPS.transform, [W, 0, 0, H, 10000, 10000]], [OPS.paintImageXObject]), OPS, V)).toBe(false);
    expect(hasFullPageImage(ol([OPS.transform, [W, 0, 0, H, W / 2, 0]], [OPS.paintImageXObject]), OPS, V)).toBe(false); // metà fuori: 50%
    expect(hasFullPageImage(ol([OPS.transform, [W, 0, 0, H, -W * 0.2, 0]], [OPS.paintImageXObject]), OPS, V)).toBe(true); // 80% dentro
  });

  it("pagina con origine non nulla (view)", () => {
    expect(hasFullPageImage(ol([OPS.transform, [W, 0, 0, H, 100, 50]], [OPS.paintImageXObject]), OPS, [100, 50, 100 + W, 50 + H])).toBe(true);
  });

  it("nessuna immagine, pagina senza area, argomenti malformati → false (nel dubbio si resta sul testo digitale)", () => {
    expect(hasFullPageImage(ol([OPS.save], [OPS.restore]), OPS, V)).toBe(false);
    expect(hasFullPageImage(ol([OPS.transform, [W, 0, 0, H, 0, 0]], [OPS.paintImageXObject]), OPS, [0, 0, 0, 0])).toBe(false);
    expect(hasFullPageImage(ol([OPS.transform, [1, 2]], [OPS.paintImageXObject]), OPS, V)).toBe(false);
  });
});

describe("expandPdfPages — gate per pagina (T5.6, pdf.js simulato)", () => {
  const FULL = { fnArray: [3, 4], argsArray: [[595, 0, 0, 842, 0, 0], []] }; // una immagine a piena pagina
  const LOGO = { fnArray: [3, 4], argsArray: [[50, 0, 0, 40, 10, 10], []] };
  const NONE = { fnArray: [] as number[], argsArray: [] as any[] };
  const dense = "Il paziente non presenta alcuna novità clinica e i valori sono nella norma. ".repeat(6); // > 200 caratteri
  const page = (text: string, opList = NONE) => ({
    view: [0, 0, 595, 842],
    getTextContent: async () => ({ items: text ? [{ str: text }] : [] }),
    getOperatorList: vi.fn(async () => opList),
    getViewport: () => ({ width: 10, height: 10 }),
    render: () => ({ promise: Promise.resolve() }),
  });
  const run = () => expandPdfPages(btoa("pdf"));

  beforeEach(() => {
    HTMLCanvasElement.prototype.getContext = (() => ({})) as never;
    HTMLCanvasElement.prototype.toDataURL = (() => "data:image/jpeg;base64,QUJD") as never;
  });

  it("pagina di testo vero → testo, senza nemmeno leggere l'operator list", async () => {
    const p = page(dense, FULL);
    pdfjs.pages = [p];
    const [a] = await run();
    expect(a).toMatchObject({ pageNum: 1, mode: "text" });
    expect(p.getOperatorList).not.toHaveBeenCalled();
  });

  it("poco testo + immagine a piena pagina (timbro/firma su una scansione) → immagine, col testo digitale come ripiego", async () => {
    const stamp = "Firmato digitalmente da Rossi Mario il 12/03/2026 alle ore 10:30:00";
    pdfjs.pages = [page(stamp, FULL)];
    const [a] = await run();
    expect(a).toMatchObject({ mode: "image", overlayText: stamp, inlineData: { mimeType: "image/jpeg", data: "QUJD" } });
  });

  it("poco testo con logo piccolo → resta testo", async () => {
    pdfjs.pages = [page("Referto del laboratorio analisi, esito: tutti i valori entro i limiti di riferimento.", LOGO)];
    expect((await run())[0].mode).toBe("text");
  });

  it("sotto 40 caratteri → immagine, e il testo digitale resta come ripiego (anche senza immagine a piena pagina)", async () => {
    pdfjs.pages = [page("Firmato da Mario", FULL), page("Pag. 3 di 9", NONE), page("", NONE)];
    const out = await run();
    expect(out.map((a) => a.mode)).toEqual(["image", "image", "image"]);
    expect(out.map((a) => a.overlayText)).toEqual(["Firmato da Mario", "Pag. 3 di 9", undefined]);
  });

  it("testo cifrato → immagine, senza ripiego (sarebbe spazzatura)", async () => {
    pdfjs.pages = [page("$03,&,//,1$ BCDFG HJKLM NPQRST ".repeat(20))];
    const [a] = await run();
    expect(a.mode).toBe("image");
    expect(a.overlayText).toBeUndefined();
  });

  it("rendering fallito: si tiene il testo digitale se c'è, altrimenti il segnaposto", async () => {
    HTMLCanvasElement.prototype.toDataURL = (() => {
      throw new Error("canvas");
    }) as never;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    pdfjs.pages = [page("Firmato digitalmente da Rossi Mario il 12/03/2026 alle ore 10:30", FULL), page("", NONE)];
    const out = await run();
    expect(out[0]).toMatchObject({ mode: "text", text: expect.stringContaining("Firmato digitalmente") });
    expect(out[1]).toMatchObject({ mode: "text", text: expect.stringContaining("Pagina non elaborabile") });
  });

  it("operator list illeggibile → nel dubbio resta il testo digitale", async () => {
    const p = page("Referto con testo sufficiente ma breve, valori nella norma per questo paziente.", NONE);
    p.getOperatorList = vi.fn(async () => {
      throw new Error("ops");
    });
    pdfjs.pages = [p];
    expect((await run())[0].mode).toBe("text");
  });
});

describe("T5.11 — memoria e robustezza di pdf.js", () => {
  const dense = "Il paziente non presenta alcuna novità clinica e i valori sono nella norma. ".repeat(3);
  const scan = () => ({
    view: [0, 0, 595, 842],
    getTextContent: async () => ({ items: [] }),
    getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
    getViewport: () => ({ width: 10, height: 10 }),
    render: vi.fn(() => ({ promise: Promise.resolve() })),
    cleanup: vi.fn(),
  });
  const textual = () => ({ ...scan(), getTextContent: async () => ({ items: [{ str: dense }] }) });
  beforeEach(() => {
    pdfjs.destroy.mockClear();
    pdfjs.total = undefined;
    pdfjs.failGetPage = false;
    pdfjs.rejectDoc = false;
    HTMLCanvasElement.prototype.getContext = (() => ({})) as never;
    HTMLCanvasElement.prototype.toDataURL = (() => "data:image/jpeg;base64,QUJD") as never;
  });

  it("senza rendering pigro il documento viene chiuso e ogni pagina rilasciata", async () => {
    const pages = [textual(), scan()];
    pdfjs.pages = pages;
    await expandPdfPages(btoa("pdf"));
    expect(pdfjs.destroy).toHaveBeenCalledTimes(1);
    for (const p of pages) expect(p.cleanup).toHaveBeenCalled();
  });

  it("rendering pigro: nessuna pagina viene renderizzata finché non serve; il documento resta aperto fino a release()", async () => {
    const pages = [textual(), scan(), scan()];
    pdfjs.pages = pages;
    const out = await expandPdfPages(btoa("pdf"), { lazyImages: true });
    expect(pages.every((p) => p.render.mock.calls.length === 0)).toBe(true);
    expect(out.map((a) => [a.mode, !!a.inlineData, !!a.render])).toEqual([["text", false, false], ["image", false, true], ["image", false, true]]);
    expect(pdfjs.destroy).not.toHaveBeenCalled();
    expect(await out[1].render!()).toBe("QUJD");
    expect(pages[1].render).toHaveBeenCalledTimes(1);
    await out.release!();
    expect(pdfjs.destroy).toHaveBeenCalledTimes(1);
  });

  it("errore durante la lettura: il documento viene comunque chiuso", async () => {
    pdfjs.pages = [textual()];
    pdfjs.failGetPage = true;
    await expect(expandPdfPages(btoa("pdf"))).rejects.toThrow();
    expect(pdfjs.destroy).toHaveBeenCalledTimes(1);
  });

  it("PDF corrotto (il parsing stesso fallisce): il documento viene comunque chiuso, in entrambe le funzioni", async () => {
    pdfjs.pages = [textual()];
    pdfjs.rejectDoc = true;
    await expect(expandPdfPages(btoa("pdf"))).rejects.toThrow("corrotto");
    await expect(renderPagesAsJpeg(btoa("pdf"), [1])).rejects.toThrow("corrotto");
    expect(pdfjs.destroy).toHaveBeenCalledTimes(2);
  });

  it("il canvas viene azzerato anche quando il rendering fallisce", async () => {
    const canvases: HTMLCanvasElement[] = [];
    const orig = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((t: string) => {
      const el = orig(t);
      if (t === "canvas") canvases.push(el as HTMLCanvasElement);
      return el;
    }) as never);
    HTMLCanvasElement.prototype.toDataURL = (() => {
      throw new Error("memoria");
    }) as never;
    pdfjs.pages = [scan()];
    await expandPdfPages(btoa("pdf"));
    expect(canvases).toHaveLength(1);
    expect([canvases[0].width, canvases[0].height]).toEqual([0, 0]);
    vi.restoreAllMocks();
  });

  it("troppe pagine (oltre 5000): errore chiaro prima di leggere", async () => {
    pdfjs.pages = [textual()];
    pdfjs.total = PDF_DEFAULTS.MAX_PDF_PAGES + 1;
    await expect(expandPdfPages(btoa("pdf"))).rejects.toThrow(/troppe pagine/);
    expect(pdfjs.destroy).toHaveBeenCalledTimes(1);
  });

  it("tetto di pagine: legge le prime 800 ma dichiara le pagine vere del PDF (nessun troncamento silenzioso)", async () => {
    pdfjs.pages = [textual()];
    pdfjs.total = 1000;
    const out = await expandPdfPages(btoa("pdf"));
    expect(out).toHaveLength(PDF_DEFAULTS.MAX_TOTAL_PAGES);
    expect(out.totalPages).toBe(1000);
  });

  it("file troppo grande: errore chiaro, il PDF non viene nemmeno aperto", async () => {
    const huge = "A".repeat(Math.ceil(((PDF_DEFAULTS.MAX_PDF_BYTES + 1024) * 4) / 3));
    await expect(expandPdfPages(huge)).rejects.toThrow(/troppo grande/);
    expect(pdfjs.destroy).not.toHaveBeenCalled();
  });

  it("il worker è nel bundle: nessun URL esterno", async () => {
    const { PDF_WORKER_URL } = await import("./pdfWorker");
    expect(typeof PDF_WORKER_URL).toBe("string");
    expect(PDF_WORKER_URL).not.toMatch(/unpkg|^https?:/);
  });
});

describe("T5.9 — testo per righe e colonne", () => {
  // item pdf.js: [a,b,c,d,x,y] con scrittura orizzontale a corpo `h`; `w` = larghezza del testo.
  const item = (str: string, x: number, y: number, w = str.length * 5, h = 10) => ({ str, transform: [h, 0, 0, h, x, y], width: w, height: h });

  it("righe dall'alto in basso e celle da sinistra a destra, anche se il flusso del file è in ordine sparso", () => {
    const items = [item("Dose", 200, 700), item("Farmaco", 20, 700), item("Via", 300, 700), item("Paracetamolo", 20, 680), item("1 g", 200, 680), item("EV", 300, 680)];
    expect(reconstructPageText(items)).toBe("Farmaco | Dose | Via\nParacetamolo | 1 g | EV");
  });

  it("una cella dopo uno spazio normale si unisce con uno spazio; frammenti che si toccano si ricompongono", () => {
    const items = [item("Emoglobina", 20, 700, 50), item("13,5", 74, 700, 20), item("g/", 96, 700, 10), item("dL", 106, 700, 10)];
    expect(reconstructPageText(items)).toBe("Emoglobina 13,5 g/dL");
  });

  it("piccole differenze di y (apici, pedici) restano sulla stessa riga", () => {
    expect(reconstructPageText([item("H", 20, 700, 6), item("2", 26.5, 698, 5), item("O", 31.5, 700, 6)])).toBe("H2O");
  });

  it("pagina ruotata di 90° (scheda in orizzontale): si legge come si vede, per righe e colonne", () => {
    // testo che scorre lungo +y nello spazio della pagina; vista ruotata di 90° (come pdf.js per /Rotate 90): x_vista = y, y_vista = x
    const rot = (str: string, x: number, y: number, w = str.length * 5) => ({ str, transform: [0, 10, -10, 0, x, y], width: w, height: 10 });
    const view = [0, 1, 1, 0, 0, 0];
    const items = [rot("Dose", 20, 200), rot("Farmaco", 20, 20), rot("1 g", 40, 200), rot("Paracetamolo", 40, 20)];
    expect(reconstructPageText(items, view)).toBe("Farmaco | Dose\nParacetamolo | 1 g");
  });

  it("testo davvero verticale dentro una pagina dritta: si torna alla vecchia unione, senza inventare una geometria", () => {
    const vertical = (str: string, y: number) => ({ str, transform: [0, 10, -10, 0, 50, y], width: 20, height: 10 });
    expect(reconstructPageText([vertical("uno", 10), vertical("due", 40), vertical("tre", 70)])).toBe("uno due tre");
  });

  it("niente testo → stringa vuota; item senza stringa ignorati; senza coordinate resta il testo del flusso", () => {
    expect(reconstructPageText([])).toBe("");
    expect(reconstructPageText([{ transform: [1, 0, 0, 1, 0, 0] } as never])).toBe("");
    expect(reconstructPageText([{ str: "x" } as never])).toBe("x");
  });

  describe("le euristiche reggono anche la forma con « | » (nessuna regressione su moduli e antibiogramma)", () => {
    it("antibiogramma: griglia con celle separate da « | »", () => {
      expect(looksLikeSusceptibilityTable("Enterococcus faecalis | AMPICILLINA | S | 2\nCEFTAZIDIME | I | 4\nVANCOMICINA | R | 32")).toBe(true);
      expect(looksLikeSusceptibilityTable("AMPICILLINA | S\nVANCOMICINA | S\nLINEZOLID | S")).toBe(true);
    });
    it("modulo con checkbox: etichette e SI/NO separati da « | »", () => {
      expect(looksLikeCheckboxForm("Allergie | SI ☐ | NO ☑\nFumatore | SI ☑ | NO ☐")).toBe(true);
      expect(looksLikeCheckboxForm("Anestesia Generale | X\nIntubazione Orotracheale | X\nFumatore | SI | NO")).toBe(true);
    });
    it("e i falsi positivi restano tali", () => {
      expect(looksLikeSusceptibilityTable("ALLEGATO I | SEZIONE I | CAPITOLO I")).toBe(false);
      expect(looksLikeCheckboxForm("Referto | Emoglobina | 13,5 | g/dL")).toBe(false);
    });
  });

  describe("expandPdfPages con il flag", () => {
    const mkPage = () => ({
      view: [0, 0, 595, 842],
      getTextContent: async () => ({ items: [item("Farmaco", 20, 700), item("Dose", 200, 700), item("Paracetamolo da assumere al bisogno", 20, 680, 150), item("1 g", 200, 680)] }),
      getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
      getViewport: () => ({ width: 595, height: 842, transform: [1, 0, 0, -1, 0, 842] }),
      render: () => ({ promise: Promise.resolve() }),
      cleanup: () => {},
    });
    it("spento: testo su una riga, come prima", async () => {
      pdfjs.pages = [mkPage()];
      const [a] = await expandPdfPages(btoa("pdf"), { structuredText: false });
      expect(a.text).toBe("Farmaco Dose Paracetamolo da assumere al bisogno 1 g");
    });
    it("acceso (predefinito): righe e colonne", async () => {
      pdfjs.pages = [mkPage()];
      const [a] = await expandPdfPages(btoa("pdf"));
      expect(a.text).toBe("Farmaco | Dose\nParacetamolo da assumere al bisogno | 1 g");
    });
    it("il flag è acceso nella configurazione di base (deciso dalla responsabile dopo la prova su PDF reali)", () => {
      expect(PDF_DEFAULTS.STRUCTURED_TEXT).toBe(true);
    });

    // Rilievo Codex (T5.9): il gate testo/scansione NON deve dipendere dalla formattazione.
    it.each([true, false])("il gate OCR non cambia con la formattazione (structuredText=%s): 20 frammenti di 1 carattere restano una pagina da OCR", async (structuredText) => {
      const sparse = Array.from({ length: 20 }, (_, i) => item("1", 20 + i * 30, 700, 5));
      pdfjs.pages = [{ ...mkPage(), getTextContent: async () => ({ items: sparse }) }];
      const [a] = await expandPdfPages(btoa("pdf"), { structuredText, lazyImages: true });
      expect(a.mode).toBe("image"); // 39 caratteri con lo spazio, 77 con i « | »: sotto/sopra la soglia di 40 solo per effetto del formato
    });

    it("scansione con timbro: il testo strutturato non nasconde la scansione (il controllo dell'immagine a piena pagina resta)", async () => {
      const stamp = Array.from({ length: 50 }, (_, i) => item("ABC", 20 + i * 10, 700, 15));
      const full = { fnArray: [3, 4], argsArray: [[595, 0, 0, 842, 0, 0], []] };
      pdfjs.pages = [{ ...mkPage(), getTextContent: async () => ({ items: stamp }), getOperatorList: async () => full }];
      const [a] = await expandPdfPages(btoa("pdf"), { structuredText: true, lazyImages: true });
      expect(a.mode).toBe("image");
    });
  });

  describe("casi in cui NON si ricostruisce (nel dubbio, flusso del file)", () => {
    it("scrittura da destra a sinistra (RTL): ordine logico del file, nessuna inversione", () => {
      const rtl = (str: string, x: number) => ({ ...item(str, x, 700), dir: "rtl" });
      expect(reconstructPageText([rtl("ראשון", 100), rtl("שני", 50)])).toBe("ראשון שני");
    });

    it("due colonne di prosa non si intercalano come celle di tabella", () => {
      const L = (t: string, y: number) => item(t, 20, y, t.length * 5);
      const R = (t: string, y: number) => item(t, 320, y, t.length * 5);
      const left = ["Il paziente giunge in pronto soccorso per dolore", "toracico oppressivo insorto da circa due ore fa", "con irradiazione al braccio sinistro e sudorazione"];
      const right = ["All'esame obiettivo si rileva pressione arteriosa", "elevata, frequenza cardiaca regolare e saturazione", "nella norma; non edemi declivi né turgore giugulare"];
      const items = [...left.map((t, i) => L(t, 700 - i * 14)), ...right.map((t, i) => R(t, 700 - i * 14))];
      const out = reconstructPageText(items);
      expect(out.indexOf("con irradiazione")).toBeLessThan(out.indexOf("All'esame obiettivo")); // prima tutta la colonna sinistra
      expect(out).not.toContain(" | ");
    });

    it("una tabella con una sola cella lunga per riga resta una tabella", () => {
      const items = [] as ReturnType<typeof item>[];
      for (let r = 0; r < 4; r++) {
        items.push(item("Paracetamolo 1000 mg compresse da assumere al bisogno fino a tre volte al giorno", 20, 700 - r * 14, 400), item("EV", 460, 700 - r * 14, 10));
      }
      expect(reconstructPageText(items).split("\n")).toHaveLength(4);
      expect(reconstructPageText(items)).toContain(" | EV");
    });
  });
});
