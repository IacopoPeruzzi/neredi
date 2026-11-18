// T6.3 — Stato dell'indicizzazione per la ricerca nei documenti (RAG), visibile al fisioterapista invece del silenzio.
// L'indicizzazione può fallire, oppure coprire solo l'inizio di un documento molto lungo (tetto di chunk/caratteri): in entrambi i
// casi i DATI VALIDATI restano comunque nel contesto della chat, ma il testo non coperto non è ritrovabile dalla ricerca.

export interface IndexingStatus {
  status: "partial" | "failed";
  detail: string;
}

const MARKER = /\[Pagina (\d+)(?: \(OCR\))?\]/g;

/** Ultimo numero di pagina il cui marcatore sta entro `pos` caratteri (null se il testo non ha pagine o `pos` precede la prima). */
function pageAt(text: string, pos: number): number | null {
  let page: number | null = null;
  for (const m of text.matchAll(MARKER)) {
    if (m.index! > pos) break;
    page = Number(m[1]);
  }
  return page;
}

function totalPages(text: string): number | null {
  let max: number | null = null;
  for (const m of text.matchAll(MARKER)) max = Math.max(max ?? 0, Number(m[1]));
  return max;
}

// Il server indicizza il testo NORMALIZZATO (CRLF→LF e trim): le posizioni si confrontano sulla stessa normalizzazione.
const clean = (t: string) => t.replace(/\r\n/g, "\n").trim();

/**
 * @param original  intestazione + testo integrale PRIMA di ogni troncamento (serve per il totale delle pagine e per sapere se l'app ha tagliato)
 * @param sent      testo effettivamente inviato all'indicizzazione (prefisso di `original`)
 * @param indexedUntil fino a quale carattere del testo normalizzato inviato il server ha indicizzato (assente: server non aggiornato →
 *                     si assume tutto quello che è stato inviato)
 */
export function indexingStatus(args: { ok: boolean; original: string; sent: string; indexedUntil?: number }): IndexingStatus | undefined {
  if (!args.ok) {
    return { status: "failed", detail: "Indicizzazione non riuscita: il documento non è ritrovabile dalla ricerca. I dati validati restano nel contesto della chat; rivalidalo per riprovare." };
  }
  const original = clean(args.original);
  const sent = clean(args.sent);
  const covered = Math.min(args.indexedUntil ?? sent.length, sent.length);
  if (covered >= original.length) return undefined;
  const last = pageAt(sent, covered);
  const total = totalPages(original);
  const where =
    last !== null && total !== null
      ? `fino a pagina ${last} di ${total}`
      : `circa il ${Math.max(1, Math.floor((covered / original.length) * 100))}% del testo`;
  return {
    status: "partial",
    detail: `Documento molto lungo: la ricerca nei documenti copre solo la prima parte (${where}). Il resto non è ritrovabile dalla ricerca; i dati validati restano nel contesto della chat.`,
  };
}
