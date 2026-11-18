// Selezione di pagine scritta a mano («1-3, 7») ↔ elenco ordinato di numeri di pagina. Funzioni pure, provate in pageRanges.test.ts.

export interface ParsedPages {
  /** Pagine valide, uniche e in ordine crescente (vuoto se il testo è vuoto o c'è un errore). */
  pages: number[];
  /** Messaggio in italiano per l'utente; assente se il testo è valido (o vuoto). */
  error?: string;
}

const DASHES = /[‐-―−]/g; // trattini tipografici, meno matematico

/** Analizza «1-3, 7» (virgole o punti e virgola; intervalli con trattino) per un documento di `max` pagine. */
export function parsePageRanges(input: string, max: number): ParsedPages {
  const text = input.replace(DASHES, "-").trim();
  if (!text) return { pages: [] };
  const set = new Set<number>();
  for (const raw of text.split(/[,;]/)) {
    const token = raw.trim();
    if (!token) continue; // «1,,2» e virgole finali si perdonano
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(token);
    if (!m) return { pages: [], error: `«${token}» non è una pagina valida. Scrivi numeri e intervalli, ad esempio 1-3, 7.` };
    const from = Number(m[1]);
    const to = m[2] === undefined ? from : Number(m[2]);
    if (to < from) return { pages: [], error: `L'intervallo ${from}-${to} è al contrario: scrivilo come ${to}-${from}.` };
    for (const n of [from, to]) {
      if (n < 1 || n > max) return { pages: [], error: `La pagina ${n} non esiste: il documento ha ${max} ${max === 1 ? "pagina" : "pagine"}.` };
    }
    for (let p = from; p <= to; p++) set.add(p);
  }
  return { pages: [...set].sort((a, b) => a - b) };
}

/** Scrive un elenco di pagine come «1-3, 7»: le sequenze di almeno 3 pagine consecutive diventano un intervallo. */
export function formatPageRanges(pages: number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    out.push(j - i >= 2 ? `${sorted[i]}-${sorted[j]}` : sorted.slice(i, j + 1).join(", "));
    i = j + 1;
  }
  return out.join(", ");
}
