import { describe, it, expect } from "vitest";
import { mergeAnalyses, appendUniqueMessages, blocksValidation, unreadPages, formatPageRanges, analyzedPrefix, isEligible, isResolved, eligibleDocuments, canExclude, exclusionNotes, carryOverAnalysis, pendingDocuments, itemsForModel, validatedItemsText, applyItemEdit, sanitizeItemMetadata } from "./analyses";
import type { DocumentAnalysis } from "@/types";

const doc = (fileId: string, extra: Partial<DocumentAnalysis> = {}): DocumentAnalysis => ({ fileId, fileName: `${fileId}.pdf`, summary: "", data: [], isValidated: false, ...extra });

describe("mergeAnalyses", () => {
  it("aggiunge i nuovi e sostituisce lo stesso fileId mantenendo l'ordine", () => {
    const merged = mergeAnalyses([doc("a", { summary: "vecchia" }), doc("b")], [doc("a", { summary: "nuova" }), doc("c")]);
    expect(merged.map((d) => d.fileId)).toEqual(["a", "b", "c"]);
    expect(merged[0].summary).toBe("nuova");
  });

  it("keepValidated: un'analisi già validata dall'utente non viene sostituita, le altre sì", () => {
    const merged = mergeAnalyses(
      [doc("a", { isValidated: true, summary: "corretta dal fisioterapista" }), doc("b", { summary: "non validata" })],
      [doc("a", { summary: "ri-analisi in ritardo" }), doc("b", { summary: "ri-analisi" }), doc("c")],
      true,
    );
    expect(merged.find((d) => d.fileId === "a")!.summary).toBe("corretta dal fisioterapista");
    expect(merged.find((d) => d.fileId === "b")!.summary).toBe("ri-analisi");
    expect(merged.map((d) => d.fileId)).toEqual(["a", "b", "c"]);
  });

  it("senza keepValidated (analisi nella sessione aperta) la ri-analisi sostituisce anche una validata, come prima", () => {
    expect(mergeAnalyses([doc("a", { isValidated: true })], [doc("a", { summary: "nuova" })])[0].summary).toBe("nuova");
  });
});

describe("appendUniqueMessages", () => {
  it("salta le risposte con lo stesso replyId (riconsegna) e non muta l'originale", () => {
    const base = [{ role: "user", text: "q" }, { role: "model", text: "r1", replyId: "id1" }];
    const out = appendUniqueMessages(base, [{ role: "model", text: "r1", replyId: "id1" }, { role: "model", text: "r2", replyId: "id2" }]);
    expect(out.map((m) => m.text)).toEqual(["q", "r1", "r2"]);
    expect(base).toHaveLength(2);
  });

  it("due risposte identiche ma con replyId diverso (domande diverse) restano entrambe", () => {
    const base = [{ role: "model", text: "Ok", replyId: "id1" }];
    expect(appendUniqueMessages(base, [{ role: "model", text: "Ok", replyId: "id2" }])).toHaveLength(2);
  });
});

describe("blocksValidation", () => {
  it("blocca solo il passaggio a «validato» di un documento non letto", () => {
    expect(blocksValidation({ hasError: true, isValidated: false })).toBe(true);
    expect(blocksValidation({ hasError: true, isValidated: true })).toBe(false); // sessione vecchia: si può annullare
    expect(blocksValidation({ isValidated: false })).toBe(false);
    expect(blocksValidation(undefined)).toBe(false);
  });
});

