import { describe, it, expect } from "vitest";
import { matchCitationInSession, preprocessCitations, type CitationContext } from "./citations";
import type { FileData, DocumentAnalysis } from "../../types";

const file = (name: string, id = name): FileData => ({
  id,
  name,
  mimeType: "application/pdf",
  data: "",
  previewUrl: "",
});

const ctx = (names: string[], extra: Partial<CitationContext> = {}): CitationContext => ({
  files: names.map((n) => file(n)),
  documentsData: [],
  libraryItems: [],
  ...extra,
});

const link = (label: string, target: string) => `[${label}](citation:${encodeURIComponent(target)})`;

describe("preprocessCitations", () => {
  it("[file.pdf, pag. 1]: la pagina nella stessa parentesi non rompe il link (caso reale 18/10/2026)", () => {
    const c = ctx(["1-esami-ematochimici-PROVA.pdf"], { citationPages: { "1-esami-ematochimici-prova.pdf": 2 } });
    for (const inner of ["pag. 1", "pagina 2", "pp. 3-4", "p. 5", "pagg. 1–2"]) {
      const out = preprocessCitations(`Hb 9.8 [1-esami-ematochimici-PROVA.pdf, ${inner}].`, c);
      expect(out).toBe(`Hb 9.8 [1-esami-ematochimici-PROVA.pdf, ${inner}](citation:${encodeURIComponent("1-esami-ematochimici-PROVA.pdf")}#2).`); // pagina del chunk RAG più rilevante
    }
  });

  it("[file.pdf, pag. 1] con due file: sceglie il file nominato, non l'altro", () => {
    const out = preprocessCitations("[B.pdf, pag. 2]", ctx(["A.pdf", "B.pdf"]));
    expect(out).toBe("[B.pdf, pag. 2](citation:B.pdf)");
  });

  it("nome corto contenuto in un nome lungo: [long A.pdf, pag. 1] dà UN solo link verso il file lungo (review Codex)", () => {
    const c = ctx(["long A.pdf", "A.pdf"], { citationPages: { "long a.pdf": 3 } });
    for (const inner of ["pag. 1", "pagina 2", "pp. 3-4"]) {
      const out = preprocessCitations(`[long A.pdf, ${inner}]`, c);
      expect(out).toBe(`[long A.pdf, ${inner}](citation:${encodeURIComponent("long A.pdf")}#3)`);
    }
  });

  it("[file.pdf, pag. 1] di un documento NON in sessione (passaggio RAG di una sessione precedente): link con la pagina del chunk (review Codex)", () => {
    const c = ctx([], { citationPages: { "precedente.pdf": 4 } });
    expect(preprocessCitations("[precedente.pdf, pag. 1]", c)).toBe("[precedente.pdf, pag. 1](citation:precedente.pdf#4)");
    expect(preprocessCitations("[precedente.pdf]", c)).toBe("[precedente.pdf](citation:precedente.pdf#4)");
  });

  it("la pagina scritta dal modello vale se è una pagina dei chunk dati; altrimenti vale quella del chunk più pertinente (18/10/2026)", () => {
    const base = { citationPages: { "a.pdf": 1 }, chunkPages: { "a.pdf": [[1, 2]] as Array<[number, number]> } };
    expect(preprocessCitations("[A.pdf, pag. 2]", ctx(["A.pdf"], base))).toBe("[A.pdf, pag. 2](citation:A.pdf#2)");
    expect(preprocessCitations("[A.pdf, pag. 9]", ctx(["A.pdf"], base))).toBe("[A.pdf, pag. 9](citation:A.pdf#1)"); // inventata: non ci si fida
    expect(preprocessCitations("[A.pdf, pp. 2-3]", ctx(["A.pdf"], base))).toBe("[A.pdf, pp. 2-3](citation:A.pdf#2)");
    expect(preprocessCitations("[ghost.pdf, pag. 2]", ctx([], { chunkPages: { "ghost.pdf": [[2, 2]] as Array<[number, number]> } }))).toBe("[ghost.pdf, pag. 2](citation:ghost.pdf#2)");
  });

  it("pagine a due cifre (>= 10): il numero di pagina nel link non diventa una «descrizione» annidata (bug presente anche in 59a7b5b)", () => {
    for (const pg of [3, 10, 12, 75, 120]) {
      const out = preprocessCitations("Hb [Emocromo.pdf] e (Emocromo.pdf) e Emocromo.pdf", ctx(["Emocromo.pdf"], { citationPages: { "emocromo.pdf": pg } }));
      expect(out).not.toContain("📎");
      expect(out).not.toMatch(/citation:\[/);
      expect(out).toContain(`[Emocromo.pdf](citation:Emocromo.pdf#${pg})`);
    }
  });

  it("un link già fatto non si rifà", () => {
    const done = "[A.pdf, pag. 1](citation:A.pdf)";
    expect(preprocessCitations(done, ctx(["A.pdf"]))).toBe(done);
  });

  it("testo vuoto → stringa vuota", () => {
    expect(preprocessCitations("", ctx([]))).toBe("");
  });

  it("formato inline [rif:file#descrizione] → chip con descrizione", () => {
    const out = preprocessCitations("Vedi [rif:Emocromo.pdf#emoglobina bassa].", ctx(["Emocromo.pdf"]));
    expect(out).toBe(`Vedi ${link("📎 emoglobina bassa", "Emocromo.pdf")}.`);
  });

  it("[rif:file] senza descrizione usa il nome file", () => {
    const out = preprocessCitations("[rif:Emocromo.pdf]", ctx([]));
    expect(out).toBe(link("📎 Emocromo.pdf", "Emocromo.pdf"));
  });

  it("aggiunge #pagina quando citationPages la conosce", () => {
    const out = preprocessCitations("[rif:Emocromo.pdf#Hb]", ctx([], { citationPages: { "emocromo.pdf": 3 } }));
    expect(out).toBe("[📎 Hb](citation:Emocromo.pdf#3)");
  });

  it("toglie i backtick attorno a un link citation già formato", () => {
    const out = preprocessCitations("`[a.pdf](citation:a.pdf)`", ctx([]));
    expect(out).toBe("[a.pdf](citation:a.pdf)");
  });

  it("nome file tra backtick, quadre, tonde e testo semplice", () => {
    const c = ctx(["Referto.pdf"]);
    const cite = link("Referto.pdf", "Referto.pdf");
    expect(preprocessCitations("`Referto.pdf`", c)).toBe(cite);
    expect(preprocessCitations("[Referto.pdf]", c)).toBe(cite);
    expect(preprocessCitations("(Referto.pdf)", c)).toBe(`(${cite})`);
    expect(preprocessCitations("come da Referto.pdf del fisioterapista", c)).toBe(`come da ${cite} del fisioterapista`);
  });

  it("non ri-linka un link citation esistente", () => {
    const already = link("Referto.pdf", "Referto.pdf");
    expect(preprocessCitations(already, ctx(["Referto.pdf"]))).toBe(already);
  });

  it("nomefile.ext#descrizione non delimitato → chip con descrizione", () => {
    const out = preprocessCitations("Esito in Lab_1.pdf#Elettroforesi proteine.", ctx(["Lab_1.pdf"]));
    expect(out).toBe(`Esito in ${link("📎 Elettroforesi proteine", "Lab_1.pdf")}.`);
  });

  it("[Fonte: a, b] → un link per ciascun file", () => {
    const out = preprocessCitations("[Fonte: Emocromo, Rx.pdf]", ctx(["Emocromo.pdf", "Rx.pdf"]));
    expect(out).toBe(`Fonte: ${link("Emocromo", "Emocromo.pdf")} ${link("Rx.pdf", "Rx.pdf")}`);
  });

  it("[Fonte: prefisso] ambiguo NON sceglie il primo file a caso", () => {
    const out = preprocessCitations("[Fonte: Referto]", ctx(["Referto_001.pdf", "Referto_002.pdf"]));
    expect(out).toBe(`Fonte: ${link("Referto", "Referto")}`);
  });

  it("stem con suffisso numerico risolto al file giusto quando lo stem è ambiguo", () => {
    const c = ctx(["RefertoLaboratorio_4698960.pdf", "RefertoLaboratorio_4698961.pdf"]);
    const out = preprocessCitations("(RefertoLaboratorio_4698961)", c);
    expect(out).toBe(`(${link("RefertoLaboratorio_4698961", "RefertoLaboratorio_4698961.pdf")})`);
  });

  it("stem ambiguo e irrisolvibile resta testo (niente documento sbagliato)", () => {
    const c = ctx(["RefertoLaboratorio_4698960.pdf", "RefertoLaboratorio_4698961.pdf"]);
    expect(preprocessCitations("(RefertoLaboratorio generico)", c)).toBe("(RefertoLaboratorio generico)");
  });

  it("stem univoco tra quadre usa il file come fallback", () => {
    const out = preprocessCitations("[Ecografia del 04/09/2023]", ctx(["Ecografia_12.pdf"]));
    expect(out).toBe(link("Ecografia del 04/09/2023", "Ecografia_12.pdf"));
  });

  it("[DOCUMENTO: x.pdf] toglie il prefisso dal target", () => {
    const out = preprocessCitations("[DOCUMENTO: Sconosciuto.pdf]", ctx([]));
    expect(out).toBe(link("Sconosciuto.pdf", "Sconosciuto.pdf"));
  });

  it("chip imitato [📎 descrizione] risolto per lettere", () => {
    const out = preprocessCitations("[📎 Lettera Dimissioni 10/06/2026]", ctx(["2026_LetteraDimissioni_002283.pdf"]));
    expect(out).toBe(link("Lettera Dimissioni 10/06/2026", "2026_LetteraDimissioni_002283.pdf"));
  });

  it("chip imitato ambiguo disambiguato dalla data del documento", () => {
    const documentsData: DocumentAnalysis[] = [
      { fileId: "a", fileName: "AttoOperatorio_1.pdf", summary: "", data: [], isValidated: true, documentDate: "2026-01-10" },
      { fileId: "b", fileName: "AttoOperatorio_2.pdf", summary: "", data: [], isValidated: true, documentDate: "2026-03-05" },
    ];
    const out = preprocessCitations("[📎 Atto operatorio 05/03/2026]", { files: [], documentsData, libraryItems: [] });
    expect(out).toBe(link("Atto operatorio 05/03/2026", "AttoOperatorio_2.pdf"));
  });

  it("chip imitato irrisolvibile: toglie la decorazione senza linkare", () => {
    expect(preprocessCitations("[📎 Qualcosa di ignoto]", ctx([]))).toBe("Qualcosa di ignoto");
  });

  it("titolo wiki tra quadre → citation", () => {
    const out = preprocessCitations("[Sepsi]", {
      files: [],
      documentsData: [],
      libraryItems: [{ id: "1", title: "Sepsi", content: "", category: "med" }],
    });
    expect(out).toBe(link("Sepsi", "Sepsi"));
  });

  it("tag diagnostico maiuscolo → citation; minuscolo no", () => {
    expect(preprocessCitations("[ANEMIA SIDEROPENICA]", ctx([]))).toBe(link("ANEMIA SIDEROPENICA", "ANEMIA SIDEROPENICA"));
    expect(preprocessCitations("[nota a margine]", ctx([]))).toBe("[nota a margine]");
  });

  it("i file di documentsData sono citabili come quelli caricati", () => {
    const out = preprocessCitations("vedi Tac.pdf", {
      files: [],
      documentsData: [{ fileId: "t", fileName: "Tac.pdf", summary: "", data: [], isValidated: true }],
      libraryItems: [],
    });
    expect(out).toBe(`vedi ${link("Tac.pdf", "Tac.pdf")}`);
  });
});

describe("matchCitationInSession (T4.7)", () => {
  const analysis = (fileId: string, fileName: string): DocumentAnalysis => ({ fileId, fileName, summary: "", data: [], isValidated: true });

  it("un solo documento con quel nome → lo trova (file con la sua analisi, o sola analisi)", () => {
    const f = file("Referto.pdf", "a");
    expect(matchCitationInSession("referto.pdf", [f], [analysis("a", "Referto.pdf")])).toMatchObject({ kind: "file", file: f, doc: { fileId: "a" } });
    expect(matchCitationInSession("referto.pdf", [], [analysis("a", "Referto.pdf")])).toMatchObject({ kind: "doc", doc: { fileId: "a" } });
    expect(matchCitationInSession("altro.pdf", [f], [])).toEqual({ kind: "none" });
  });

  it("due file con lo stesso nome (id diversi) → ambiguo, MAI il primo", () => {
    expect(matchCitationInSession("referto.pdf", [file("Referto.pdf", "a"), file("Referto.pdf", "b")], [])).toEqual({ kind: "ambiguous" });
  });

  it("due analisi omonime di file diversi → ambiguo; un file e l'analisi di un ALTRO documento omonimo → ambiguo", () => {
    expect(matchCitationInSession("referto.pdf", [], [analysis("a", "Referto.pdf"), analysis("b", "Referto.pdf")])).toEqual({ kind: "ambiguous" });
    expect(matchCitationInSession("referto.pdf", [file("Referto.pdf", "a")], [analysis("b", "Referto.pdf")])).toEqual({ kind: "ambiguous" });
  });
});
