import { describe, it, expect } from "vitest";
import { indexingStatus } from "./indexStatus";

const doc = "[DATI VALIDATI]\n- Hb: 9\n\n" + [1, 2, 3, 4].map((n) => `[Pagina ${n}]\n${"x".repeat(100)}`).join("\n\n");

describe("indexingStatus (T6.3)", () => {
  it("indicizzazione fallita → stato «failed» con la spiegazione", () => {
    expect(indexingStatus({ ok: false, original: doc, sent: doc })).toMatchObject({ status: "failed", detail: expect.stringContaining("non riuscita") });
  });

  it("copertura completa (o server non aggiornato che non dichiara nulla) → nessuno stato", () => {
    expect(indexingStatus({ ok: true, original: doc, sent: doc, indexedUntil: doc.length })).toBeUndefined();
    expect(indexingStatus({ ok: true, original: doc, sent: doc })).toBeUndefined();
  });

  it("indice che si ferma a metà: dice fino a quale pagina e quante ce ne sono", () => {
    const until = doc.indexOf("[Pagina 3]") + 5;
    const s = indexingStatus({ ok: true, original: doc, sent: doc, indexedUntil: until })!;
    expect(s.status).toBe("partial");
    expect(s.detail).toContain("fino a pagina 3 di 4");
  });

  it("testo troncato dall'app prima dell'invio (originale più lungo di quanto spedito) → parziale anche se il server indicizza tutto", () => {
    const s = indexingStatus({ ok: true, original: doc + "\n[Pagina 5]\n" + "y".repeat(500), sent: doc, indexedUntil: doc.length })!;
    expect(s.status).toBe("partial");
  });

  it("senza pagine (TXT) → percentuale del testo", () => {
    const txt = "riga di testo clinico\n".repeat(100);
    const s = indexingStatus({ ok: true, original: txt, sent: txt, indexedUntil: Math.floor(txt.length / 2) })!;
    expect(s.detail).toMatch(/circa il 5\d% del testo/);
  });

  it("newline finale: il server indicizza il testo ripulito, quindi la copertura completa NON è «parziale»", () => {
    const text = "[Pagina 1]\nreferto\n";
    expect(indexingStatus({ ok: true, original: text, sent: text, indexedUntil: text.trim().length })).toBeUndefined();
  });

  it("CRLF: la pagina dichiarata segue il testo normalizzato (non scivola)", () => {
    const crlf = "[Pagina 1]\r\n" + "a\r\n".repeat(50) + "[Pagina 2]\r\n" + "b\r\n".repeat(50) + "[Pagina 3]\r\nfine";
    const normalized = crlf.replace(/\r\n/g, "\n");
    const s = indexingStatus({ ok: true, original: crlf, sent: crlf, indexedUntil: normalized.indexOf("[Pagina 3]") - 1 })!;
    expect(s.detail).toContain("fino a pagina 2 di 3");
  });

  it("l'app ha troncato il testo e il server (vecchio) non dichiara nulla: il totale delle pagine viene dal documento intero", () => {
    const full = [1, 2, 3, 4].map((n) => `[Pagina ${n}]\n${"x".repeat(100)}`).join("\n\n");
    const sent = full.slice(0, full.indexOf("[Pagina 3]"));
    expect(indexingStatus({ ok: true, original: full, sent })!.detail).toContain("fino a pagina 2 di 4");
  });
});