describe("unreadPages", () => {
  it("unisce pagine fallite e saltate, ordinate e senza duplicati", () => {
    expect(unreadPages({ extraction: { pagesTotal: 12, textPages: 5, ocrPages: 1, failedPages: [12, 7], skippedPages: [7, 3] } })).toEqual([3, 7, 12]);
  });
  it("senza rapporto (CSV, sessioni vecchie) o con dati malformati → nessuna pagina", () => {
    expect(unreadPages(undefined)).toEqual([]);
    expect(unreadPages({})).toEqual([]);
    expect(unreadPages({ extraction: { pagesTotal: 9, failedPages: "7", skippedPages: [0, -1, 2.5, "x", null, 4] } as never })).toEqual([4]);
    expect(unreadPages({ extraction: "boh" as never })).toEqual([]);
    expect(unreadPages({ extraction: { failedPages: [2], skippedPages: [] } as never })).toEqual([]); // senza pagesTotal
  });
  it("pagine oltre il totale del documento (rapporto incoerente, es. ZIP manomesso) vengono ignorate", () => {
    expect(unreadPages({ extraction: { pagesTotal: 2, textPages: 1, ocrPages: 0, failedPages: [12, 2], skippedPages: [] } })).toEqual([2]);
    expect(unreadPages({ extraction: { pagesTotal: 2, textPages: 1, ocrPages: 0, failedPages: [12], skippedPages: [] } })).toEqual([]);
  });
});

describe("formatPageRanges / analyzedPrefix", () => {
  it("raccoglie gli intervalli consecutivi (da tre pagine in su)", () => {
    expect(formatPageRanges([7, 12, 13, 14, 15, 21, 22])).toBe("7, 12–15, 21, 22");
    expect(formatPageRanges([21, 22, 23, 24])).toBe("21–24");
    expect(formatPageRanges([5])).toBe("5");
    expect(formatPageRanges([])).toBe("");
  });
  it("coda continua di pagine non lette → «analizzate 1–20 di 60»; altrimenti niente", () => {
    const tail = Array.from({ length: 40 }, (_, i) => 21 + i);
    const doc = { extraction: { pagesTotal: 60, textPages: 20, ocrPages: 0, failedPages: [], skippedPages: tail } };
    expect(analyzedPrefix(doc)).toEqual({ upTo: 20, of: 60 });
    expect(analyzedPrefix({ extraction: { ...doc.extraction, skippedPages: [5, 6] } })).toBeNull();
    expect(analyzedPrefix({ extraction: { ...doc.extraction, skippedPages: [21, 22, 40] } })).toBeNull();
    expect(analyzedPrefix(undefined)).toBeNull();
  });
});

describe("idoneità al ragionamento (D2/T6.1)", () => {
  const d = (extra: Partial<DocumentAnalysis> = {}): DocumentAnalysis => ({ fileId: "a", fileName: "a.pdf", summary: "", data: [], isValidated: false, ...extra });

  it("entra nella conversazione SOLO un documento validato e non escluso", () => {
    expect(isEligible(d({ isValidated: true }))).toBe(true);
    expect(isEligible(d())).toBe(false);
    expect(isEligible(d({ isValidated: true, excluded: true }))).toBe(false);
    expect(eligibleDocuments([d({ fileId: "1", isValidated: true }), d({ fileId: "2" }), d({ fileId: "3", excluded: true })]).map((x) => x.fileId)).toEqual(["1"]);
  });

  it("«deciso» = validato o escluso", () => {
    expect(isResolved(d())).toBe(false);
    expect(isResolved(d({ isValidated: true }))).toBe(true);
    expect(isResolved(d({ excluded: true }))).toBe(true);
  });

  it("si può proseguire senza un documento solo se NON è stato letto", () => {
    expect(canExclude(d({ hasError: true }))).toBe(true);
    expect(canExclude(d())).toBe(false);
    expect(canExclude(d({ hasError: true, isValidated: true }))).toBe(false);
  });

  it("note: solo documenti esclusi con una nota non vuota, ripulita", () => {
    expect(
      exclusionNotes([d({ excluded: true, professionalNote: "  Hb 9  " }), d({ fileId: "b", excluded: true }), d({ fileId: "c", professionalNote: "non escluso" }), d({ fileId: "e", excluded: true, professionalNote: "   " })]),
    ).toEqual([{ fileName: "a.pdf", note: "Hb 9" }]);
  });

  it("nuova analisi: conta i fallimenti di fila, azzera su successo, conserva la nota, scioglie l'esclusione", () => {
    const prev = d({ hasError: true, failedAttempts: 2, excluded: true, professionalNote: "nota" });
    expect(carryOverAnalysis(prev, d({ hasError: true, failedAttempts: 1 }))).toMatchObject({ failedAttempts: 3, professionalNote: "nota" });
    expect(carryOverAnalysis(prev, d({ hasError: true })).excluded).toBeUndefined();
    expect(carryOverAnalysis(prev, d({ hasError: false })).failedAttempts).toBeUndefined();
    expect(carryOverAnalysis(undefined, d({ hasError: true })).failedAttempts).toBe(1); // primo fallimento
    expect(carryOverAnalysis(d(), d({ hasError: true })).failedAttempts).toBe(1); // dopo un successo si riparte da uno
    expect(carryOverAnalysis(d({ hasError: true }), d({ hasError: true })).failedAttempts).toBe(2);
    expect(exclusionNotes([d({ excluded: true, professionalNote: 123 as never })])).toEqual([]); // dato malformato: ignorato, mai un errore
  });
});

