// Mascheramento del nome del paziente nel testo che esce verso l'AI.
// È una RIDUZIONE del rischio, non un'anonimizzazione: copre solo il nome scritto dal fisioterapista (`patient_name`), nel TESTO. Non vede le immagini
// (scansioni, foto), né codice fiscale, date di nascita, indirizzi, nomi di altre persone. Ogni occorrenza diventa «[PAZIENTE_<ID paziente>]» e nella
// risposta del modello il segnaposto torna il nome vero (il fisioterapista non vede mai segnaposti). I nomi dei file che contengono il nome si rimettono
// IDENTICI (le citazioni li cercano). Regole e limiti: documento rimosso da NeReDi, vedi la storia Git (commit 857af35, docs/PIANO_MASCHERAMENTO_NOME.md).

const TAG = "PAZIENTE";
// Parole che non sono un nome (un `patient_name` di comodo come «Paziente 1» o «Nuova Sessione» non deve nascondere la parola «paziente»).
const GENERIC = new Set(["paziente", "pazienti", "nuovo", "nuova", "sessione", "anonimo", "anonima", "test", "prova", "demo", "signor", "signora", "sig", "dott"]);
const PARTICLES = new Set(["de", "di", "da", "del", "della", "dello", "dei", "degli", "delle", "dal", "dalla", "van", "von", "la", "lo", "le", "el", "al"]);
// Cognomi e nomi che sono anche parole italiane o termini clinici («globuli rossi», «acidi grassi», «reflesso di Moro», «costa»…): da soli NON si
// mascherano; si mascherano dentro il nome completo o dopo un titolo («Sig. Rossi», «Cognome: Rossi»).
const COMMON = new Set(
  ("rossi rosso rossa bianchi bianco bianca neri nero nera verdi verde grassi grasso grassa basso bassi bassa alto alti costa coste moro mori longo lungo marino " +
    "bruno bruni gallo galli ricci riccio conti conte leone fiore fiori monti monte pace colombo rosa rose piccolo piccoli grande grandi forte forti santo santi " +
    "sordi vecchio vecchi giovane giovani magro magri pesce pesci lupo lupi orso cane cani caro cari bello belli bella dolce dolci fino fini secco secchi sacco " +
    "ferro ferri mano mani testa bocca viola iris stella gioia sole luna luce perla primo mazza pieno piena franco franchi fiorito sano sani chiari chiaro chiara scuro scuri scura giallo gialli gialla grigio grigi grigia azzurro azzurri biondo biondi grosso grossi grossa corto corti corta lunghi tondo tondi pieni vuoto vuoti caldo caldi freddo freddi molle molli duro duri dura dure morbido morbidi tenero teneri regolare regolari liscio lisci ruvido ruvidi vitali vitale sottili sottile spessi spesso spessa larghi largo larga stretti stretto stretta brevi breve lievi lieve gravi grave acuti acuto acuta cronici cronico cronica lenti lento lenta rapidi rapido rapida normali normale ampi ampio ampia piani piano piana netti netto netta nitidi nitido nitida simmetrici simmetrico mobili mobile fissi fisso fissa tesi teso tesa molli piccoli secchi umidi umido umida").split(" "),
);
// «Capelli del paziente: bianchi»: «paziente» dopo una preposizione non è un'etichetta anagrafica ma la fine di un'etichetta clinica.
const OF = "(?:del|della|dello|dei|degli|delle|nel|nella|nei|al|alla|dal|dalla|sul|sulla)";
const TITLE = "(?:sig(?:\\.|ra|na|\\.ra|\\.na)?|signor[ae]?|paziente|pz\\.?|dott(?:\\.|ssa|\\.ssa|ore|oressa)?|dr\\.?|prof(?:\\.|essor[ea]?|\\.ssa|ssa)?|gentile|egregio|nome|cognome)";

// Una lettera → una lettera: senza accento, minuscola, apostrofo unico. Mantiene le LUNGHEZZE, così gli indici trovati sul testo «piegato» valgono sull'originale.
const foldChar = (c: string) => (c === "’" || c === "‘" ? "'" : c.normalize("NFD")[0].toLowerCase()[0]);
const fold = (s: string) => Array.from(s, (c) => (c.length === 1 ? foldChar(c) : c)).join("");
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface NameMask {
  /** Sostituisce il nome nel testo con `[PAZIENTE_<id>]`. `noAlias`: per ciò che finisce in archivio (indice RAG) il nome del file non porta l'alias «-2» (dipende dai file della sessione). */
  mask(text: string, opts?: { noAlias?: boolean }): string;
  /** Dopo la risposta: i nomi di file noti tornano IDENTICI, poi ogni segnaposto torna il nome vero. `json`: il testo è JSON, i valori vanno protetti dagli apici. */
  unmask(text: string, opts?: { json?: boolean }): string;
  /** Maschera i soli campi `text` di un `contents` Gemini (oggetto o elenco); immagini e resto restano intatti. */
  maskContents<T>(contents: T): T;
  /** Il segnaposto che il modello vede al posto del nome (es. «[PAZIENTE_PZ-001]»). */
  readonly tag: string;
}

