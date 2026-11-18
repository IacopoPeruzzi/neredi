import { describe, it, expect } from "vitest";
import {
  SECTIONS, emptyClinicalRecord, normalizeClinicalRecord, setField, setRows, getField, filledCount, isRecordEmpty,
  ageFrom, clinicalRecordForModel,
} from "./schema";

describe("schema della cartella clinica", () => {
  it("chiavi uniche dentro ogni sezione e fra tutte le tabelle", () => {
    const tables = new Set<string>();
    for (const s of SECTIONS) {
      const keys = s.items.filter((i) => i.type === "field" || i.type === "table").map((i) => (i as { key: string }).key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const i of s.items) if (i.type === "table") { expect(tables.has(i.key)).toBe(false); tables.add(i.key); }
    }
  });

  it("copre le cinque parti del modello: anagrafica, anamnesi recente e remota, esame fisico, conclusioni", () => {
    expect(SECTIONS.map((s) => s.id)).toEqual(["anagrafica", "anamnesiRecente", "anamnesiRemota", "esameFisico", "conclusioni"]);
  });

  it("normalize: JSON nullo o sporco → cartella vuota valida; scarta i valori non testuali", () => {
    expect(normalizeClinicalRecord(null)).toEqual(emptyClinicalRecord());
    expect(normalizeClinicalRecord("x")).toEqual(emptyClinicalRecord());
    const r = normalizeClinicalRecord({ fields: { anagrafica: { occupazione: "idraulico", x: 5 }, rotto: 3 }, tables: { movimentiAttivi: [{ movimento: "flessione", dolore: 2 }, null], altro: "no" } });
    expect(r.fields.anagrafica).toEqual({ occupazione: "idraulico" });
    expect(r.tables.movimentiAttivi).toEqual([{ movimento: "flessione" }]);
    expect(r.tables.altro).toBeUndefined();
  });

  it("setField/getField non mutano l'originale; conteggio e vuoto", () => {
    const a = emptyClinicalRecord();
    const b = setField(a, "anagrafica", "occupazione", "idraulico");
    expect(getField(a, "anagrafica", "occupazione")).toBe("");
    expect(getField(b, "anagrafica", "occupazione")).toBe("idraulico");
    expect(isRecordEmpty(a)).toBe(true);
    expect(isRecordEmpty(b)).toBe(false);
    const ana = SECTIONS.find((s) => s.id === "anagrafica")!;
    expect(filledCount(b, ana)).toBe(1);
    const esame = SECTIONS.find((s) => s.id === "esameFisico")!;
    const c = setRows(b, "movimentiAttivi", [{ movimento: "abduzione", dolore: "7" }, { movimento: " " }]);
    expect(filledCount(c, esame)).toBe(1); // la riga vuota non conta
  });

  it("età dalla data di nascita (compleanno non ancora compiuto, date non valide)", () => {
    const now = new Date(2026, 10, 18);
    expect(ageFrom("1990-11-18", now)).toBe(36);
    expect(ageFrom("1990-11-19", now)).toBe(35);
    expect(ageFrom("18/11/1990", now)).toBeNull();
    expect(ageFrom("2090-01-01", now)).toBeNull();
  });
});

describe("clinicalRecordForModel", () => {
  const now = new Date(2026, 10, 18);

  it("cartella vuota → null", () => {
    expect(clinicalRecordForModel(emptyClinicalRecord(), now)).toBeNull();
  });

  it("non invia mai identificativi e contatti, né la data di nascita (solo l'età)", () => {
    let r = emptyClinicalRecord();
    r = setField(r, "anagrafica", "indirizzo", "Via Roma 1, Siena");
    r = setField(r, "anagrafica", "telefono", "333 1234567");
    r = setField(r, "anagrafica", "medicoReferente", "Dott. Bianchi");
    r = setField(r, "anagrafica", "dataNascita", "1990-03-02");
    r = setField(r, "anagrafica", "occupazione", "idraulico");
    const t = clinicalRecordForModel(r, now)!;
    expect(t).toContain("Età: 36 anni");
    expect(t).toContain("Occupazione: idraulico");
    for (const leak of ["Via Roma", "333 1234567", "Bianchi", "1990"]) expect(t).not.toContain(leak);
  });

  it("include campi e righe di tabella compilati, con etichette; omette il vuoto", () => {
    let r = emptyClinicalRecord();
    r = setField(r, "anamnesiRecente", "intensita", "7");
    r = setField(r, "anamnesiRecente", "aggravanti", "lavori sopra la testa");
    r = setRows(r, "movimentiAttivi", [{ movimento: "abduzione", quantita: "ridotta", dolore: "arco 70-120°" }, { movimento: "" }]);
    const t = clinicalRecordForModel(r, now)!;
    expect(t.startsWith("[SCHEDA CLINICA DEL PAZIENTE]")).toBe(true);
    expect(t).toContain("## Anamnesi recente");
    expect(t).toContain("Intensità del sintomo dominante (0-10): 7");
    expect(t).toContain("Movimento: abduzione; Quantità: ridotta; Dolore: arco 70-120°");
    expect(t).not.toContain("## Anamnesi remota");
  });

  it("tronca le schede molto lunghe", () => {
    const r = setField(emptyClinicalRecord(), "anamnesiRemota", "traumi", "x".repeat(20000));
    expect(clinicalRecordForModel(r, now)!).toContain("[…scheda troncata]");
  });
});
