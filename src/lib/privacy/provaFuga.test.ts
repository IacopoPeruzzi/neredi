// Prova di fuga del nome (T-privacy): con pazienti e referti SINTETICI, il testo che uscirebbe verso l'AI non deve contenere il nome,
// mentre il testo clinico deve restare intatto e la risposta deve tornare con il nome vero. Rapporto leggibile con `npx vitest run provaFuga`.
import { describe, expect, it } from "vitest";
import { createNameMask } from "./patientName";

interface Caso {
  nome: string;
  code: string;
  /** Pezzi che NON devono comparire (confronto senza maiuscole/accenti). */
  vietati: string[];
  /** Frasi cliniche che devono restare identiche. */
  intatte: string[];
  file: string;
}

const CASI: Caso[] = [
  { nome: "Giorgio Ferrante", code: "PZ-001", vietati: ["ferrante", "giorgio"], intatte: ["emocromo", "creatinina 1,8 mg/dL"], file: "Ferrante_Giorgio_emocromo.pdf" },
  { nome: "Mario Rossi", code: "PZ-002", vietati: ["mario rossi", "rossi mario", "mario"], intatte: ["globuli rossi", "acidi grassi"], file: "Rossi Mario referto.pdf" },
  { nome: "Anna De Rossi", code: "PZ-003", vietati: ["de rossi", "anna"], intatte: ["globuli rossi"], file: "DeRossi_Anna_urine.pdf" },
  { nome: "Sofia D'Angelo", code: "PZ-004", vietati: ["d'angelo", "dangelo", "sofia"], intatte: ["creatinina 1,8 mg/dL"], file: "Sofia D'Angelo ecg.pdf" },
];

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[’‘]/g, "'").toLowerCase();

/** Forme in cui il nome compare nei referti: intestazione, firma, maiuscolo, cognome-nome, CSV, JSON, markdown, nome del file. */
const payload = (c: Caso) => {
  const [n, ...rest] = c.nome.split(" ");
  const cogn = rest.join(" ");
  return [
    `REFERTO DI LABORATORIO\nPaziente: ${c.nome}\nNato il 01/01/1950`,
    `Sig. ${cogn} - ${c.intatte.join("; ")}`,
    `${cogn.toUpperCase()}, ${n}`,
    `Cognome;${cogn}\nNome;${n}`,
    JSON.stringify({ category: "Cognome", value: cogn, note: `controllo di ${c.nome}` }),
    `**Cognome**: **${cogn}**`,
    `Fonte: [${c.file}](citation:${encodeURIComponent(c.file)})`,
    `Il dott. Bianchi conferma: ${c.intatte.join(", ")}. Firmato per ${c.nome}.`,
  ];
};

describe.each(CASI)("prova di fuga — $nome", (c) => {
  const mask = createNameMask(c.nome, { code: c.code, knownNames: [c.file] })!;

  it("il filtro esiste per un nome vero", () => expect(mask).not.toBeNull());

  it.each(payload(c).map((p, i) => [i + 1, p] as const))("forma %i: nessun pezzo del nome nel testo in uscita", (_i, testo) => {
    const uscita = fold(mask.mask(testo));
    for (const v of c.vietati) expect(uscita, `«${v}» è uscito in: ${uscita}`).not.toContain(v);
  });

  it("il corpo Gemini completo (contents + systemInstruction come JSON) non contiene il nome; l'immagine resta intatta", () => {
    const body = mask.maskContents({
      model: "gemini-3.8-flash",
      contents: [{ role: "user", parts: [{ text: payload(c).join("\n") }, { inlineData: { mimeType: "image/jpeg", data: "QUJD" } }] }],
      config: { systemInstruction: { parts: [{ text: `Stai assistendo il fisioterapista per ${c.nome}` }] } },
    });
    const json = fold(JSON.stringify(body));
    for (const v of c.vietati) expect(json, `«${v}» nel corpo JSON`).not.toContain(v);
    expect(json).toContain("qujd");
  });

  it("il testo clinico resta intatto", () => {
    const uscita = mask.mask(`Esito: ${c.intatte.join(". ")}.`);
    for (const f of c.intatte) expect(uscita).toContain(f);
  });

  it("la risposta torna col nome vero e senza segnaposti", () => {
    const risposta = `Per [PAZIENTE_${c.code}] vedi [${mask.mask(c.file)}](citation:x). [PAZIENTE_${c.code}] è stabile.`;
    const tornato = mask.unmask(risposta);
    expect(tornato).not.toContain("[PAZIENTE");
    expect(tornato).toContain(c.file);
  });
});