/** `code`: ID paziente scelto dal fisioterapista, nel segnaposto. `knownNames`: nomi dei file del paziente (le citazioni li cercano: dopo la risposta tornano esatti). */
export function createNameMask(fullName: string | null | undefined, opts: { code?: string | null; knownNames?: string[] } = {}): NameMask | null {
  const typed = (fullName ?? "").normalize("NFC").trim();
  const raw = fold(typed).split(/[\s,;]+/).flatMap((t) => (t.includes("-") ? [t, ...t.split("-")] : [t]));
  const tokens = [...new Set(raw.map((t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")).filter((t) => t.length >= 2 && /\p{L}/u.test(t) && !PARTICLES.has(t) && !GENERIC.has(t)))];
  if (tokens.length === 0) return null;
  const solo = tokens.filter((t) => t.length >= 3 && !COMMON.has(t));
  const titledOnly = tokens.filter((t) => !solo.includes(t));
  const alt = (list: string[]) => list.sort((a, b) => b.length - a.length).map(esc).join("|");
  // Inizio parola; in un testo già serializzato in JSON anche subito dopo un a capo/tab letterale («...\nMario»: la «n» dell'escape non è una lettera della parola).
  const B = "(?:(?<![\\p{L}\\p{N}])|(?<=\\\\[nrt]))";
  const E = "(?![\\p{L}\\p{N}])";
  // 1) due o più parti del nome di seguito, in qualunque ordine («Mario Rossi», «ROSSI, Mario», «Rossi_Mario»), con le particelle in mezzo («De Rossi»);
  // 2) una parte da sola, se non è una parola comune; 3) una parte comune (o di 2 lettere) solo dopo un titolo.
  const any = alt([...tokens]);
  const own = [...new Set(raw.filter((t) => PARTICLES.has(t)))]; // solo le particelle che il fisioterapista ha scritto nel nome: le altre («di», «la») sono parole qualunque
  const part = own.length ? `(?:${alt(own)})(?:[\\s,_\\-]|\\\\[nrt])+` : "(?!)";
  const parts = [tokens.length >= 2 ? `${B}(?:${part}){0,2}(?:${any})(?:(?:[\\s,_\\-]|\\\\[nrt])+(?:${part}){0,2}(?:${any}))+${E}` : "", own.length ? `${B}(?:${part}){1,2}(?:${any})${E}` : "", solo.length ? `${B}(?:${alt([...solo])})${E}` : "", titledOnly.length ? `(?<=${B}(?<!${OF}[\\s*_~\`]+)${TITLE}(?:[^\\p{L}\\p{N}\\\\]|\\\\[nrt"\\\\]|value|valore|(?:del|della)\\s+paziente){0,24})(?:${part}){0,2}(?:${alt([...titledOnly])})${E}|(?<=${B}${OF}[\\s*_~\`]+${TITLE}(?:\\*+|_+|~+|\`+)?[ \\t]+(?:\\*+|_+|~+|\`+)?)(?:${part}){0,2}(?:${alt([...titledOnly])})${E}` : ""].filter(Boolean);
  const re = new RegExp(parts.join("|"), "gu");
  // L'ID nel segnaposto: solo caratteri semplici, e mai se contiene a sua volta il nome.
  const id = (opts.code ?? "").trim().replace(/[^\w.-]/g, "").slice(0, 40);
  const tag = `[${TAG}${id && !tokens.some((t) => fold(id).includes(t)) ? `_${id}` : ""}]`;

  const mask = (input: string) => {
    const text = input.normalize("NFC");
    const f = fold(text);
    let out = "";
    let last = 0;
    for (const m of f.matchAll(re)) {
      const a = m.index ?? 0;
      out += text.slice(last, a) + tag;
      last = a + m[0].length;
    }
    return out + text.slice(last);
  };
  // Nomi di file che contengono il nome: forma mascherata → nome vero, esatto (quello ORIGINALE, anche se scritto con accenti decomposti). Due file che
  // dopo la maschera diventerebbero uguali restano distinguibili: dal secondo in poi l'alias porta «-2», «-3»… prima dell'estensione (mai uno già in uso).
  const byNfc = new Map<string, string>();
  for (const k of opts.knownNames ?? []) if (k && !byNfc.has(k.normalize("NFC"))) byNfc.set(k.normalize("NFC"), k);
  // Partecipano TUTTI i nomi noti, anche quelli senza il nome del paziente: uno chiamato come un segnaposto («[PAZIENTE_PZ-001]_a.pdf») non deve
  // coincidere con un altro mascherato; i nomi invariati vengono per primi e tengono il proprio.
  const masked = [...byNfc].map(([nfc, orig]) => ({ nfc, orig, m: mask(nfc) })).sort((x, y) => Number(x.m !== x.nfc) - Number(y.m !== y.nfc));
  const taken = new Set(masked.map((e) => e.m));
  const seen = new Set<string>();
  const files: Array<[string, string]> = [];
  const aliased: Array<[string, string]> = [];
  for (const e of masked) {
    let alias = e.m;
    if (seen.has(alias)) {
      let n = 2;
      do alias = e.m.replace(/(\.[^.\s\]]*)?$/, `-${n++}$1`);
      while (taken.has(alias));
    }
    seen.add(alias);
    taken.add(alias);
    aliased.push([e.nfc, alias]); // TUTTI i nomi noti (non solo quelli con alias): il più lungo vince, così un nome contenuto in un altro non lo altera
    files.push([alias, e.orig]);
  }
  // Un SOLO passaggio per tutte le sostituzioni di nomi di file (il più lungo prima): un risultato non viene rielaborato dalla sostituzione successiva.
  // Per ogni nome c'è anche la forma con gli apici protetti, perché la chat serializza i documenti in JSON prima di mascherare.
  const esc1 = (v: string) => JSON.stringify(v).slice(1, -1);
  // plain: a→b · both: anche la forma con apici protetti (testo che può essere JSON) · json: il valore va SEMPRE protetto (il testo è un JSON del modello)
  const swap = (pairs: Array<[string, string]>, mode: "plain" | "both" | "json" = "plain", out: (v: string) => string = (v) => v) => {
    const map = new Map<string, string>();
    for (const [a, b] of pairs) {
      map.set(a, mode === "json" ? esc1(b) : b);
      if (mode !== "plain" && esc1(a) !== a) map.set(esc1(a), esc1(b));
    }
    if (map.size === 0) return (t: string) => t;
    const re = new RegExp([...map.keys()].sort((x, y) => y.length - x.length).map(esc).join("|"), "g");
    return (t: string) => t.replace(re, (x) => out(map.get(x) as string));
  };
  const aliasing = swap(aliased, "both");
      // I link delle citazioni portano il nome del file codificato («citation:Rossi%20Mario%20referto.pdf#3», anche con parentesi nel nome): si maschera lì, e si ripristina.
  const onTargets = (text: string, fn: (decoded: string) => string) => {
    let out = "";
    let from = 0;
    for (let at = text.indexOf("(citation:"); at >= 0; at = text.indexOf("(citation:", from)) {
      const start = at + "(citation:".length;
      let end = start;
      for (let depth = 0; end < text.length; end++) {
        const c = text[end];
        if (c === "(") depth++;
        else if (c === ")" && depth-- === 0) break;
        else if (depth === 0 && (c === "#" || /\s/.test(c))) break;
      }
      let rep = text.slice(start, end);
      try {
        rep = encodeURIComponent(fn(decodeURIComponent(rep)));
      } catch {
        /* target non decodificabile: resta com'è */
      }
      out += text.slice(from, start) + rep;
      from = end;
    }
    return out + text.slice(from);
  };
  const maskText = (input: string, o: { noAlias?: boolean } = {}) => {
    const t = o.noAlias ? input.normalize("NFC") : aliasing(input.normalize("NFC"));
    return mask(onTargets(t, (d) => mask(o.noAlias ? d : aliasing(d))));
  };
  const safe = (v: string, json?: boolean) => (json ? JSON.stringify(v).slice(1, -1) : v);
  const tagRe = new RegExp(`\\[\\s*${TAG}(?:_[^\\]]*)?\\s*\\]`, "gi");
  const tagBack = (t: string, json?: boolean) => t.replace(tagRe, () => safe(typed, json));
  // Nel ripristino i nomi di file si mettono al riparo (segnaposto privati) finché non è fatta la sostituzione del nome del paziente: un file chiamato
  // come un segnaposto («[PAZIENTE_PZ-001]_a.pdf») non deve diventare il nome del paziente.
  const unmask = (input: string, o: { json?: boolean } = {}) => {
    const vals: string[] = [];
    const hide = (v: string) => `\uE000${vals.push(v) - 1}\uE001`;
    const reveal = (t: string) => t.replace(/\uE000(\d+)\uE001/g, (_m, i) => vals[Number(i)]);
    const plain = swap(files, "plain", hide);
    const inText = o.json ? swap(files, "json", hide) : plain;
    return reveal(tagBack(inText(onTargets(input, (d) => reveal(tagBack(plain(d))))), o.json));
  };
  const maskContents = <T,>(contents: T): T => {
    const walk = (v: any): any =>
      Array.isArray(v) ? v.map(walk) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "text" && typeof x === "string" ? maskText(x) : k === "inlineData" ? x : walk(x)])) : v;
    return walk(contents);
  };
  return { mask: maskText, unmask, maskContents, tag };
}
