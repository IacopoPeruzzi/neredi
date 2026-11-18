import { describe, it, expect, vi, beforeEach } from "vitest";
import JSZip from "jszip";

const saved = vi.hoisted(() => ({ blob: null as Blob | null, name: "" }));
vi.mock("file-saver", () => ({
  saveAs: (blob: Blob, name: string) => {
    saved.blob = blob;
    saved.name = name;
  },
}));

import { exportSessionZip, importSessionZip, IMPORT_LIMITS } from "./sessionZip";
import type { SessionExportData } from "./sessionZip";

beforeEach(() => {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
});

const b64 = (s: string) => btoa(s);

const data: SessionExportData = {
  messages: [{ role: "user", text: "Domanda" }, { role: "model", text: "Risposta" }],
  documentsData: [{ fileId: "f1", fileName: "Esami.csv", summary: "Sintesi", data: [], isValidated: true }],
  files: [
    { id: "f1", name: "Esami.csv", mimeType: "text/csv", data: b64("hb;10"), previewUrl: "" },
    { id: "f2", name: "Vuoto.pdf", mimeType: "application/pdf", data: "", previewUrl: "" },
  ],
  feedback: { rating: "positive", comment: "ok" },
};

describe("exportSessionZip / importSessionZip", () => {
  it("round-trip: messaggi, documenti, feedback e file originali tornano uguali", async () => {
    await exportSessionZip(data);
    expect(saved.name).toMatch(/^NeReDi_Session_\d+\.zip$/);

    const file = new File([saved.blob!], saved.name);
    const r = await importSessionZip(file);
    expect(r.messages).toEqual(data.messages);
    // Le analisi restano collegate ai file: il fileId si rimappa sul nuovo id del file importato (T4.5).
    expect(r.documentsData).toEqual([{ ...data.documentsData[0], fileId: r.files[0].id }]);
    expect(r.feedback).toEqual(data.feedback);
    // I file senza byte vengono omessi invece di scrivere uno 0 byte.
    expect(r.files.map((f) => [f.name, atob(f.data)])).toEqual([["Esami.csv", "hb;10"]]);
  });

  it("i metadati di revisione (original, manual) fanno il giro dell'export/import (#31)", async () => {
    const withMeta: SessionExportData = {
      ...data,
      documentsData: [{ fileId: "f1", fileName: "Esami.csv", summary: "", isValidated: true, data: [
        { id: "i1", category: "Esami", value: "Hb 12", source: "p1", original: { category: "Esami", value: "Hb 10", source: "p1" } },
        { id: "i2", category: "Altro", value: "K 4.1", source: "", manual: true },
      ] }],
    };
    await exportSessionZip(withMeta);
    const r = await importSessionZip(new File([saved.blob!], saved.name));
    expect(r.documentsData[0].data).toEqual(withMeta.documentsData[0].data);
  });

  it("metadati di revisione malformati in un ZIP importato vengono ignorati, il resto resta (#31)", async () => {
    const zip = new JSZip();
    zip.file("session_data.json", JSON.stringify({ version: 2, documents: [{ fileId: "f1", fileName: "A.txt", summary: "", isValidated: false, data: [
      { id: "i1", category: "Esami", value: "Hb 12", source: "p1", original: "non è uno snapshot", manual: "true" },
    ] }], files: [] }));
    const r = await importSessionZip(new File([await zip.generateAsync({ type: "blob" })], "s.zip"));
    expect(r.documentsData[0].data).toEqual([{ id: "i1", category: "Esami", value: "Hb 12", source: "p1" }]);
  });

  // Corretto da T4.5: JSZip restituisce blob senza type e l'import ripiegava su application/pdf per CSV/immagini/TXT.
  it("il MIME dei file non-PDF si conserva nel round-trip (manifesto v2)", async () => {
    await exportSessionZip(data);
    const r = await importSessionZip(new File([saved.blob!], saved.name));
    expect(r.files[0].mimeType).toBe("text/csv");
  });

  it("nomi duplicati e PNG: percorsi unici, nessun file sovrascritto, MIME e byte intatti, analisi ricollegate ai file giusti", async () => {
    const png = String.fromCharCode(137, 80, 78, 71, 13, 10, 26, 10);
    const dup: SessionExportData = {
      messages: [],
      documentsData: [
        { fileId: "a", fileName: "Referto.pdf", summary: "primo", data: [], isValidated: true },
        { fileId: "b", fileName: "Referto.pdf", summary: "secondo", data: [], isValidated: false },
        { fileId: "c", fileName: "Scan.png", summary: "img", data: [], isValidated: true },
      ],
      files: [
        { id: "a", name: "Referto.pdf", mimeType: "application/pdf", data: b64("PRIMO"), previewUrl: "" },
        { id: "b", name: "Referto.pdf", mimeType: "application/pdf", data: b64("SECONDO"), previewUrl: "" },
        { id: "c", name: "Scan.png", mimeType: "image/png", data: b64(png), previewUrl: "" },
      ],
      feedback: { rating: null, comment: "" },
    };
    await exportSessionZip(dup);
    const zipped = await JSZip.loadAsync(saved.blob!);
    const paths = Object.keys(zipped.files).filter((p) => p.startsWith("original_documents/") && !zipped.files[p].dir);
    expect(new Set(paths).size).toBe(3); // tre percorsi diversi

    const r = await importSessionZip(new File([saved.blob!], saved.name));
    expect(r.files.map((f) => [f.name, f.mimeType, atob(f.data)])).toEqual([
      ["Referto.pdf", "application/pdf", "PRIMO"],
      ["Referto.pdf", "application/pdf", "SECONDO"],
      ["Scan.png", "image/png", png],
    ]);
    // Ogni analisi punta al SUO file (non al primo omonimo) e gli id sono nuovi (non si scontrano con quelli esistenti).
    expect(r.documentsData.map((d) => [d.summary, r.files.find((f) => f.id === d.fileId)?.data && atob(r.files.find((f) => f.id === d.fileId)!.data)])).toEqual([
      ["primo", "PRIMO"],
      ["secondo", "SECONDO"],
      ["img", png],
    ]);
    expect(r.files.map((f) => f.id)).not.toContain("a");
  });

  it("l'export segnala i file omessi (senza byte o con base64 non valido) invece di tacere", async () => {
    const res = await exportSessionZip({ ...data, files: [...data.files, { id: "x", name: "Rotto.pdf", mimeType: "application/pdf", data: "###non-base64###", previewUrl: "" }] });
    expect(res.omitted.sort()).toEqual(["Rotto.pdf", "Vuoto.pdf"]);
  });

  it("nome file con separatori o vuoto: percorso sicuro, nessun uscire dalla cartella", async () => {
    await exportSessionZip({ messages: [], documentsData: [], feedback: { rating: null, comment: "" }, files: [{ id: "a", name: "../../etc/passwd", mimeType: "text/plain", data: b64("x"), previewUrl: "" }] });
    const zipped = await JSZip.loadAsync(saved.blob!);
    const paths = Object.keys(zipped.files).filter((p) => !zipped.files[p].dir && p !== "session_data.json");
    expect(paths).toHaveLength(1);
    expect(paths[0]).toMatch(/^original_documents\/001_[^/]+$/);
    const r = await importSessionZip(new File([saved.blob!], saved.name));
    expect(r.files[0].name).toBe("../../etc/passwd"); // il nome originale si conserva come etichetta, non come percorso
  });

  it("ZIP v2 con voci del manifesto malformate, fuori cartella o mancanti: si saltano, il resto si importa", async () => {
    const zip = new JSZip();
    zip.file("original_documents/001_ok.txt", "ok");
    zip.file("segreto.txt", "fuori cartella");
    zip.file("session_data.json", JSON.stringify({
      version: 2,
      documents: [{ fileId: "ok", fileName: "ok.txt", summary: "s", data: [], isValidated: true }],
      files: [
        { id: "ok", name: "ok.txt", mimeType: "text/plain", path: "original_documents/001_ok.txt" },
        { id: "x", name: "fuori.txt", mimeType: "text/plain", path: "segreto.txt" },
        { id: "y", name: "manca.txt", mimeType: "text/plain", path: "original_documents/999_manca.txt" },
        { id: 5, name: null, path: 3 },
        null,
      ],
    }));
    const r = await importSessionZip(new File([await zip.generateAsync({ type: "blob" })], "s.zip"));
    expect(r.files.map((f) => f.name)).toEqual(["ok.txt"]);
    expect(r.documentsData[0].fileId).toBe(r.files[0].id);
  });

  it("T6.1: i campi di esclusione valgono solo se del tipo giusto (un valore malformato non rompe la chat)", async () => {
    const zip = new JSZip();
    zip.file("session_data.json", JSON.stringify({
      version: 2,
      documents: [
        { fileId: "a", fileName: "a.txt", summary: "s", data: [], isValidated: false, excluded: true, professionalNote: 123, failedAttempts: "tre" },
        { fileId: "b", fileName: "b.txt", summary: "s", data: [], isValidated: false, excluded: "si", professionalNote: "Hb 9", failedAttempts: 2 },
      ],
      files: [],
    }));
    const r = await importSessionZip(new File([await zip.generateAsync({ type: "blob" })], "s.zip"));
    expect(r.documentsData[0]).toMatchObject({ excluded: true });
    expect(r.documentsData[0].professionalNote).toBeUndefined();
    expect(r.documentsData[0].failedAttempts).toBeUndefined();
    expect(r.documentsData[1].excluded).toBeUndefined();
    expect(r.documentsData[1]).toMatchObject({ professionalNote: "Hb 9", failedAttempts: 2 });
  });

  it("manifesto con id duplicati → errore leggibile (nessun collegamento arbitrario analisi↔file)", async () => {
    const zip = new JSZip();
    zip.file("original_documents/001_A.txt", "A");
    zip.file("original_documents/002_B.txt", "B");
    zip.file("session_data.json", JSON.stringify({
      version: 2,
      documents: [{ fileId: "same", fileName: "A.txt", summary: "", data: [], isValidated: true }],
      files: [
        { id: "same", name: "A.txt", mimeType: "text/plain", path: "original_documents/001_A.txt" },
        { id: "same", name: "B.txt", mimeType: "text/plain", path: "original_documents/002_B.txt" },
      ],
    }));
    await expect(importSessionZip(new File([await zip.generateAsync({ type: "blob" })], "s.zip"))).rejects.toThrow("id di file duplicati");
  });

  it("voce v2 senza MIME valido: saltata (non diventa un PDF)", async () => {
    const zip = new JSZip();
    zip.file("original_documents/001_img.png", "png");
    zip.file("session_data.json", JSON.stringify({
      version: 2,
      files: [
        { id: "a", name: "img.png", mimeType: 42, path: "original_documents/001_img.png" },
        { id: "b", name: "img.png", path: "original_documents/001_img.png" },
      ],
    }));
    const r = await importSessionZip(new File([await zip.generateAsync({ type: "blob" })], "s.zip"));
    expect(r.files).toEqual([]);
  });

  it("ZIP legacy (senza manifesto): si importa come prima, file letti dalla cartella", async () => {
    const zip = new JSZip();
    zip.file("original_documents/Vecchio.pdf", "%PDF");
    zip.file("session_data.json", JSON.stringify({ chatHistory: [{ role: "user", text: "ciao" }], documents: [{ fileId: "old", fileName: "Vecchio.pdf", summary: "", data: [], isValidated: false }] }));
    const r = await importSessionZip(new File([await zip.generateAsync({ type: "blob" })], "s.zip"));
    expect(r.messages).toEqual([{ role: "user", text: "ciao" }]);
    expect(r.files.map((f) => [f.name, f.mimeType])).toEqual([["Vecchio.pdf", "application/pdf"]]);
    expect(r.documentsData[0].fileId).toBe("old"); // legacy: nessun ricollegamento possibile, invariato
  });

  it("ZIP senza session_data.json → errore leggibile", async () => {
    const zip = new JSZip();
    zip.file("altro.txt", "x");
    const blob = await zip.generateAsync({ type: "blob" });
    await expect(importSessionZip(new File([blob], "s.zip"))).rejects.toThrow("session_data.json non trovato");
  });

  it("campi mancanti nel JSON → default sicuri", async () => {
    const zip = new JSZip();
    zip.file("session_data.json", "{}");
    const r = await importSessionZip(new File([await zip.generateAsync({ type: "blob" })], "s.zip"));
    expect(r).toEqual({ messages: [], documentsData: [], files: [], feedback: { rating: null, comment: "" } });
  });
});

