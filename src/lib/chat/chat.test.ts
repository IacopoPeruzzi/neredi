import { describe, it, expect } from "vitest";
import { formatMD, breakInlineListStarts } from "./markdown";
import { extractPersona, personaTone } from "./persona";
import { extractTextFromContents } from "./contents";

describe("formatMD", () => {
  it("vuoto → vuoto; \\n letterali diventano a capo", () => {
    expect(formatMD("")).toBe("");
    expect(formatMD("riga uno\\nriga due")).toBe("riga uno\nriga due");
  });

  it("rimuove commenti HTML e documenti HTML incollati", () => {
    expect(formatMD("testo <!-- nota --> fine")).toBe("testo  fine");
    expect(formatMD("prima <!DOCTYPE html><html><body>x</body></html> dopo")).toBe("prima  dopo");
  });

  it("inietta il separatore mancante sotto l'header di una tabella", () => {
    const out = formatMD("| Esame | Valore |\n| Hb | 10 |").split("\n");
    expect(out).toEqual(["| Esame | Valore |", "|---|---|", "|  Hb  |  10  |"]);
  });

  it("uniforma il numero di colonne delle righe dati all'header", () => {
    const out = formatMD("| A | B |\n|---|---|\n| 1 | 2 | 3 |\n| solo |").split("\n");
    expect(out[2]).toBe("|  1  |  2  |");
    expect(out[3]).toBe("|  solo  |   |");
  });

  it("chiude con | le righe tabella aperte", () => {
    expect(formatMD("A | B | C").split("\n")[0]).toBe("| A | B | C |");
  });

  it("titolo incollato al testo precedente va a capo", () => {
    expect(formatMD("fine frase ## Titolo")).toBe("fine frase\n\n## Titolo");
  });
});

describe("breakInlineListStarts", () => {
  it("manda a capo un elenco aperto sulla riga dell'introduzione", () => {
    expect(breakInlineListStarts("Ecco i pilastri: * **Primo** punto")).toBe("Ecco i pilastri:\n\n* **Primo** punto");
    expect(breakInlineListStarts("**Opzioni:** - una")).toBe("**Opzioni:**\n\n- una");
  });

  it("non tocca orari o testo senza elenco", () => {
    expect(breakInlineListStarts("alle 10:30 - circa")).toBe("alle 10:30 - circa");
    expect(breakInlineListStarts("")).toBe("");
  });
});

describe("persona", () => {
  it("estrae il marcatore in testa e lo normalizza", () => {
    expect(extractPersona("[[PERSONA: socratic guide]]\n\nCiao")).toEqual({ persona: "SOCRATIC GUIDE", body: "Ciao" });
  });

  it("senza marcatore (o marcatore non in testa) il testo resta intatto", () => {
    expect(extractPersona("Ciao")).toEqual({ persona: null, body: "Ciao" });
    expect(extractPersona("Ciao [[PERSONA: X]]").persona).toBeNull();
    expect(extractPersona("")).toEqual({ persona: null, body: "" });
  });

  it.each([
    ["RED TEAM PARTNER", "red"],
    ["SOCRATIC GUIDE", "yellow"],
    ["CASE COACH", "green"],
    ["ALTRO", "neutral"],
    [null, "neutral"],
  ])("tono di %s → %s", (p, tone) => expect(personaTone(p)).toBe(tone));
});

describe("extractTextFromContents", () => {
  it("unisce solo le parti testuali, da oggetto o array", () => {
    const contents = [
      { role: "user", parts: [{ text: "uno" }, { inlineData: { data: "AA" } }] },
      { text: "due" },
      null,
    ];
    expect(extractTextFromContents(contents)).toBe("uno\ndue");
    expect(extractTextFromContents({ parts: [{ text: "solo" }] })).toBe("solo");
  });
});
