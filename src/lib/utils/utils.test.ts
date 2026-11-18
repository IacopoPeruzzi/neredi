import { describe, it, expect } from "vitest";
import { generateId, makePersistentDocumentId, normalizeKey } from "./ids";
import { splitTextIntoChunks } from "./text";
import { recoverSummary } from "./parsing";
import { documentRejectionReason, ACCEPTED_DOCUMENT_ACCEPT_ATTR } from "./uploads";
import { computeSHA256, computeSHA256FromString } from "./hash";

describe("ids", () => {
  it("generateId: timestamp base36 + 16 caratteri, univoco", () => {
    const a = generateId();
    expect(a).toMatch(/^[0-9a-z]+_[0-9a-z]{16}$/);
    expect(generateId()).not.toBe(a);
  });

  it("makePersistentDocumentId: deterministico e case-insensitive", () => {
    const id = makePersistentDocumentId("P1", "Referto.pdf");
    expect(id).toMatch(/^doc_[0-9a-z]+$/);
    expect(makePersistentDocumentId("p1", "referto.PDF")).toBe(id);
    expect(makePersistentDocumentId("P1", "Altro.pdf")).not.toBe(id);
  });

  // Deve coincidere con la SQL _didi_persistent_doc_id (migration 20260612100001, non nel
  // repo): valore bloccato dal client attuale. Se cambia, gli id client e server divergono.
  it("makePersistentDocumentId: valore di riferimento", () => {
    expect(makePersistentDocumentId("paziente-1", "referto.pdf")).toBe("doc_v8kpnn");
  });

  it("normalizeKey", () => {
    expect(normalizeKey("  AbC ")).toBe("abc");
    expect(normalizeKey(null)).toBe("");
  });
});

describe("splitTextIntoChunks", () => {
  it("testo corto o vuoto", () => {
    expect(splitTextIntoChunks("  ciao  ", 100)).toEqual(["ciao"]);
    expect(splitTextIntoChunks("", 100)).toEqual([""]);
  });

  it("taglia a fine riga quando possibile e non perde testo", () => {
    const text = ["a".repeat(70), "b".repeat(70), "c".repeat(70)].join("\n");
    const chunks = splitTextIntoChunks(text, 100);
    expect(chunks).toEqual(["a".repeat(70), "b".repeat(70), "c".repeat(70)]);
  });

  it("senza a capo taglia a lunghezza fissa", () => {
    const chunks = splitTextIntoChunks("x".repeat(250), 100);
    expect(chunks.map((c) => c.length)).toEqual([100, 100, 50]);
  });
});

describe("recoverSummary", () => {
  it.each([
    [null, ""],
    ["testo semplice", "testo semplice"],
    ['{"summary":"riga\\nnuova","data":[]}', "riga\nnuova"],
    // JSON troncato senza chiusura della stringa: si tolgono solo le graffe.
    ['{"summary":"troncat', '"summary":"troncat'],
  ])("%j", (raw, out) => expect(recoverSummary(raw as string | null)).toBe(out));
});

describe("documentRejectionReason", () => {
  const f = (name: string) => new File(["x"], name);

  it("accetta i formati supportati, anche in maiuscolo", () => {
    for (const n of ["a.pdf", "B.PNG", "c.jpg", "d.jpeg", "e.csv", "f.txt", "g.md"]) expect(documentRejectionReason(f(n))).toBeNull();
  });

  it("Office: messaggio dedicato che suggerisce il PDF", () => {
    expect(documentRejectionReason(f("Lettera.docx"))).toContain('Esporta "Lettera.docx" in PDF');
  });

  it("formato sconosciuto o senza estensione", () => {
    expect(documentRejectionReason(f("a.exe"))).toContain("(.exe)");
    expect(documentRejectionReason(f("referto"))).toContain("(file senza estensione)");
  });

  it("l'attributo accept elenca tutte le estensioni", () => {
    expect(ACCEPTED_DOCUMENT_ACCEPT_ATTR).toBe(".pdf,.png,.jpg,.jpeg,.csv,.txt,.md");
  });
});

describe("hash", () => {
  const ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  it("SHA-256 di stringa e di Blob coincidono col valore noto", async () => {
    expect(await computeSHA256FromString("abc")).toBe(ABC);
    expect(await computeSHA256(new Blob(["abc"]))).toBe(ABC);
  });
});