describe("importSessionZip — limiti e forma (T4.6)", () => {
  const zipFile = async (zip: JSZip) => new File([await zip.generateAsync({ type: "blob" })], "s.zip");

  it("ZIP oltre la dimensione massima → errore leggibile, senza nemmeno aprirlo", async () => {
    const big = new File(["x"], "s.zip");
    Object.defineProperty(big, "size", { value: IMPORT_LIMITS.zipBytes + 1 });
    await expect(importSessionZip(big)).rejects.toThrow("ZIP troppo grande");
  });

  it("troppi documenti (manifesto e legacy) → errore", async () => {
    const files = Array.from({ length: IMPORT_LIMITS.files + 1 }, (_, i) => ({ id: `i${i}`, name: `f${i}.txt`, mimeType: "text/plain", path: `original_documents/${i}_f.txt` }));
    const v2 = new JSZip();
    v2.file("session_data.json", JSON.stringify({ version: 2, files }));
    files.forEach((f) => v2.file(f.path, "x"));
    await expect(importSessionZip(await zipFile(v2))).rejects.toThrow("Troppi documenti");

    const legacy = new JSZip();
    legacy.file("session_data.json", "{}");
    for (let i = 0; i <= IMPORT_LIMITS.files; i++) legacy.file(`original_documents/f${i}.txt`, "x");
    await expect(importSessionZip(await zipFile(legacy))).rejects.toThrow("Troppi documenti");
  });

  it("somma dei documenti oltre il limite → errore prima di caricarli tutti", async () => {
    const original = IMPORT_LIMITS.totalBytes;
    IMPORT_LIMITS.totalBytes = 10;
    try {
      const zip = new JSZip();
      zip.file("original_documents/001_a.txt", "0123456789ABCDEF");
      zip.file("session_data.json", JSON.stringify({ version: 2, files: [{ id: "a", name: "a.txt", mimeType: "text/plain", path: "original_documents/001_a.txt" }] }));
      await expect(importSessionZip(await zipFile(zip))).rejects.toThrow("troppo grandi");
    } finally {
      IMPORT_LIMITS.totalBytes = original;
    }
  });

  it("limite sui byte REALI anche nel legacy; e a import fallito i blob già creati vengono revocati", async () => {
    const original = IMPORT_LIMITS.totalBytes;
    IMPORT_LIMITS.totalBytes = 10;
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    try {
      const legacy = new JSZip();
      legacy.file("session_data.json", "{}");
      legacy.file("original_documents/a.txt", "123456");
      legacy.file("original_documents/b.txt", "123456"); // 6 + 6 > 10
      await expect(importSessionZip(await zipFile(legacy))).rejects.toThrow("troppo grandi");
      revoke.mockClear();

      const v2 = new JSZip();
      v2.file("original_documents/001_a.txt", "123456");
      v2.file("original_documents/002_b.txt", "123456");
      v2.file("session_data.json", JSON.stringify({ version: 2, files: [
        { id: "a", name: "a.txt", mimeType: "text/plain", path: "original_documents/001_a.txt" },
        { id: "b", name: "b.txt", mimeType: "text/plain", path: "original_documents/002_b.txt" },
      ] }));
      // La somma dichiarata (12) supera il limite: si rifiuta prima di decomprimere, quindi nessun blob da revocare.
      await expect(importSessionZip(await zipFile(v2))).rejects.toThrow("troppo grandi");
      expect(URL.createObjectURL).not.toHaveBeenCalled();
    } finally {
      IMPORT_LIMITS.totalBytes = original;
      revoke.mockRestore();
    }
  });

  it("forma: session_data non oggetto → errore; messaggi e analisi malformati vengono scartati, i validi restano", async () => {
    const bad = new JSZip();
    bad.file("session_data.json", "[1,2,3]");
    await expect(importSessionZip(await zipFile(bad))).rejects.toThrow("forma attesa");

    const mixed = new JSZip();
    mixed.file("session_data.json", JSON.stringify({
      chatHistory: [{ role: "user", text: "ok" }, { role: "admin", text: "ruolo sbagliato" }, { role: "model", text: 5 }, null, "stringa"],
      documents: [{ fileId: "a", fileName: "a.pdf", summary: "s", data: "non-array", isValidated: "si" }, { fileId: 3 }, null],
      feedback: "non-oggetto",
    }));
    const r = await importSessionZip(await zipFile(mixed));
    expect(r.messages).toEqual([{ role: "user", text: "ok" }]);
    expect(r.documentsData).toEqual([{ fileId: "a", fileName: "a.pdf", summary: "s", data: [], isValidated: false }]);
    expect(r.feedback).toEqual({ rating: null, comment: "" });
  });
});
