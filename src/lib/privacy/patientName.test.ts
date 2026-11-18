import { describe, it, expect } from "vitest";
import { createNameMask } from "./patientName";

const m = (name: string) => createNameMask(name)!;
const m2 = (name: string, opts: Parameters<typeof createNameMask>[1]) => createNameMask(name, opts)!;

describe("mascheramento del nome del paziente", () => {
  it("il nome completo, in qualunque ordine, maiuscole e virgole, diventa [PAZIENTE]", () => {
    const k = m("Mario Rossi");
    expect(k.mask("Paziente Mario Rossi, 54 anni")).toBe("Paziente [PAZIENTE], 54 anni");
    expect(k.mask("ROSSI MARIO nato a Siena")).toBe("[PAZIENTE] nato a Siena");
    expect(k.mask("Rossi, Mario")).toBe("[PAZIENTE]");
    expect(k.mask("mario   rossi")).toBe("[PAZIENTE]");
  });

  it("«globuli rossi» e simili NON si toccano: un cognome che è anche una parola comune da solo non si maschera", () => {
    const k = m("Mario Rossi");
    expect(k.mask("Globuli rossi 4,5 milioni; GLOBULI ROSSI: nella norma")).toBe("Globuli rossi 4,5 milioni; GLOBULI ROSSI: nella norma");
    expect(m("Anna Grassi").mask("Acidi grassi omega-3 e lipidi grassi")).toBe("Acidi grassi omega-3 e lipidi grassi");
    expect(m("Luca Costa").mask("Frattura della costa; riflesso di Moro")).toBe("Frattura della costa; riflesso di Moro");
    expect(m("Rossi").mask("Globuli rossi bassi")).toBe("Globuli rossi bassi");
  });

  it("la parola comune si maschera dopo un titolo o un'etichetta", () => {
    expect(m("Mario Rossi").mask("Il sig. Rossi lamenta dolore")).toBe("Il sig. [PAZIENTE] lamenta dolore");
    expect(m("Mario Rossi").mask("Cognome: Rossi\nNome: Mario")).toBe("Cognome: [PAZIENTE]\nNome: [PAZIENTE]");
    expect(m("Rossi").mask("Paziente Rossi, 54 anni")).toBe("Paziente [PAZIENTE], 54 anni");
  });

  it("etichette anagrafiche in CSV e JSON: il cognome comune etichettato si maschera, i valori clinici no", () => {
    const k = m("Mario Rossi");
    expect(k.mask("Cognome;Rossi\nNome;Mario")).toBe("Cognome;[PAZIENTE]\nNome;[PAZIENTE]");
    expect(k.mask('{"cognome":"Rossi","nome":"Mario"}')).toBe('{"cognome":"[PAZIENTE]","nome":"[PAZIENTE]"}');
    expect(k.mask("paziente,Rossi")).toBe("paziente,[PAZIENTE]");
    expect(k.mask("Globuli;rossi;4,1\n{\"analita\":\"globuli rossi\"}")).toBe("Globuli;rossi;4,1\n{\"analita\":\"globuli rossi\"}");
  });

  it("etichette dentro un JSON già serializzato (virgolette con escape, come fa la chat): il cognome comune si maschera", () => {
    const k = m("Mario Rossi");
    expect(k.mask(JSON.stringify({ summary: 'Paziente "Rossi", 54 anni' }))).toBe('{"summary":"Paziente \\"[PAZIENTE]\\", 54 anni"}');
    expect(k.mask(JSON.stringify(JSON.stringify({ cognome: "Rossi", nome: "Mario" })))).not.toMatch(/Rossi|Mario/);
    expect(k.mask(JSON.stringify({ s: 'Globuli "rossi" nella norma' }))).toBe(JSON.stringify({ s: 'Globuli "rossi" nella norma' }));
  });

  it("etichetta e cognome separati da a capo/tab serializzati in JSON (\n, \t, \r letterali)", () => {
    const k = m("Mario Rossi");
    for (const sep of ["\n", "\t", "\r\n", " \n "]) {
      const sent = k.mask(JSON.stringify({ summary: `Cognome:${sep}Rossi` }));
      expect(sent).not.toMatch(/Rossi/);
      expect(JSON.parse(sent).summary).toContain("[PAZIENTE]");
    }
    // l'etichetta subito dopo un a capo serializzato («...\nCognome:\nRossi»): la «n» dell'escape non deve nasconderla
    expect(k.mask(JSON.stringify({ s: "54 anni.\nCognome:\nRossi" }))).not.toMatch(/Rossi/);
    expect(k.mask(JSON.stringify({ s: "Esame\trossi" }))).toBe(JSON.stringify({ s: "Esame\trossi" }));
    expect(k.mask(JSON.stringify({ s: "Globuli\nrossi\tbassi" }))).toBe(JSON.stringify({ s: "Globuli\nrossi\tbassi" })); // senza etichetta resta
  });

  it("nome subito dopo un a capo/tab serializzato in JSON (la «n» dell'escape non nasconde l'inizio della parola)", () => {
    const k = m("Mario Rossi");
    for (const sep of ["\n", "\t", "\r\n"]) {
      expect(k.mask(JSON.stringify({ s: `Decorso stabile.${sep}Mario riferisce astenia` }))).not.toMatch(/Mario/);
      expect(k.mask(JSON.stringify({ s: `Esame.${sep}Rossi Mario` }))).not.toMatch(/Rossi|Mario/);
    }
    expect(k.mask(JSON.stringify({ s: "Esame\nrossi bassi" }))).toBe(JSON.stringify({ s: "Esame\nrossi bassi" }));
  });

  it("voce strutturata {category, value}: l'etichetta anagrafica vale per il suo valore; le categorie cliniche no", () => {
    const k = m("Mario Rossi");
    const sent = k.mask(JSON.stringify([{ category: "Cognome", value: "Rossi" }, { category: "Globuli", value: "rossi" }], null, 2));
    expect(JSON.parse(sent)).toEqual([{ category: "Cognome", value: "[PAZIENTE]" }, { category: "Globuli", value: "rossi" }]);
  });

  it("enfasi Markdown attorno all'etichetta e al valore", () => {
    const k = m("Mario Rossi");
    expect(k.mask("Cognome: **Rossi**")).toBe("Cognome: **[PAZIENTE]**");
    expect(k.mask("**Cognome:** Rossi")).toBe("**Cognome:** [PAZIENTE]");
    expect(k.mask("Il sig. **Rossi** riferisce")).toBe("Il sig. **[PAZIENTE]** riferisce");
    expect(k.mask("Globuli **rossi** 4,1 e *rossi*")).toBe("Globuli **rossi** 4,1 e *rossi*");
    expect(k.mask("Cognome: __Rossi__ e __Cognome:__ Rossi, ~~Cognome~~: `Rossi`")).toBe("Cognome: __[PAZIENTE]__ e __Cognome:__ [PAZIENTE], ~~Cognome~~: `[PAZIENTE]`");
    expect(k.mask("Globuli __rossi__ e `rossi` e ~rossi~")).toBe("Globuli __rossi__ e `rossi` e ~rossi~");
    // qualunque punteggiatura/parentesi tra etichetta e valore; una parola vera in mezzo no
    expect(k.mask("Cognome: (Rossi) e Cognome (paziente): Rossi e Nome - [Rossi] e Cognome → Rossi")).toBe("Cognome: ([PAZIENTE]) e Cognome (paziente): [PAZIENTE] e Nome - [[PAZIENTE]] e Cognome → [PAZIENTE]");
    expect(k.mask("Paziente affetto da globuli rossi bassi; Nome dell'esame: rossi")).toBe("Paziente affetto da globuli rossi bassi; Nome dell'esame: rossi");
    expect(k.mask("Dott. (rossi bassi) e Paziente 54 anni rossi")).toBe("Dott. ([PAZIENTE] bassi) e Paziente 54 anni rossi");
  });

  it("«paziente» alla fine di un'etichetta clinica non è un'etichetta anagrafica; «Cognome del paziente: Rossi» sì", () => {
    const k = m("Mario Bianchi");
    expect(k.mask("Capelli del paziente: bianchi")).toBe("Capelli del paziente: bianchi");
    expect(k.mask(JSON.stringify([{ category: "Capelli del paziente", value: "bianchi" }]))).toBe(JSON.stringify([{ category: "Capelli del paziente", value: "bianchi" }]));
    expect(k.mask("Cognome del paziente: Bianchi")).toBe("Cognome del paziente: [PAZIENTE]");
    expect(k.mask("Il paziente Bianchi riferisce")).toBe("Il paziente [PAZIENTE] riferisce");
    // il titolo dopo una preposizione seguito DIRETTAMENTE dal cognome: è il paziente («Anamnesi del paziente Rossi»)
    const r = m("Mario Rossi");
    expect(r.mask("Anamnesi del paziente Rossi: diabete tipo 2")).toBe("Anamnesi del paziente [PAZIENTE]: diabete tipo 2");
    expect(r.mask("Referto della paziente Rossi e Visita al paziente Rossi")).toBe("Referto della paziente [PAZIENTE] e Visita al paziente [PAZIENTE]");
    expect(r.mask("Anamnesi del paziente **Rossi**: diabete tipo 2.")).toBe("Anamnesi del paziente **[PAZIENTE]**: diabete tipo 2.");
    // cognomi che sono aggettivi dell'esame obiettivo: da soli non si toccano, con l'etichetta sì
    const c = m("Anna Chiari");
    expect(c.mask("Toni cardiaci chiari e ritmici; cute e sclere gialle, feci chiare")).toBe("Toni cardiaci chiari e ritmici; cute e sclere gialle, feci chiare");
    expect(c.mask("Cognome: Chiari")).toBe("Cognome: [PAZIENTE]");
    // enfasi Markdown davanti a «paziente»: resta un'etichetta clinica
    expect(k.mask("Capelli del **paziente**: bianchi e del _paziente_: bianchi")).toBe("Capelli del **paziente**: bianchi e del _paziente_: bianchi");
    expect(k.mask(JSON.stringify({ s: "Capelli del **paziente**: bianchi" }))).toBe(JSON.stringify({ s: "Capelli del **paziente**: bianchi" }));
  });

  it("input costruiti per rallentare (molti backslash, escape, punteggiatura) restano veloci", () => {
    const k = m("Mario Rossi");
    const inputs = [("\\".repeat(40) + "Rossi ").repeat(200), ("\\n".repeat(30) + "Rossi ").repeat(200), ('"\\"'.repeat(20) + "Rossi ").repeat(200), (" . ; ".repeat(10) + "Rossi ").repeat(200)];
    for (const t of inputs) {
      const t0 = Date.now();
      k.mask(t);
      expect(Date.now() - t0).toBeLessThan(500);
    }
  });

  it("nome completo su più righe in un testo serializzato in JSON: nessuna parte resta in chiaro", () => {
    const k = m("Mario Rossi");
    for (const sep of ["\n", "\t", "\r\n", " \n"]) {
      const sent = k.mask(JSON.stringify({ s: `Anagrafica: Mario${sep}Rossi e Rossi${sep}Mario` }));
      expect(sent).not.toMatch(/Mario|Rossi/);
    }
  });

  it("particelle e a capo serializzati: «Mario\nDe\nRossi» in JSON non lascia il cognome", () => {
    const k = m("Mario De Rossi");
    for (const sep of ["\n", "\t", "\r\n"]) expect(k.mask(JSON.stringify({ s: `Mario${sep}De${sep}Rossi` }))).not.toMatch(/Mario|Rossi/);
  });

  it("cognomi che sono anche aggettivi clinici non alterano il referto (lista finita: limite noto)", () => {
    expect(m("Carlo Vitali").mask("Paziente Carlo Vitali: parametri vitali nella norma.")).toBe("Paziente [PAZIENTE]: parametri vitali nella norma.");
    expect(m("Giovanni Sottili").mask("Pareti sottili, non ispessite. Sig. Sottili")).toBe("Pareti sottili, non ispessite. Sig. [PAZIENTE]");
  });

  it("una parte del nome che non è una parola comune si maschera anche da sola", () => {
    expect(m("Mario Rossi").mask("Mario riferisce febbre")).toBe("[PAZIENTE] riferisce febbre");
    expect(m("Giulia Ferretti").mask("la sig.ra Ferretti e Giulia")).toBe("la sig.ra [PAZIENTE] e [PAZIENTE]");
  });

  it("parola intera: nomi più lunghi che lo contengono non si toccano", () => {
    const k = m("Mario Rossi");
    expect(k.mask("Marione e Rossini, il Mariotti")).toBe("Marione e Rossini, il Mariotti");
  });

  it("senza accenti, con apostrofi tipografici e decomposti", () => {
    const k = m("Nicolò D'Angelo");
    expect(k.mask("NICOLO D’ANGELO e Nicolò d'angelo")).toBe("[PAZIENTE] e [PAZIENTE]");
    expect(k.mask("Nicolò D'Angelo")).toBe("[PAZIENTE]"); // accento decomposto
    expect(m("Nicolo D'Angelo").mask("Nicolò D'Angelo")).toBe("[PAZIENTE]");
  });

  it("un nome di comodo non è un nome: nessun filtro (e la parola «paziente» resta)", () => {
    expect(createNameMask("Paziente 1")).toBeNull();
    expect(createNameMask("Nuova Sessione")).toBeNull();
    expect(createNameMask("  ")).toBeNull();
    expect(createNameMask(undefined)).toBeNull();
    expect(createNameMask("12")).toBeNull();
  });

  it("un codice come nome si maschera, cifre comprese solo dentro il codice", () => {
    expect(m("P-001").mask("Paziente P-001: valori 001, 12")).toBe("Paziente [PAZIENTE]: valori 001, 12");
  });

  it("l'ID paziente entra nel segnaposto; non si usa se contiene a sua volta il nome o caratteri strani", () => {
    expect(m2("Mario Rossi", { code: "PZ-001" }).mask("Mario Rossi ha febbre")).toBe("[PAZIENTE_PZ-001] ha febbre");
    expect(m2("Mario Rossi", { code: "Rossi-12" }).mask("Mario Rossi")).toBe("[PAZIENTE]"); // l'ID rivelerebbe il cognome
    expect(m2("Mario Rossi", { code: "A]B C" }).mask("Mario Rossi")).toBe("[PAZIENTE_ABC]");
  });

  it("le particelle fanno parte del nome completo: nessun pezzo resta in chiaro e nella risposta il nome non si duplica", () => {
    const k = m("Mario De Rossi");
    expect(k.mask("Paziente Mario De Rossi; De Rossi, Mario; MARIO DE ROSSI")).toBe("Paziente [PAZIENTE]; [PAZIENTE]; [PAZIENTE]");
    expect(k.unmask(k.mask("Paziente Mario De Rossi"))).toBe("Paziente Mario De Rossi");
    expect(m("De Rossi").mask("Paziente De Rossi e globuli rossi")).toBe("Paziente [PAZIENTE] e globuli rossi");
    expect(m("Luca Di Lorenzo").mask("Luca Di Lorenzo, di Lorenzo Luca; di casa")).toBe("[PAZIENTE]; di casa");
  });

  it("nomi di file: tornano IDENTICI dopo la risposta, in qualunque forma (spazi, ordine inverso, nome parziale, estensione)", () => {
    const names = ["Rossi_Mario_emocromo.pdf", "Rossi Mario referto.pdf", "Mario emocromo.pdf", "mario-rossi.PDF", "Emocromo.pdf"];
    const k = m2("Mario Rossi", { code: "PZ-001", knownNames: names });
    const sent = k.mask(names.map((n) => `[DOCUMENTO: ${n}]`).join(" "));
    expect(sent).not.toMatch(/Mario|Rossi|mario/i);
    expect(sent).toContain("[DOCUMENTO: [PAZIENTE_PZ-001]_emocromo.pdf]");
    expect(sent).toContain("[DOCUMENTO: Emocromo.pdf]"); // un nome senza il paziente non cambia
    // il modello cita i nomi che ha ricevuto: tornano esatti, e il resto del segnaposto diventa il nome vero
    const citations = names.map((n) => `[${k.mask(n)}]`).join(" ");
    expect(k.unmask(`Per [PAZIENTE_PZ-001] vedi ${citations}`)).toBe(`Per Mario Rossi vedi ${names.map((n) => `[${n}]`).join(" ")}`);
  });

  it("due file che dopo la maschera sarebbero uguali restano distinguibili: ognuno torna se stesso", () => {
    const names = ["Rossi_Mario_a.pdf", "Mario Rossi_a.pdf", "Rossi Mario_a.pdf"];
    const k = m2("Mario Rossi", { code: "PZ-001", knownNames: names });
    const masked = names.map((n) => k.mask(n));
    expect(new Set(masked).size).toBe(3);
    names.forEach((n, i) => expect(k.unmask(`[${masked[i]}, pag. 2]`)).toBe(`[${n}, pag. 2]`));
    expect(masked.join(" ")).not.toMatch(/Mario|Rossi/);
  });

  it("link delle citazioni nella cronologia: il nome codificato nel target si maschera e si ripristina esatto", () => {
    const names = ["Rossi Mario referto.pdf", "Mario Rossi à l'été.pdf"];
    const k = m2("Mario Rossi", { code: "PZ-001", knownNames: names });
    for (const n of names) {
      const link = `[${n}, pag. 3](citation:${encodeURIComponent(n)}#3)`;
      const sent = k.mask(link);
      expect(decodeURIComponent(sent)).not.toMatch(/Mario|Rossi/);
      expect(k.unmask(sent)).toBe(link);
    }
  });

  it("citazioni con parentesi nel nome del file: il target si maschera per intero e torna identico", () => {
    const n = "Referto (1) Mario Rossi.pdf";
    const k = m2("Mario Rossi", { code: "PZ-001", knownNames: [n] });
    const link = `Vedi [${n}, pag. 3](citation:${encodeURIComponent(n)}#3) e dopo`;
    const sent = k.mask(link);
    expect(decodeURIComponent(sent)).not.toMatch(/Mario|Rossi/);
    expect(k.unmask(sent)).toBe(link);
  });

  it("citazioni con parentesi annidate nel nome del file", () => {
    const n = "Referto ((1)) (b) Mario Rossi.pdf";
    const k = m2("Mario Rossi", { code: "PZ-001", knownNames: [n] });
    const link = `Vedi [x](citation:${encodeURIComponent(n)}#3) e (altro)`;
    const sent = k.mask(link);
    expect(decodeURIComponent(sent)).not.toMatch(/Mario|Rossi/);
    expect(sent.endsWith("#3) e (altro)")).toBe(true);
    expect(k.unmask(sent)).toBe(link);
  });

  it("un file chiamato come un segnaposto non si confonde con uno mascherato", () => {
    const names = ["Mario_a.pdf", "[PAZIENTE_PZ-001]_a.pdf"];
    const k = m2("Mario Rossi", { code: "PZ-001", knownNames: names });
    const masked = names.map((n) => k.mask(n));
    expect(new Set(masked).size).toBe(2);
    names.forEach((n, i) => expect(k.unmask(masked[i])).toBe(n));
  });

  it("ripristino JSON: il valore va sempre protetto, anche se solo il nome vero ha virgolette", () => {
    const k = m2('D"Angelo Mario', { knownNames: ['D"Angelo.pdf'] });
    const sent = k.mask(JSON.stringify({ f: 'D"Angelo.pdf' }));
    expect(sent).not.toMatch(/Angelo|Mario/);
    expect(JSON.parse(k.unmask(sent, { json: true }))).toEqual({ f: 'D"Angelo.pdf' });
  });

  it("sostituzione dei nomi di file in un solo passaggio: un nome contenuto in un altro non lo altera", () => {
    const names = ["Rossi_Mario_a.pdf", "Mario Rossi_a.pdf", "X_Mario Rossi_a.pdf", "X_Rossi_Mario_a.pdf"];
    const k = m2("Mario Rossi", { code: "PZ-001", knownNames: names });
    const masked = names.map((n) => k.mask(n));
    expect(new Set(masked).size).toBe(4);
    names.forEach((n, i) => expect(k.unmask(masked[i])).toBe(n));
  });

  it("nomi di file con virgolette serializzati in JSON prima di mascherare: l'alias si applica e il ripristino è esatto", () => {
    const names = ['Rossi_Mario "referto".pdf', 'Mario Rossi "referto".pdf'];
    const k = m2("Mario Rossi", { code: "PZ-001", knownNames: names });
    const sent = k.mask(JSON.stringify(names.map((fileName) => ({ fileName }))));
    expect(sent).not.toMatch(/Mario|Rossi/);
    expect(JSON.parse(k.unmask(sent, { json: true }))).toEqual(names.map((fileName) => ({ fileName })));
  });

  it("citazione a un file NON noto (altra sessione): il target torna comunque col nome vero", () => {
    const k = m2("Mario Rossi", { code: "PZ-001" });
    const link = "[ref](citation:Mario%20Rossi.pdf#2)";
    const sent = k.mask(link);
    expect(decodeURIComponent(sent)).not.toMatch(/Mario|Rossi/);
    expect(k.unmask(sent)).toBe(link);
  });

  it("alias già in uso: «a-2» scritto davvero non collide con l'alias del secondo file", () => {
    const names = ["Rossi_Mario_a.pdf", "Mario Rossi_a.pdf", "Mario Rossi_a-2.pdf", "Rossi Mario_a.pdf"];
    const k = m2("Mario Rossi", { code: "PZ-001", knownNames: names });
    const masked = names.map((n) => k.mask(n));
    expect(new Set(masked).size).toBe(4);
    names.forEach((n, i) => expect(k.unmask(masked[i])).toBe(n));
  });

  it("il nome del file torna IDENTICO all'originale, anche con accenti decomposti", () => {
    const n = "Nicolo\u0300 Mario referto.pdf";
    const k = m2("Mario Rossi", { knownNames: [n] });
    expect(k.unmask(k.mask(n))).toBe(n);
    expect(k.unmask(k.mask(n.normalize("NFC")))).toBe(n); // lo stesso file scritto composto dal modello o da un altro testo
  });

  it("noAlias (archivio): il nome del file non porta l'alias, quindi non dipende dagli altri file della sessione", () => {
    const k = m2("Mario Rossi", { code: "PZ-001", knownNames: ["Rossi_Mario_a.pdf", "Mario Rossi_a.pdf"] });
    expect(k.mask("Mario Rossi_a.pdf")).toBe("[PAZIENTE_PZ-001]_a-2.pdf");
    expect(k.mask("Mario Rossi_a.pdf", { noAlias: true })).toBe("[PAZIENTE_PZ-001]_a.pdf");
  });

  it("una particella scritta nel nome + un solo pezzo («De Rossi», «Di Lorenzo») si maschera anche senza titolo", () => {
    expect(m("De Rossi").mask("De Rossi")).toBe("[PAZIENTE]");
    expect(m("Mario De Rossi").mask("Il sig. De Rossi e De Rossi")).toBe("Il sig. [PAZIENTE] e [PAZIENTE]");
    expect(m("Mario De Rossi").mask("globuli rossi e de lui")).toBe("globuli rossi e de lui");
    const k = m("Luca Di Lorenzo");
    expect(k.mask("Di Lorenzo")).toBe("[PAZIENTE]");
    expect(k.unmask(k.mask("Di Lorenzo"))).not.toMatch(/Di Luca Di/);
  });

  it("nome scritto in Unicode decomposto: si maschera comunque, sia decomposto sia composto nel testo", () => {
    const k = m("Franc\u0327ois Dupont");
    expect(k.mask("François Dupont e Franc\u0327ois")).toBe("[PAZIENTE] e [PAZIENTE]");
    expect(m("Noe\u0308l Martin").mask("Noël Martin")).toBe("[PAZIENTE]");
    expect(k.unmask("[PAZIENTE]")).toBe("François Dupont"); // il nome vero, composto
  });

  it("nome di file con virgolette in una risposta JSON: torna esatto", () => {
    const name = 'Mario "referto".pdf';
    const k = m2("Mario Rossi", { code: "PZ-001", knownNames: [name] });
    const reply = JSON.stringify({ f: k.mask(name), who: "[PAZIENTE_PZ-001]" });
    expect(JSON.parse(k.unmask(reply, { json: true }))).toEqual({ f: name, who: "Mario Rossi" });
  });

  it("la risposta riceve il nome vero, anche se il modello cambia maiuscole o spazi del segnaposto", () => {
    const k = m("Mario Rossi");
    expect(k.unmask("Per [PAZIENTE] e [paziente] e [ PAZIENTE ]")).toBe("Per Mario Rossi e Mario Rossi e Mario Rossi");
  });

  it("in un JSON il nome vero è protetto dagli apici", () => {
    const k = createNameMask('Mario "Rossi" Bianchi')!;
    const out = k.unmask('{"nome":"[PAZIENTE]"}', { json: true });
    expect(JSON.parse(out)).toEqual({ nome: 'Mario "Rossi" Bianchi' });
  });

  it("maskContents tocca solo i campi text; le immagini e il resto restano uguali", () => {
    const k = m("Mario Rossi");
    const img = { mimeType: "image/jpeg", data: "Mario Rossi" };
    const contents = [{ role: "user", parts: [{ text: "Mario Rossi ha febbre" }, { inlineData: img }] }, { role: "model", parts: [{ text: "ok" }] }];
    const out = k.maskContents(contents);
    expect(out[0].parts[0]).toEqual({ text: "[PAZIENTE] ha febbre" });
    expect(out[0].parts[1].inlineData).toBe(img);
    expect(contents[0].parts[0].text).toBe("Mario Rossi ha febbre"); // l'originale non cambia
    expect(k.maskContents({ role: "user", parts: [{ text: "Rossi Mario" }] })).toEqual({ role: "user", parts: [{ text: "[PAZIENTE]" }] });
  });

  it("testi lunghi o patologici non rallentano (tempo lineare): centinaia di migliaia di caratteri in meno di un secondo", () => {
    const k = m2("Mario De Rossi", { code: "PZ-001", knownNames: ["Rossi Mario referto.pdf"] });
    const texts = ["Mario ".repeat(80000), "de ".repeat(160000), "Emocromo: Hb 13,2 g/dL, globuli rossi 4,5. ".repeat(12000), "Mario, \t_-De ".repeat(40000)];
    for (const t of texts) {
      const t0 = Date.now();
      k.mask(t);
      expect(Date.now() - t0).toBeLessThan(1000);
    }
  });

  it("andata e ritorno: un testo senza il nome resta identico", () => {
    const k = m("Mario Rossi");
    const t = "Emocromo: Hb 13,2 g/dL, globuli rossi 4,5 (4,2-5,4). Creatinina 0,9.";
    expect(k.mask(t)).toBe(t);
    expect(k.unmask(t)).toBe(t);
  });
});
