// PDF sintetici per i test. MAI usare referti reali: qui solo testo inventato.
import { vi } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";

/** Un PDF con una pagina per stringa (font standard: solo caratteri WinAnsi). */
export async function makePdf(pages: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const text of pages) {
    const page = doc.addPage([595, 842]);
    text.split("\n").forEach((line, i) => page.drawText(line, { x: 50, y: 780 - i * 16, size: 11, font }));
  }
  return doc.save();
}

export async function makePdfFile(name: string, pages: string[]): Promise<File> {
  const bytes = await makePdf(pages);
  return new File([bytes.slice()], name, { type: "application/pdf" });
}

// ─── T0.5 — pagine già "espanse" (quello che restituisce expandPdfPages) senza passare da pdf.js/canvas ────────────────
// jsdom non ha canvas: i test sostituiscono expandPdfPages e usano questi costruttori. Il renderer di pagina è INIETTABILE
// (`scanPages(n, render)`): ogni test decide se e con cosa risponde (immagine, null, errore). Tutto testo inventato.

export const LONG_TEXT = "Paziente in follow-up, referto di controllo con valori nella norma e nessuna novità clinica. ";

export const textPage = (n: number, text: string) => ({ pageNum: n, mode: "text" as const, text });
/** Pagina-immagine con byte già pronti (scansione, senza text layer). */
export const imagePage = (n: number) => ({ pageNum: n, mode: "image" as const, inlineData: { mimeType: "image/jpeg", data: `P${n}` } });
/** Pagine-immagine «pigre»: i byte arrivano solo chiamando `render` (come in produzione dopo la conferma D4). */
export const scanPages = (n: number, render: () => Promise<string | null>) =>
  Array.from({ length: n }, (_, i) => ({ pageNum: i + 1, mode: "image" as const, render }));
/** Insieme di pagine con `release` e (opzionale) `totalPages`, come ExpandedPages. */
export const lazyPages = (assets: object[], extra: { totalPages?: number } = {}) => {
  const release = vi.fn(async () => {});
  return Object.assign([...assets], { release, ...extra });
};

/** Documento lungo sintetico: `pages` pagine di `chars` caratteri (default 60 × 3000, il caso T5.8). */
export const longDocumentPages = (pages = 60, chars = 3000) =>
  Array.from({ length: pages }, (_, i) => `p${i + 1} ${"Il paziente non presenta alcuna novità clinica. ".repeat(Math.ceil(chars / 40))}`.slice(0, chars));
/** Testo con pochissime vocali: il tipo di testo «cifrato» che l'euristica deve scartare. */
export const cipheredText = (len = 400) => "xkqzt wrbvn cdfgh ".repeat(Math.ceil(len / 18)).slice(0, len);
/** Tabella appiattita dal PDF: celle su righe separate, senza struttura. */
export const flattenedTable = () => ["Esame", "Valore", "Unità", "Hb", "10,2", "g/dL", "Leucociti", "6.400", "/µL"].join("\n");

/** CSV/testo UTF-8 → base64 corretto anche con accenti (btoa da solo fallisce sopra Latin-1). */
export function utf8Base64(s: string): string {
  let bin = "";
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin);
}
