// Riferimenti di pagina dei chunk RAG (T5.10). Logica pura, senza Deno né rete: testata in pages.test.ts.

export interface PageMarker {
  pos: number;
  page: number;
}

// Indice delle pagine: posizione (carattere) di ogni marcatore di pagina nel testo pulito, con il numero di pagina.
// Gestisce i DUE formati prodotti dalla pipeline PDF:
//   [Pagina N] / [Pagina N (OCR)]  (estrazione diretta pdf.js / OCR)
//   --- Pagina N ---               (vecchio flusso a chunk, ormai rimosso: resta per i testi già in archivio)
// Vuoto se il documento non ha marcatori (CSV/TXT): i chunk restano senza pagina (page_start/end = null).
export function buildPageIndex(clean: string): PageMarker[] {
  const markers: PageMarker[] = [];
  const re = /\[Pagina (\d+)(?: \(OCR\))?\]|--- Pagina (\d+) ---/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean)) !== null) {
    const page = Number(m[1] ?? m[2]);
    if (Number.isFinite(page)) markers.push({ pos: m.index, page });
  }
  return markers;
}

// Pagina attiva a una data posizione: il numero dell'ultimo marcatore con pos <= target.
// null se non ci sono marcatori (documento senza pagine) OPPURE se la posizione precede il primo marcatore: è il caso
// dell'intestazione dei dati validati, che non appartiene a nessuna pagina (prima finiva sulla pagina del primo marcatore,
// cioè «pagina 1»). Una pagina senza marcatore (non letta) non viene mai attribuita a un'altra: il testo che la segue
// appartiene al marcatore successivo, quello che la precede al precedente.
export function pageForPos(markers: PageMarker[], target: number): number | null {
  let page: number | null = null;
  for (const mk of markers) {
    if (mk.pos <= target) page = mk.page;
    else break;
  }
  return page;
}