describe("mergeAnalyses con una ri-analisi che sostituisce (T6.1)", () => {
  it("la consegna in ritardo conserva la nota e conta i tentativi", () => {
    const prev = doc("a", { hasError: true, failedAttempts: 2, excluded: true, professionalNote: "nota" });
    const [m] = mergeAnalyses([prev], [doc("a", { hasError: true, failedAttempts: 1 })], true);
    expect(m).toMatchObject({ failedAttempts: 3, professionalNote: "nota" });
    expect(m.excluded).toBeUndefined();
  });
});

// #32 — avviso in chat: quali documenti non stanno ancora contribuendo alle risposte
describe("pendingDocuments", () => {
  const f = (id: string, status?: "pending" | "processing" | "success" | "error") => ({ id, status });
  const d = (fileId: string, o: { isValidated?: boolean; excluded?: boolean } = {}) => ({ fileId, isValidated: false, ...o });

  it("tutto validato o escluso: nessun avviso", () => {
    expect(pendingDocuments([f("a"), f("b")], [d("a", { isValidated: true }), d("b", { excluded: true })], false)).toEqual({ analyzing: 0, toValidate: 0 });
  });
  it("analizzato ma non validato: da validare (stessa regola di «Avvia chat»)", () => {
    expect(pendingDocuments([f("a")], [d("a")], false)).toEqual({ analyzing: 0, toValidate: 1 });
  });
  it("file già caricato ma senza analisi mentre l'analisi gira: «in analisi» (prima della consegna del risultato)", () => {
    expect(pendingDocuments([f("a"), f("b")], [d("a", { isValidated: true })], true)).toEqual({ analyzing: 1, toValidate: 0 });
  });
  it("senza analisi in corso i file senza analisi NON inventano avvisi (sessioni vecchie)", () => {
    expect(pendingDocuments([f("a"), f("b")], [d("a", { isValidated: true })], false)).toEqual({ analyzing: 0, toValidate: 0 });
  });
  it("un file in errore non è «in analisi»; nessun doppio conteggio per fileId", () => {
    expect(pendingDocuments([f("a", "error"), f("b")], [d("c"), d("c")], true)).toEqual({ analyzing: 1, toValidate: 1 });
  });
  it("documento escluso e poi reinserito (excluded tolto): torna da validare", () => {
    expect(pendingDocuments([f("a")], [d("a", { excluded: false })], false)).toEqual({ analyzing: 0, toValidate: 1 });
  });
});

describe("itemsForModel (#31: i metadati di revisione non vanno al modello)", () => {
  it("toglie original e manual, tiene tutto il resto", () => {
    const out = itemsForModel([{ id: "a", category: "Esami", value: "1", source: "p", original: { value: "0" }, manual: true }, { id: "b", category: "X", value: "2", source: "" }]);
    expect(out).toEqual([{ id: "a", category: "Esami", value: "1", source: "p" }, { id: "b", category: "X", value: "2", source: "" }]);
  });
  it("non modifica le voci originali", () => {
    const it0 = { id: "a", original: 1 };
    itemsForModel([it0]);
    expect(it0).toHaveProperty("original");
  });
});

describe("validatedItemsText (testo indicizzato per il RAG)", () => {
  it("solo categoria, valore e fonte: mai i metadati di revisione", () => {
    const items = [{ category: "Esami", value: "Hb 12.0", source: "pag. 1", original: { value: "Hb 10.0" }, manual: true }, { category: "Diagnosi", value: "Anemia", source: "" }];
    expect(validatedItemsText(items)).toBe("- Esami: Hb 12.0 (pag. 1)\n- Diagnosi: Anemia");
    expect(validatedItemsText(items)).not.toContain("Hb 10.0");
  });
});

describe("applyItemEdit (#31)", () => {
  const it0 = { id: "a", category: "Esami", value: "Hb 10", source: "p1" };
  it("prima modifica: salva i valori di prima", () => {
    expect(applyItemEdit(it0, "value", "Hb 12")).toEqual({ ...it0, value: "Hb 12", original: { category: "Esami", value: "Hb 10", source: "p1" } });
  });
  it("modifiche successive: l'originale non cambia", () => {
    const once = applyItemEdit(it0, "value", "Hb 12");
    const twice = applyItemEdit(once, "value", "Hb 13");
    expect(twice.original).toEqual({ category: "Esami", value: "Hb 10", source: "p1" });
    expect(twice.value).toBe("Hb 13");
  });
  it("solo fonte o categoria: l'originale riguarda comunque i tre campi", () => {
    expect(applyItemEdit(it0, "source", "p2").original).toEqual({ category: "Esami", value: "Hb 10", source: "p1" });
    expect(applyItemEdit(it0, "category", "Altro").original).toEqual({ category: "Esami", value: "Hb 10", source: "p1" });
  });
  it("tornare a tutti i valori originali toglie l'originale; nessuna modifica effettiva = nessun originale", () => {
    const back = applyItemEdit(applyItemEdit(it0, "value", "Hb 12"), "value", "Hb 10");
    expect(back).not.toHaveProperty("original");
    expect(applyItemEdit(it0, "value", "Hb 10")).not.toHaveProperty("original");
  });
  it("voce manuale: mai un originale", () => {
    const m = { id: "m", category: "", value: "", source: "", manual: true as const };
    expect(applyItemEdit(m, "value", "x")).toEqual({ ...m, value: "x" });
  });
  it("una voce manuale che portava un originale (file esterno) lo perde alla prima modifica", () => {
    const m = { id: "m", category: "", value: "Hb 12", source: "", manual: true as const, original: { category: "", value: "Hb 10", source: "" } };
    expect(applyItemEdit(m, "value", "Hb 10")).not.toHaveProperty("original");
  });
  it("non modifica la voce di partenza", () => {
    applyItemEdit(it0, "value", "Hb 12");
    expect(it0).toEqual({ id: "a", category: "Esami", value: "Hb 10", source: "p1" });
  });
});

describe("sanitizeItemMetadata (#31, file importati)", () => {
  const base = { id: "a", category: "Esami", value: "1", source: "p" };
  it("tiene un originale ben formato (e manual === true da solo)", () => {
    expect(sanitizeItemMetadata({ ...base, original: { category: "E", value: "0", source: "q", extra: 1 } })).toEqual({ ...base, original: { category: "E", value: "0", source: "q" } });
    expect(sanitizeItemMetadata({ ...base, manual: true })).toEqual({ ...base, manual: true });
  });
  it("scarta un originale incoerente: su una voce manuale, o uguale ai valori correnti", () => {
    expect(sanitizeItemMetadata({ ...base, manual: true, original: { category: "E", value: "0", source: "q" } })).toEqual({ ...base, manual: true });
    expect(sanitizeItemMetadata({ ...base, original: { category: "Esami", value: "1", source: "p" } })).toEqual(base);
  });
  it("ignora metadati malformati senza toccare il resto", () => {
    for (const bad of [{ original: "x" }, { original: { category: 1, value: "0", source: "q" } }, { original: null }, { original: [] }, { manual: "true" }, { manual: false }]) {
      const out = sanitizeItemMetadata({ ...base, ...bad });
      expect(out).toEqual(base);
    }
  });
});
