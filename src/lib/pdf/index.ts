// Re-export PDF pipeline (preprocess, aiCall) + `analyzeDocuments`, unica entry point attiva.

export * from "./pdfPreprocess";
export * from "./aiCall";

// ── Convenience wrapper per sensing phase ────────────────────────────────

import type { FileData, DocumentAnalysis, ExtractedItem, DocType, ExtractionReport } from "@/types";
import { callGeminiOnce, AiCallError } from "./aiCall";
import type { NameMask } from "../privacy/patientName";
import {
  expandPdfPages,
  looksLikeCheckboxForm,
  looksLikeSusceptibilityTable,
  looksLikeCipheredText,
  renderPagesAsJpeg,
  PDF_DEFAULTS,
  UNPROCESSABLE_PAGE_TEXT,
  type ExpandedPages,
} from "./pdfPreprocess";
import { downscaleImage } from "./imageResize";
import { MODEL_PDF_TEXT, MODEL_PDF_IMAGE } from "@/config/constants";
import { generateId } from "@/lib/utils/ids";
import { toSortableDate } from "@/lib/utils/format";
import { formatPageRanges } from "@/lib/utils/pageRanges";

/** Esito dell'OCR di una pagina: il testo, oppure il motivo per cui non c'è (`stop` = inutile proseguire con le altre pagine). */
interface OcrResult {
  text: string;
  failure?: string;
  stop?: boolean;
}

// Motivo leggibile di un errore AI, usato nei messaggi di «documento non letto».
function describeAiFailure(e: unknown): { failure: string; stop: boolean } {
  if (e instanceof AiCallError) {
    switch (e.kind) {
      case "credits":
        return { failure: "crediti AI esauriti", stop: true };
      case "auth":
        return { failure: "accesso scaduto: accedi di nuovo", stop: true };
      case "rate_limit":
        return { failure: "troppe richieste al servizio AI: riprova tra poco", stop: true };
      case "server":
      case "network":
        return { failure: "servizio AI non raggiungibile", stop: false };
      default:
        return { failure: `errore del servizio AI (${e.status})`, stop: false };
    }
  }
  return { failure: "errore imprevisto", stop: false };
}

// OCR di una singola pagina-immagine via Gemini vision (MODEL_PDF_IMAGE).
// Task meccanico: temperatura bassa, no thinking. Nessun retry automatico (T5.7): l'esito è classificato e l'utente può
// rileggere le pagine mancanti. Una risposta vuota senza errore NON si considera «pagina letta».
async function ocrImagePage(inlineData: { mimeType: string; data: string }, model: string = MODEL_PDF_IMAGE): Promise<OcrResult> {
  try {
    const text = await callGeminiOnce({
      model,
      contents: {
        role: "user",
        parts: [
          {
            text:
              "Trascrivi FEDELMENTE tutto il testo presente in questa pagina scansionata " +
              "(referto/documento medico). Riporta solo il testo, mantenendo numeri, " +
              "unità di misura e valori esattamente come appaiono. Niente commenti.",
          },
          { inlineData },
        ],
      },
      temperature: 0.1,
      disableThinking: true,
    });
    return text.trim() ? { text } : { text: "", failure: "nessun testo riconosciuto" };
  } catch (e) {
    console.warn("[ocrImagePage] OCR pagina fallito:", e);
    return { text: "", ...describeAiFailure(e) };
  }
}

// Concorrenza OCR: poche pagine in parallelo per essere più veloci della serie pura
// restando ben sotto il limite di concorrenza dell'edge function ai-proxy.
const OCR_CONCURRENCY = 3;

/** Oltre questo numero di pagine l'analisi chiede conferma (decisione D4, 14/10/2026): fino a 20 pagine si analizza tutto da soli. */
export const LONG_DOC_PAGES = 20;
/** Testo massimo (caratteri) di UN gruppo di pagine inviato all'estrazione; un documento più lungo si analizza a gruppi. */
const SUMMARY_BODY_CAP = 40000;
/** Tetto di sicurezza: oltre questi gruppi (~1 milione di caratteri) il resto non si analizza e il rapporto lo dichiara. */
const MAX_EXTRACTION_GROUPS = 25;
/** Stima del testo di una pagina letta con OCR, solo per il preventivo delle chiamate. */
const EST_CHARS_PER_OCR_PAGE = 2500;

// Gruppi di estrazione previsti: quelli veri del testo digitale (stesso algoritmo dell'analisi) più una stima per le pagine OCR.
function estimateGroups(digitalText: string, ocrPages: number): number {
  const digital = digitalText ? splitIntoGroups(digitalText).groups.length : 0;
  const perGroup = Math.max(1, Math.floor(SUMMARY_BODY_CAP / EST_CHARS_PER_OCR_PAGE));
  return Math.max(1, digital + Math.ceil(ocrPages / perGroup));
}

/** Ciò che serve a decidere se analizzare per intero un documento lungo. */
export interface LongDocumentInfo {
  fileName: string;
  totalPages: number;
  ocrPages: number;
  /** Chiamate AI previste (OCR + classificazione + gruppi di estrazione + eventuale sintesi finale). */
  estimatedCalls: number;
  /** Se si rifiuta, si analizzano solo le prime pagine. */
  firstPages: number;
  /** Il documento supera il tetto di pagine leggibili: oltre `cappedAt` le pagine non vengono lette in nessun caso. */
  cappedAt?: number;
}

export interface OcrProgress {
  // pagine OCR completate / totale pagine OCR da fare
  onProgress?: (done: number, total: number) => void;
  // Documento con più di LONG_DOC_PAGES pagine: true = analizza tutto, false = solo le prime LONG_DOC_PAGES. Assente = tutto.
  confirm?: (info: LongDocumentInfo) => Promise<boolean>;
  fileName?: string;
  // Se ritorna true fra un batch e l'altro, l'OCR si ferma e restituisce il testo
  // parziale: serve a non proseguire su un documento che l'utente ha eliminato.
  shouldAbort?: () => boolean;
  // Modello per la trascrizione delle pagine scansionate. Assente = quello di sempre (MODEL_PDF_IMAGE). Lo si imposta solo nelle riletture chieste dal fisioterapista.
  ocrModel?: string;
}

// I marcatori `[Pagina N]` delimitano le pagine nel testo integrale: un'occorrenza dentro il CONTENUTO di una pagina (es. un
// referto che cita «[Pagina 2]») ne altererebbe la scomposizione (rilettura delle pagine, rilevamento di moduli/antibiogrammi).
// Si neutralizza nel corpo scrivendo `[ Pagina N` (resta leggibile).
function neutralizePageMarkers(body: string): string {
  return body.replace(/\[Pagina (\d)/g, "[ Pagina $1");
}

interface OcrBatchResult {
  textByPage: Map<number, string>; // pagine lette: blocco «[Pagina N (OCR)]…»
  ok: Set<number>;
  attempted: Set<number>;
  failure?: string; // primo motivo di fallimento
}

// OCR di un insieme di pagine in piccoli batch concorrenti. Si ferma se `shouldAbort` o se un errore dice che è inutile
// proseguire (crediti finiti, accesso scaduto, troppe richieste): le pagine non tentate restano «saltate».
async function ocrPagesBatched(
  pages: Array<{ pageNum: number; inlineData?: { mimeType: string; data: string }; render?: () => Promise<string | null> }>,
  opts: OcrProgress,
): Promise<OcrBatchResult> {
  const res: OcrBatchResult = { textByPage: new Map(), ok: new Set(), attempted: new Set() };
  const total = pages.length;
  let done = 0;
  let stop = false;
  if (total > 0) opts.onProgress?.(0, total);
  for (let i = 0; i < pages.length; i += OCR_CONCURRENCY) {
    if (opts.shouldAbort?.() || stop) break;
    await Promise.all(
      pages.slice(i, i + OCR_CONCURRENCY).map(async (p) => {
        res.attempted.add(p.pageNum);
        // T5.11: con il rendering pigro l'immagine nasce qui e muore con la chiamata (mai tutte le pagine in memoria).
        // Un rendering che fallisce blocca solo QUELLA pagina (resta «non letta»): le altre del batch finiscono prima del rilascio.
        const img = p.inlineData ?? (await p.render?.().then((d) => (d ? { mimeType: "image/jpeg", data: d } : undefined)).catch(() => undefined));
        const ocr = img ? await ocrImagePage(img, opts.ocrModel) : { text: "", failure: "pagina non renderizzabile", stop: false };
        if (ocr.text.trim()) {
          res.textByPage.set(p.pageNum, `[Pagina ${p.pageNum} (OCR)]\n${neutralizePageMarkers(ocr.text.trim())}`);
          res.ok.add(p.pageNum);
        } else {
          res.failure ??= ocr.failure;
          if (ocr.stop) stop = true;
        }
        done++;
        opts.onProgress?.(done, total);
      }),
    );
  }
  return res;
}

// Estrae il testo da un PDF con fallback OCR: pagine con testo selezionabile via pdf.js,
// pagine scansionate via Gemini vision. NESSUN limite artificiale di pagine: si processano
// TUTTE le pagine scansionate (entro il safety cap MAX_TOTAL_PAGES di expandPdfPages, ~800).
// Costo contenuto: l'OCR scatta solo sulle pagine senza testo; le pagine testuali sono gratis.
// Le OCR girano in piccoli batch concorrenti, con progress per non bloccare la UI.
async function extractPdfTextWithOcr(b64: string, opts: OcrProgress = {}): Promise<{ text: string; report: ExtractionReport; failure?: string }> {
  // expandPdfPages: per ogni pagina decide text (testo selezionabile) o image (render JPEG).
  const allPages = await expandPdfPages(b64, { lazyImages: true });
  try {
    return await readExpandedPages(allPages, opts);
  } finally {
    await allPages.release?.(); // chiude il documento pdf.js (memoria del worker)
  }
}

async function readExpandedPages(allPages: ExpandedPages, opts: OcrProgress): Promise<{ text: string; report: ExtractionReport; failure?: string }> {
  const totalPages = allPages.totalPages ?? allPages.length;

  // Documento lungo (> LONG_DOC_PAGES): una sola conferma con i numeri. Rifiutata → si leggono solo le prime pagine e le altre
  // risultano «saltate» (rapporto + avviso in validazione), ripetibili con «Rileggi pagine mancanti».
  let limit = allPages.length;
  if (allPages.length > LONG_DOC_PAGES && opts.confirm) {
    const ocrCount = allPages.filter((p) => p.mode === "image" && (!!p.inlineData || !!p.render)).length;
    const digitalText = allPages.filter((p) => p.mode === "text" && p.text).map((p) => `[Pagina ${p.pageNum}]\n${p.text}`).join("\n\n");
    const groups = estimateGroups(digitalText, ocrCount);
    const ok = await opts.confirm({
      fileName: opts.fileName ?? "",
      totalPages,
      cappedAt: totalPages > allPages.length ? allPages.length : undefined,
      ocrPages: ocrCount,
      estimatedCalls: ocrCount + 1 + groups + (groups > 1 ? 1 : 0),
      firstPages: LONG_DOC_PAGES,
    });
    if (!ok) limit = LONG_DOC_PAGES;
  }
  const pages = allPages.filter((p) => p.pageNum <= limit);

  // Testo selezionabile: subito disponibile, ordine preservato per pageNum.
  const textByPage = new Map<number, string>();
  for (const p of pages) {
    if (p.mode === "text" && p.text) textByPage.set(p.pageNum, `[Pagina ${p.pageNum}]\n${neutralizePageMarkers(p.text)}`);
    // Scansione con timbro/firma: il testo digitale è solo il ripiego se l'OCR della pagina non produce nulla.
    else if (p.mode === "image" && p.overlayText) textByPage.set(p.pageNum, `[Pagina ${p.pageNum}]\n${neutralizePageMarkers(p.overlayText)}`);
  }

  // Pagine da OCR (scansionate).
  const ocrPages = pages.filter(
    (p) => p.mode === "image" && (!!p.inlineData || !!p.render),
  );
  // Elabora le pagine OCR in batch concorrenti (ordine ricomposto più sotto via Map).
  const { textByPage: ocrText, ok: ocrOk, attempted, failure } = await ocrPagesBatched(ocrPages, opts);
  for (const [n, t] of ocrText) textByPage.set(n, t);

  // Rapporto di lettura (T5.4): cosa è stato davvero letto e cosa no.
  const failedPages: number[] = [];
  const skippedPages: number[] = [];
  let textPages = 0;
  for (const p of pages) {
    if (p.mode === "text") {
      if (p.text === UNPROCESSABLE_PAGE_TEXT) failedPages.push(p.pageNum);
      else textPages++;
    } else if (!ocrOk.has(p.pageNum)) {
      (attempted.has(p.pageNum) ? failedPages : skippedPages).push(p.pageNum);
    }
  }
  for (let n = limit + 1; n <= totalPages; n++) skippedPages.push(n); // non lette per scelta (conferma rifiutata) o oltre il tetto di pagine
  const report: ExtractionReport = { pagesTotal: totalPages, textPages, ocrPages: ocrOk.size, failedPages, skippedPages };

  // Ricompone nell'ordine delle pagine.
  const text = pages
    .map((p) => textByPage.get(p.pageNum))
    .filter((s): s is string => !!s)
    .join("\n\n")
    .trim();
  return { text, report, failure };
}

/** Inserisce (o sostituisce) i blocchi `[Pagina N …]` nel testo integrale, tenendo l'ordine delle pagine. */
export function mergePageBlocks(previous: string, blocks: Map<number, string>): string {
  const entries: Array<{ n: number; text: string }> = [];
  for (const seg of previous.split(/\n\n(?=\[Pagina \d+(?: \(OCR\))?\]\n)/)) {
    if (!seg.trim()) continue;
    const m = /^\[Pagina (\d+)/.exec(seg);
    entries.push({ n: m ? Number(m[1]) : 0, text: seg });
  }
  for (const [n, text] of blocks) {
    const i = entries.findIndex((e) => e.n === n);
    if (i >= 0) entries[i] = { n, text };
    else entries.push({ n, text });
  }
  return entries
    .map((e, i) => ({ ...e, i }))
    .sort((a, b) => a.n - b.n || a.i - b.i)
    .map((e) => e.text)
    .join("\n\n")
    .trim();
}

export interface RereadResult {
  text: string;
  extraction: ExtractionReport;
  /** Motivo del primo fallimento, se ce n'è stato uno. */
  failure?: string;
}

/**
 * T5.7 — «Rileggi pagine mancanti»: rilegge con OCR SOLO le pagine non lette (`failedPages` + `skippedPages`) di un documento già
 * analizzato e le inserisce nel testo integrale al loro posto (marcatori `[Pagina N (OCR)]`). Nessun retry automatico: se una
 * pagina fallisce di nuovo resta tra quelle non lette. Il chiamante decide se rifare l'analisi sul testo completato.
 */
export async function rereadPages(
  file: FileData,
  previous: { text: string; extraction: ExtractionReport },
  opts: OcrProgress = {},
): Promise<RereadResult> {
  const { extraction } = previous;
  const unchanged: RereadResult = { text: previous.text, extraction };
  const wanted = [...new Set([...(extraction.failedPages ?? []), ...(extraction.skippedPages ?? [])])]
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= extraction.pagesTotal)
    .sort((a, b) => a - b);
  if (wanted.length === 0) return unchanged;

  const isPdf = (file.mimeType || "").includes("pdf") || file.name.toLowerCase().endsWith(".pdf");
  // Stessa regola per pagina dell'analisi: testo digitale dove è leggibile (gratis), OCR solo dove serve.
  const assets = isPdf
    ? await expandPdfPages(file.data, { onlyPages: wanted })
    : [{ pageNum: 1, mode: "image" as const, inlineData: { mimeType: file.mimeType, data: file.data } }];
  const blocks = new Map<number, string>();
  const textRead = new Set<number>();
  const images: Array<{ pageNum: number; inlineData: { mimeType: string; data: string } }> = [];
  for (const a of assets) {
    if (a.mode === "text") {
      if (a.text && a.text !== UNPROCESSABLE_PAGE_TEXT) {
        blocks.set(a.pageNum, `[Pagina ${a.pageNum}]\n${neutralizePageMarkers(a.text)}`);
        textRead.add(a.pageNum);
      }
    } else if (a.inlineData) {
      images.push({ pageNum: a.pageNum, inlineData: a.inlineData });
    }
  }
  // Tante pagine da leggere con OCR = stessa conferma dell'analisi di un documento lungo.
  if (images.length > LONG_DOC_PAGES && opts.confirm) {
    const ok = await opts.confirm({
      fileName: opts.fileName ?? file.name,
      totalPages: extraction.pagesTotal,
      ocrPages: images.length,
      // OCR + classificazione + gruppi dell'intero testo (quello già letto più le pagine di testo digitale e le OCR attese) + sintesi
      estimatedCalls: images.length + 1 + estimateGroups([previous.text, ...blocks.values()].filter(Boolean).join("\n\n"), images.length) + 1,
      firstPages: LONG_DOC_PAGES,
    });
    if (!ok) return unchanged;
  }
  const { textByPage, ok, attempted, failure } = await ocrPagesBatched(images, opts);
  for (const [n, t] of textByPage) blocks.set(n, t);

  const failedPages: number[] = [];
  const skippedPages: number[] = [];
  for (const n of wanted) {
    if (ok.has(n) || textRead.has(n)) continue;
    (attempted.has(n) ? failedPages : skippedPages).push(n); // non renderizzata o non tentata = saltata
  }
  return {
    text: mergePageBlocks(previous.text, blocks),
    extraction: { ...extraction, textPages: extraction.textPages + textRead.size, ocrPages: extraction.ocrPages + ok.size, failedPages, skippedPages },
    failure,
  };
}

// Decodifica il contenuto testuale di file testuali (CSV/TXT/MD) da base64.
// Per i PDF/immagini il testo non è disponibile qui (estratto altrove); torna "".
// UTF-8 (BOM escluso); se i byte non sono UTF-8 valido (tipico di un CSV esportato da Excel) si ripiega su Windows-1252,
// così «àèéìòù» arrivano intatte invece che come caratteri corrotti. Base64 non valido → errore (il documento va in `hasError`,
// invece di passare al modello un finto testo).
function decodeTextContent(file: FileData): string {
  const mimeType = file.mimeType || "application/octet-stream";
  const name = file.name.toLowerCase();
  const isText =
    mimeType.startsWith("text/") ||
    name.endsWith(".csv") ||
    name.endsWith(".txt") ||
    name.endsWith(".md");
  if (!isText) return "";
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0));
  } catch {
    throw new Error("Testo non decodificabile (contenuto non valido)");
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

// Classifica il documento (tipo/sottotipo). Porta la logica da didi_allcloud_cloudflare:
// JSON-mode, no thinking, sui primi 3000 caratteri. Non bloccante (fallback altro).
async function classifyDocument(
  file: FileData,
  textContent: string,
  nameMask?: NameMask | null,
): Promise<DocType> {
  if (!textContent) return null;
  const prompt = `Analizza questo documento e rispondi ESCLUSIVAMENTE con un oggetto JSON valido:
{"tipo":"medico","sottotipo":"cartella_clinica","confidenza":0.9}
I valori ammessi per sottotipo: "cartella_clinica", "referto", "altro".
Documento (primi 3000 caratteri):
${textContent.slice(0, 3000)}`;
  try {
    const response = await callGeminiOnce({
      model: MODEL_PDF_TEXT,
      contents: { role: "user", parts: [{ text: prompt }] },
      temperature: 0.1,
      responseMimeType: "application/json",
      disableThinking: true,
      nameMask,
    });
    const parsed = JSON.parse(response.replace(/```json\s*|```\s*/gi, "").trim());
    return {
      tipo: "medico",
      sottotipo: ["cartella_clinica", "referto"].includes(parsed.sottotipo) ? parsed.sottotipo : "altro",
      confidenza: typeof parsed.confidenza === "number" ? parsed.confidenza : 0.5,
    };
  } catch {
    return null;
  }
}

// Costruisce il prompt di estrazione.
// Porta i prompt esatti da didi_allcloud_cloudflare (index.tsx ~4348-4388).
/**
 * Numeri delle pagine il cui testo soddisfa `predicate`. Il testo estratto ha
 * marcatori [Pagina N] / [Pagina N (OCR)]: si splitta su quelli e si valuta pagina
 * per pagina. Usato per le pagine che vanno LETTE COME IMMAGINE perché il testo
 * piatto ne perde la struttura: moduli con checkbox e tabelle di sensibilità.
 */
function detectPageNums(textContent: string, predicate: (pageText: string) => boolean): number[] {
  if (!textContent) return [];
  const pages: number[] = [];
  const re = /\[Pagina (\d+)(?: \(OCR\))?\]\n?([\s\S]*?)(?=\[Pagina \d+(?: \(OCR\))?\]|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(textContent)) !== null) {
    const pageNum = Number(m[1]);
    const pageText = (m[2] || "").trim();
    if (pageText && Number.isFinite(pageNum) && predicate(pageText)) {
      pages.push(pageNum);
    }
  }
  return [...new Set(pages)];
}

const CHECKBOX_INSTRUCTION =
  "\n\n[ISTRUZIONE IMPORTANTE — MODULI CON CASELLE DI SPUNTA]\n" +
  "Alcune delle immagini allegate sono PAGINE DI MODULI con caselle di spunta (checkbox). " +
  "Per queste pagine, determina lo stato di OGNI casella GUARDANDO L'IMMAGINE:\n" +
  "- Casella con una X / ✓ / ☑ = SELEZIONATA (crocettata).\n" +
  "- Casella vuota (□) = NON selezionata.\n" +
  "- NON dedurre lo stato delle caselle dal solo testo: il layout del modulo può separare " +
  "le etichette dai segni di spunta. Usa l'immagine come fonte primaria.\n" +
  "- Riporta SOLO le voci effettivamente selezionate; NON includere le voci NON spuntate.\n" +
  "Per le pagine senza immagini allegate (solo testo), NON assumere che una voce sia " +
  "selezionata solo perché compare nel testo.";

const IMAGE_DOCUMENT_INSTRUCTION =
  "\n\n[ISTRUZIONE — IL DOCUMENTO È UN'IMMAGINE]\n" +
  "Questo documento è una foto o scansione (es. un referto). Il testo qui sopra è una " +
  "TRASCRIZIONE automatica dell'immagine allegata e può contenere errori, specie su ciò " +
  "che nell'immagine è posizione o simbolo (colonne di valori, frecce ↑/↓, segni +/-). " +
  "Per questi elementi considera l'IMMAGINE la fonte di verità e correggi la trascrizione " +
  "di conseguenza. Se l'immagine è illeggibile o non è un documento clinico, dichiaralo " +
  "nella sintesi invece di ipotizzarne il contenuto.";

// Budget delle immagini di pagina allegate al prompt di estrazione.
//
// Le pagine sono rese a scala 2.5: ogni JPEG è pesante, e senza un tetto un documento
// pieno di moduli saturerebbe il contesto multimodale e il costo in token. Il tetto
// però NON può cadere sulle tabelle di sensibilità: perdere una pagina di modulo è
// un'omissione che il fisioterapista vede in validazione (una casella spuntata che manca),
// perdere un antibiogramma è un'affermazione sbagliata che sembra giusta.
// Quindi: gli antibiogrammi prendono quello che serve, i moduli riempiono il resto.
// Pagine allegate come immagine per UNA chiamata di estrazione (anche «Ri-analizza guardando le pagine»: i gruppi si spezzano per rispettarlo).
const MAX_PAGE_IMAGES = 6;
const MAX_FORM_IMAGES = 3;

const SUSCEPTIBILITY_INSTRUCTION =
  "\n\n[ISTRUZIONE CRITICA — ANTIBIOGRAMMI E TABELLE DI SENSIBILITÀ]\n" +
  "Alcune delle immagini allegate sono TABELLE DI SENSIBILITÀ (antibiogramma). Il testo " +
  "estratto da queste pagine è INAFFIDABILE: la griglia viene appiattita e la sigla R/I/S " +
  "si stacca dalla riga del farmaco a cui appartiene.\n" +
  "- Leggi lo stato di OGNI farmaco GUARDANDO L'IMMAGINE, seguendo la sua riga fino alla " +
  "colonna della sigla. R = Resistente, I = Intermedio, S = Sensibile.\n" +
  "- NON dedurre MAI R/I/S dal solo testo e NON indovinare: un farmaco Sensibile riportato " +
  "come Resistente è un errore clinicamente pericoloso.\n" +
  "- Riporta TUTTI i farmaci elencati, nessuno escluso, con lo stato esatto letto dalla riga. " +
  "Usa i nomi in italiano come compaiono nel referto (es. Tigeciclina, non Tigecycline).\n" +
  "- Se una riga non è leggibile con certezza, scrivi esplicitamente 'non leggibile' per " +
  "quel farmaco invece di ipotizzarne lo stato.";

/** Istruzione per le pagine allegate su richiesta del fisioterapista: dice quali pagine sono e come leggerle INSIEME al testo. */
function forcedImagesInstruction(pages: number[]): string {
  return (
    `Le immagini allegate, nell'ordine, sono le pagine ${pages.join(", ")} del documento, mostrate perché il testo estratto può aver perso la struttura ` +
    "(tabelle, colonne, righe, riquadri, caselle di spunta). Leggile INSIEME al testo: usa l'immagine per capire la struttura e a quale riga o colonna " +
    "appartiene ogni valore; usa il testo per i caratteri esatti. Se testo e immagine non concordano su una cifra o una sigla, riporta quella leggibile " +
    "con certezza; se non è certa, scrivi «non leggibile» invece di ipotizzarla."
  );
}

function buildExtractionPrompt(
  file: FileData,
  textContent: string,
  // Pagine da leggere COME IMMAGINE, con le istruzioni che spiegano al modello perché
  // il testo di quelle pagine non basta (checkbox, tabelle di sensibilità).
  pageImages?: Array<{ pageNum: number; inlineData: { mimeType: string; data: string } }>,
  imageInstructions: string[] = [],
): any[] {
  const hasPageImages = pageImages && pageImages.length > 0;
  // Senza testo ma con un'immagine allegata il contenuto c'è: sta nell'immagine. Dire al
  // modello "[Documento binario]" lo spingeva a inventare una sintesi dal nulla.
  const body = textContent
    ? `\n"${textContent.slice(0, SUMMARY_BODY_CAP)}"\n`
    : hasPageImages
      ? "[Il contenuto del documento è nell'immagine allegata]"
      : `[Documento binario: ${file.mimeType}]`;

  let promptText: string;
  promptText = `Analizza il seguente documento medico:
${body}

Obiettivo 1: Scrivi una "Sintesi Clinica" discorsiva (max 3-4 frasi) che riassuma il contenuto rilevante per un fisioterapista.
Obiettivo 2: Estrai SOLO i dati clinici RILEVANTI nelle categorie: Anamnesi, Sintomi, Esami, Terapie, Parametri Vitali, Diagnosi, Interventi_Pregressi, Intervento_Proposto.

REGOLE DI SINTESI (importante — evita la frammentazione eccessiva):
- Estrai i parametri SIGNIFICATIVI, non ogni singolo numero. Punta a poche voci dense e utili, non a decine di righe.
- RAGGRUPPA i valori correlati in un'unica voce. Es: un emocromo va in UNA voce "Emocromo" con TUTTI i suoi valori (vedi la regola «VALORI COMPLETI» più sotto), NON una voce per ogni analita.
- Per le tabelle di esami: una voce per pannello/gruppo, con tutti i valori del pannello (regola «VALORI COMPLETI»).
- Ometti dati anagrafici, intestazioni e ripetizioni. Per gli ALTRI tipi di dato (non esami con valori numerici né parametri vitali) ometti anche i dettagli ridondanti.
- Indicativamente: per un referto breve 3-8 voci totali; per una cartella complessa al massimo ~15-20.
- ECCEZIONE alla sintesi per TERAPIE, ESAMI e PARAMETRI VITALI: una voce per OGNI farmaco (nome, dose, via, orari), una per OGNI esame o accertamento (un pannello di laboratorio resta UNA voce con i suoi valori), una per OGNI rilevazione di parametri vitali (data/ora con tutti i valori misurati insieme). Non raggrupparli in un'unica voce: il fisioterapista li valida uno per uno. Il numero indicativo di voci qui sopra non si applica a questi tre tipi di dato.

VALORI COMPLETI DI ESAMI E PARAMETRI VITALI (regola di sicurezza clinica: prevale sulle regole di sintesi qui sopra):
- Di OGNI esame con valori numerici (es. emocromo, funzionalità renale, elettroliti, coagulazione, esami strumentali) e di OGNI rilevazione di parametri vitali riporta TUTTI i valori presenti nel documento, NORMALI COMPRESI. Ciascun valore con il nome della sigla, il numero e l'unità di misura esattamente come scritti, e con la segnalazione del documento se c'è (H, L, alto, basso, asterisco).
- NON omettere un valore perché è normale o sembra ridondante: anche un valore normale è un dato clinico (es. un MCV normale in un quadro di anemia). NON sostituire i numeri con frasi come «valori nella norma» o «altri parametri nei limiti».
- Un pannello resta UNA voce, con i valori nell'ordine del documento. Gli intervalli di riferimento si possono omettere.
- Se un valore non è leggibile scrivi «non leggibile» al suo posto: non inventarlo e non ometterlo.

REGOLA TEMPORALE — STATI DIVERSI DELLO STESSO FATTO CLINICO (regola generale di sicurezza clinica):
- Un documento può presentare PIÙ occorrenze dello stesso tipo di fatto clinico in momenti o
stati diversi: un intervento già eseguito e uno programmato, una terapia sospesa e una in
corso, una diagnosi rivista/corretta, un'allergia storica vs. rilevata ora, un referto indice
vs. un controllo successivo. NON fonderle in un'unica voce indistinta: usa il contesto (verbi
al passato/futuro, sezioni del documento come "Anamnesi" vs. "Diagnosi Preoperatoria"/"Piano",
date) per separarle, ed etichetta esplicitamente lo stato temporale nel value o nella
categoria (es. "pregresso", "in corso", "sospeso", "proposto/programmato"). In caso di dubbio,
dichiara l'incertezza nel value invece di assegnare uno stato a caso.
- Il caso "interventi chirurgici" qui sotto è un'applicazione di questa regola generale.

INTERVENTI CHIRURGICI — PREGRESSI vs PROPOSTO (regola di sicurezza clinica):
- Molti documenti (es. visite anestesiologiche preoperatorie) elencano INSIEME interventi
GIÀ ESEGUITI in passato (anamnesi chirurgica: es. "Interventi: PTG sin in AS, ernioplastica
inguinale in AG") e l'intervento per cui la visita viene fatta ORA, ancora da eseguire
(es. "Diagnosi Preoperatoria: REVISIONE PROTESI GINOCCHIO SINISTRO...").
NON metterli nella stessa voce e NON riportare un intervento pregresso come se fosse quello
proposto: sono clinicamente diversi (uno è storia, l'altro è il piano futuro).
- Usa "Interventi_Pregressi" per interventi già avvenuti (sezione "Anamnesi"/"Interventi"
del referto, verbi al passato, elencati come storia clinica). Una voce per intervento o un
elenco raggruppato se sono più di uno.
- Usa "Intervento_Proposto" per l'intervento futuro/programmato per cui il documento è stato
redatto (tipicamente sotto "Diagnosi Preoperatoria", "Intervento programmato", "Proposta
chirurgica" — spesso l'unico scritto in MAIUSCOLO o come titolo della diagnosi). Se il
documento non menziona un intervento futuro (es. è solo anamnesi), ometti questa categoria.
- Se non è possibile determinare con certezza se un intervento è pregresso o proposto, indicalo
esplicitamente nel value (es. "data/esito non chiari dal testo") invece di scegliere a caso.

ANESTESIA — SIGLE DEL TIPO DI ANESTESIA (regola di sicurezza clinica):
- Le sigle indicano il tipo di anestesia usato/proposto: AG = Anestesia Generale,
AS = Anestesia Spinale (o subaracnoidea/loco-regionale), AL = Anestesia Locale,
ALR/PL = Anestesia Loco-Regionale/Plessica, MAC = sedazione (Monitored Anesthesia Care).
NON confonderle tra loro: sono associate a un intervento specifico (es. "PTG sin in AS"
significa che quell'intervento fu fatto in anestesia SPINALE, non generale).
- Se una sigla è scritta vicino a un intervento (es. "in AS", "in AG"), riportala insieme
all'intervento a cui si riferisce, senza espanderla in un tipo diverso da quello scritto.
- Se compare come CASELLA DI SPUNTA su un modulo, applica la [ISTRUZIONE IMPORTANTE — MODULI
CON CASELLE DI SPUNTA] qui sotto: leggi quale casella è selezionata dall'immagine, non
dedurla dal testo.
- Se la sigla non è chiaramente leggibile o associata, scrivi "tipo di anestesia non
determinabile" invece di indovinare.

ANTIBIOGRAMMI (regola di sicurezza clinica):
- Lo stato di sensibilità di un antibiotico (R = Resistente, I = Intermedio, S = Sensibile) va
riportato SOLO se l'associazione farmaco→sigla è inequivocabile. Nel testo estratto la griglia
è appiattita e la sigla può risultare accostata al farmaco sbagliato.
- Se hai un dubbio sull'associazione, NON indovinare: riporta l'elenco dei farmaci testati senza
attribuire lo stato, oppure scrivi "stato non determinabile dal testo".
- Non tradurre i nomi dei farmaci (es. Tigeciclina resta Tigeciclina, non "Tigercycline").
- Non omettere farmaci presenti in tabella.

Obiettivo 3: Identifica la DATA CLINICA del documento (data del referto/prelievo/visita/
dimissione a cui si riferiscono i dati) e riportala nel campo "documentDate" in formato
ISO "YYYY-MM-DD". Per una cartella con più date, usa quella principale/di apertura. Se non
è determinabile con certezza, usa null.

Obiettivo 4: Se il documento descrive un evento con un ESITO o una CONCLUSIONE (es. atto
operatorio, lettera di dimissione, verbale di pronto soccorso), riporta in "esito" una frase
breve (max 20 parole) sullo stato finale/risultato (es. "sanguinamento arrestato, paziente
stabile alla dimissione"). Questo serve a NON far apparire come ancora attivo un problema
già risolto. Se il documento non descrive un esito, usa null.

Restituisci ESCLUSIVAMENTE un oggetto JSON valido con questa struttura (senza markdown).
IMPORTANTE: compila PRIMA "data" (i fatti estratti, incluse le sigle R/I/S degli
antibiogrammi lette dall'immagine) e per ULTIMO "summary". La sintesi deve essere COERENTE
con i dati appena estratti: se un antibiotico è "S" nei dati, la sintesi NON può dirlo
resistente. Non introdurre in sintesi nulla che i dati non supportino:
{
"data": [
  { "category": "Categoria", "value": "Dato o gruppo di dati", "source": "Sezione specifica" }
],
"documentDate": "YYYY-MM-DD",
"esito": "Stato finale/esito dell'evento, oppure null",
"summary": "Testo della sintesi, coerente con i dati sopra..."
}`;

  // Costruisci le parti: testo del prompt + (opzionale) immagini delle pagine "difficili".
  // Qui NON si taglia più nulla: il chiamante ha già selezionato le pagine che sopravvivono
  // al budget e le istruzioni che le descrivono. Tagliare qui significava poter allegare
  // l'istruzione sui moduli senza allegarne nemmeno una pagina — cioè mettere nel prompt
  // una frase falsa ("alcune delle immagini allegate sono pagine di moduli").
  const parts: any[] = [{ text: promptText }];
  if (hasPageImages) {
    for (const instruction of imageInstructions) parts.push({ text: instruction });
    for (const img of pageImages) parts.push({ inlineData: img.inlineData });
  }
  return parts;
}

/**
 * Analizza una lista di file con Gemini: classifica il documento e ne estrae
 * sintesi + parametri strutturati (ExtractedItem[]) per la fase di validazione.
 * Allineato a didi_allcloud_cloudflare. Usa callGeminiOnce (via ai-proxy).
 */
export interface AnalyzeOptions {
  // Avanzamento OCR (PDF scansionati): fileName + pagine fatte/totali.
  onOcrProgress?: (fileName: string, done: number, total: number) => void;
  // Cache testo: se ritorna testo già estratto per un fileId, si salta OCR/estrazione.
  getCachedText?: (fileId: string) => Promise<string | null>;
  // Rapporto di lettura da associare al testo preso dalla cache (serve a «Rileggi pagine mancanti»: il testo è completato ma il rapporto va conservato).
  getCachedExtraction?: (fileId: string) => ExtractionReport | undefined;
  // Documento con più di LONG_DOC_PAGES pagine: true = analizza tutto, false = solo le prime pagine (D4). Assente = tutto.
  confirmLongDocument?: (info: LongDocumentInfo) => Promise<boolean>;
  // Avanzamento dell'estrazione a gruppi di pagine (documenti lunghi): gruppo fatto / totale.
  onAnalysisProgress?: (fileName: string, done: number, total: number) => void;
  // Chiamato all'INIZIO dell'analisi di ogni documento (index 1-based + totale).
  onFileStart?: (fileName: string, index: number, total: number) => void;
  // Chiamato quando un documento è stato analizzato → permette di mostrarlo SUBITO
  // nella UI (streaming) senza attendere il completamento di tutti i documenti.
  onDocumentAnalyzed?: (result: DocumentAnalysis) => void;
  // Modello per l'OCR delle pagine scansionate (e delle immagini singole) di QUESTA analisi. Assente = MODEL_PDF_IMAGE. Lo usano solo le riletture chieste dal fisioterapista.
  ocrModel?: string;
  // Nome del paziente da non inviare all'AI nel testo (classificazione, estrazione, sintesi). Le immagini delle pagine NON si possono mascherare.
  nameMask?: NameMask | null;
  // Chiamato col testo COMPLETO del documento (prima di qualsiasi troncamento).
  // Il caller deve salvarlo in document_texts (cache) e indicizzarlo per RAG.
  // DocumentAnalysis.extractedText resta un preview ~4000 char per la UI/sessioni.
  onFullText?: (fileId: string, fullText: string) => void;
  // True se il file è stato eliminato/sovrascritto dall'utente mentre l'analisi era
  // in corso. Interrogato prima di iniziare un documento, fra i batch OCR e prima di
  // emetterne il risultato: un documento annullato non produce MAI un DocumentAnalysis
  // (altrimenti riapparirebbe in validazione pur non essendo più fra i file).
  isCancelled?: (fileId: string) => boolean;
  // «Ri-analizza guardando le pagine»: pagine di cui l'AI riceve ANCHE l'immagine (insieme al testo, mai al suo posto). "all" = tutte.
  // Le pagine non presenti nel testo letto si ignorano. Assente = comportamento predefinito (solo le pagine riconosciute come
  // moduli/antibiogrammi). Al massimo MAX_PAGE_IMAGES pagine per chiamata: i gruppi si spezzano a confine di pagina.
  getImagePages?: (fileId: string) => "all" | number[] | undefined;
}

// Testo del documento (cache → decodifica → pdf.js → OCR → vision per le immagini). Lancia se l'estrazione fallisce: il
// chiamante isola l'errore sul singolo file (T5.2), così un PDF corrotto o protetto non interrompe il lotto.
async function readDocumentText(file: FileData, opts: AnalyzeOptions, cancelled: () => boolean): Promise<{ text: string; extraction?: ExtractionReport }> {
  const { onOcrProgress, getCachedText } = opts;
  // Testo del documento, in ordine di costo crescente:
  // 0. CACHE: testo già estratto in precedenza (document_texts) → nessun lavoro;
  // 1. CSV/TXT/MD → decodifica diretta;
  // 2. PDF → testo selezionabile via pdf.js;
  // 3. PDF scansionato → OCR via Gemini vision su TUTTE le pagine (costoso, ultimo).
  let textContent = "";
  let extraction: ExtractionReport | undefined;
  const cached = getCachedText ? await getCachedText(file.id) : null;
  if (cached && cached.trim()) {
    textContent = cached;
    extraction = opts.getCachedExtraction?.(file.id);
  } else {
    textContent = decodeTextContent(file);
    const isPdf =
      (file.mimeType || "").includes("pdf") || file.name.toLowerCase().endsWith(".pdf");
    if (!textContent && isPdf) {
      // Un solo passaggio per pagina (pdf.js): testo digitale dove è leggibile, OCR SOLO sulle pagine che non lo sono
      // (T5.6): pagina quasi vuota (< 40 caratteri), testo CIFRATO da font simbolico ("$03,&,//,1$" invece di
      // "AMPICILLINA": il caso LOBASSO) oppure scansione con timbro/firma digitale sopra. Un documento solo-testo non fa
      // nessuna chiamata OCR; un documento misto legge con OCR solo le pagine scansionate.
      const read = await extractPdfTextWithOcr(file.data, {
        onProgress: (done, total) => onOcrProgress?.(file.name, done, total),
        shouldAbort: cancelled,
        confirm: opts.confirmLongDocument,
        fileName: file.name,
        ocrModel: opts.ocrModel,
      });
      // Nessuna pagina letta (né dal testo né con OCR): il documento NON va analizzato come se fosse vuoto, né il modello deve
      // inventare una sintesi da «[Documento binario]». Va in errore col motivo, e l'utente può riprovare (T5.7).
      if (read.report.textPages === 0 && read.report.ocrPages === 0) {
        throw new Error(`Nessuna pagina leggibile${read.failure ? ` (${read.failure})` : ""}`);
      }
      textContent = read.text;
      extraction = read.report;
    }
    // Documento-immagine (foto/scansione caricata come PNG/JPG): trascrivilo con la
    // vision, così ha un testo integrale come qualunque altro documento. Senza questo,
    // onFullText non scattava → niente indicizzazione RAG, niente cache document_texts,
    // extractedText vuoto: la chat poteva riassumere l'immagine ma non citarne brani.
    // L'immagine viene comunque riallegata al prompt di estrazione più sotto, quindi il
    // modello riceve trascrizione + foto (la trascrizione può corrompere ciò che è
    // posizione/disegno, la foto no).
    const isImageDoc = (file.mimeType || "").startsWith("image/");
    if (!textContent && isImageDoc && file.data && !cancelled()) {
      // La riduzione è asincrona: se nel frattempo il documento è stato annullato, nessuna chiamata AI (consumerebbe crediti).
      const scaled = await downscaleImage({ mimeType: file.mimeType, data: file.data });
      if (!cancelled()) {
        onOcrProgress?.(file.name, 0, 1);
        const ocr = await ocrImagePage(scaled, opts.ocrModel);
        onOcrProgress?.(file.name, 1, 1);
        textContent = ocr.text;
      }
      // Se la trascrizione non riesce l'immagine viene comunque riallegata all'estrazione (il modello la vede), ma la pagina
      // risulta «non letta» come testo: niente indicizzazione, e l'utente può rileggerla.
      extraction = { pagesTotal: 1, textPages: 0, ocrPages: textContent.trim() ? 1 : 0, failedPages: textContent.trim() ? [] : [1], skippedPages: [] };
    }
    // Callback onFullText: passa il testo COMPLETO (prima di qualsiasi troncamento)
    // al caller, che lo userà per document_texts (cache) e indicizzazione RAG.
    if (textContent && opts.onFullText && !cancelled()) {
      opts.onFullText(file.id, textContent);
    }
  }
  return { text: textContent, extraction };
}

type ParsedExtraction = {
  summary?: string;
  documentDate?: string | null;
  esito?: string | null;
  data?: Array<{ category?: string; value?: string; source?: string }>;
};

// Separatore fra le pagine nel testo integrale: «\n\n» seguito da un marcatore `[Pagina N]` / `[Pagina N (OCR)]`.
const PAGE_SPLIT = /\n\n(?=\[Pagina \d+(?: \(OCR\))?\]\n)/;

// Spezza un testo senza pagine in pezzi di al massimo `cap` caratteri, a fine riga (una riga più lunga si taglia a `cap`).
function splitLines(text: string, cap: number): string[] {
  const out: string[] = [];
  let cur = "";
  const push = () => {
    if (cur) out.push(cur);
    cur = "";
  };
  for (const line of text.split("\n")) {
    for (let i = 0; i === 0 || i < line.length; i += cap) {
      const piece = line.slice(i, i + cap);
      if (cur && cur.length + 1 + piece.length > cap) push();
      cur = cur ? `${cur}\n${piece}` : piece;
    }
  }
  push();
  return out;
}

/** Numeri delle pagine presenti (con testo) in un gruppo, in ordine di apparizione. */
function pagesInGroup(group: string): number[] {
  return detectPageNums(group, () => true);
}

/**
 * Ri-spezza i gruppi a CONFINE DI PAGINA perché ciascuno contenga al massimo `max` pagine da allegare come immagine (`forced`). Il testo
 * non si perde né si riordina; un gruppo con meno di `max` pagine forzate resta com'è. Una pagina ripetuta in due gruppi (era più lunga del
 * tetto di caratteri) conta nel primo in cui compare.
 */
export function splitGroupsForImages(groups: string[], forced: Set<number>, max: number): string[] {
  const out: string[] = [];
  const counted = new Set<number>();
  for (const g of groups) {
    const units = PAGE_SPLIT.test(g) ? g.split(PAGE_SPLIT) : [g];
    let cur: string[] = [];
    let curForced = 0;
    const flush = () => {
      if (cur.length) out.push(cur.join("\n\n"));
      cur = [];
      curForced = 0;
    };
    for (const u of units) {
      const pages = pagesInGroup(u).filter((p) => forced.has(p) && !counted.has(p));
      if (curForced + pages.length > max && cur.length) flush();
      cur.push(u);
      curForced += pages.length;
      pages.forEach((p) => counted.add(p));
    }
    flush();
  }
  return out;
}

/**
 * Divide il testo di un documento in gruppi di pagine consecutive, ciascuno di al massimo `cap` caratteri (una pagina non si
 * spezza se sta in un gruppo; una pagina più lunga di `cap` si divide a fine riga). Nulla viene scartato, salvo oltre
 * `maxGroups` gruppi: in quel caso `truncatedAtChar` dice quanti caratteri sono stati inclusi.
 */
export function splitIntoGroups(
  text: string,
  cap = SUMMARY_BODY_CAP,
  maxGroups = MAX_EXTRACTION_GROUPS,
): { groups: string[]; truncatedAtChar?: number } {
  if (text.length <= cap) return { groups: [text] };
  // Una pagina più lunga del tetto si divide a fine riga; ogni continuazione ripete il marcatore della pagina, così il gruppo
  // che la contiene sa a quale pagina appartiene (serve a scegliere le immagini di antibiogrammi e moduli).
  const splitLong = (u: string): string[] => {
    const head = /^\[Pagina \d+(?: \(OCR\))?\]\n/.exec(u)?.[0];
    const pieces = splitLines(head ? u.slice(head.length) : u, head ? cap - head.length : cap);
    return pieces.map((piece) => (head ? head + piece : piece));
  };
  const units = (PAGE_SPLIT.test(text) ? text.split(PAGE_SPLIT) : [text]).flatMap((u) => (u.length > cap ? splitLong(u) : [u]));
  const groups: string[] = [];
  let cur = "";
  for (const u of units) {
    if (cur && cur.length + 2 + u.length > cap) {
      groups.push(cur);
      cur = u;
    } else {
      cur = cur ? `${cur}\n\n${u}` : u;
    }
  }
  if (cur) groups.push(cur);
  if (groups.length <= maxGroups) return { groups };
  const kept = groups.slice(0, maxGroups);
  return { groups: kept, truncatedAtChar: kept.reduce((n, g) => n + g.length, 0) };
}

// Estrazione dei dati di UN gruppo di pagine: sceglie le pagine da allegare come immagine, costruisce il prompt, chiama il modello.
async function extractFromText(file: FileData, textContent: string, cancelled: () => boolean = () => false, forcedPages: number[] = [], attached?: Set<number>, model: string = MODEL_PDF_TEXT, nameMask?: NameMask | null): Promise<ParsedExtraction> {
  const isPdfForImages =
    (file.mimeType || "").includes("pdf") || file.name.toLowerCase().endsWith(".pdf");
  let pageImages: Array<{ pageNum: number; inlineData: { mimeType: string; data: string } }> = [];
  const imageInstructions: string[] = [];

  // Documento-immagine (foto o scansione di un referto caricata come PNG/JPG):
  // non ha testo estraibile e non è un PDF da renderizzare. Il file STESSO è la
  // pagina da far leggere al modello. Prima di questo, l'estrazione riceveva solo
  // "[Documento binario: image/png]" e produceva una sintesi inventata.
  const isImageDocument = (file.mimeType || "").startsWith("image/");
  if (isImageDocument && file.data) {
    const scaled = await downscaleImage({ mimeType: file.mimeType, data: file.data });
    if (cancelled()) return {}; // annullato durante la riduzione: nessuna chiamata AI, il chiamante scarta il risultato
    pageImages = [{ pageNum: 1, inlineData: scaled }];
    imageInstructions.push(IMAGE_DOCUMENT_INSTRUCTION);
  }

  if (isPdfForImages && textContent) {
    // `attached` (solo con «guardando le pagine»): pagine già mandate in un gruppo precedente, anche se scelte dalle regole automatiche.
    const notYet = (n: number) => !attached?.has(n);
    const abgPages = detectPageNums(textContent, looksLikeSusceptibilityTable).filter(notYet);
    // Una pagina già presa come antibiogramma non va contata anche come modulo.
    const abgSet = new Set(abgPages);
    const formPages = detectPageNums(textContent, looksLikeCheckboxForm).filter((n) => !abgSet.has(n) && notYet(n));

    const abgSelected = abgPages.slice(0, MAX_PAGE_IMAGES);
    const formBudget = Math.max(0, Math.min(MAX_FORM_IMAGES, MAX_PAGE_IMAGES - abgSelected.length));
    const formSelected = formPages.slice(0, formBudget);

    const droppedAbg = abgPages.length - abgSelected.length;
    const droppedForm = formPages.length - formSelected.length;
    if (droppedAbg > 0 || droppedForm > 0) {
      // Se vengono scartate pagine di ANTIBIOGRAMMA il budget è troppo stretto per
      // questo documento: è un caso da guardare, non un dettaglio.
      console.warn(
        `[analyzeDocuments] ${file.name}: pagine-immagine oltre il budget — ` +
          `antibiogrammi ${abgSelected.length}/${abgPages.length}, moduli ${formSelected.length}/${formPages.length}`,
      );
    }

    // Pagine richieste dal fisioterapista («guardando le pagine»): vengono prima (fino al tetto), poi le automatiche che avanzano nel budget.
    // Senza pagine richieste il percorso è ESATTAMENTE quello di sempre.
    const forcedSel = forcedPages.slice(0, MAX_PAGE_IMAGES);
    const forcedSet = new Set(forcedSel);
    const pageNums =
      forcedSel.length === 0
        ? [...abgSelected, ...formSelected]
        : [...forcedSel, ...[...abgSelected, ...formSelected].filter((n) => !forcedSet.has(n)).slice(0, MAX_PAGE_IMAGES - forcedSel.length)].sort((a, b) => a - b);
    if (pageNums.length > 0) {
      try {
        pageImages = await renderPagesAsJpeg(file.data, pageNums);
        // Le istruzioni descrivono SOLO ciò che è stato davvero allegato: un'istruzione
        // sui moduli senza pagine di modulo inviterebbe il modello a cercarle nel testo.
        const rendered = new Set(pageImages.map((img) => img.pageNum));
        if (forcedSel.length > 0) {
          // Il fisioterapista ha chiesto di guardare le pagine: se anche UNA non si riesce a preparare NON si prosegue in silenzio.
          const missing = forcedSel.filter((n) => !rendered.has(n));
          if (missing.length > 0) throw new Error(`Impossibile preparare le immagini delle pagine richieste (${formatPageRanges(missing)}).`);
          imageInstructions.push(forcedImagesInstruction(pageImages.map((img) => img.pageNum)));
        }
        rendered.forEach((n) => attached?.add(n));
        if (abgSelected.some((n) => rendered.has(n))) imageInstructions.push(SUSCEPTIBILITY_INSTRUCTION);
        if (formSelected.some((n) => rendered.has(n))) imageInstructions.push(CHECKBOX_INSTRUCTION);
      } catch (e) {
        if (forcedSel.length > 0) throw e instanceof Error ? e : new Error("Impossibile preparare le immagini delle pagine richieste.");
        console.warn("[analyzeDocuments] render pagine-immagine fallito:", e);
      }
    }
  }

  const parts = buildExtractionPrompt(file, textContent, pageImages, imageInstructions);

  // Lettura di checkbox e antibiogrammi: la leva PRIMARIA è la risoluzione dei JPEG
  // (FORM_RENDER_SCALE 2.5). In aggiunta, SOLO su queste pagine attiviamo il thinking reale
  // via `reasoning` (flash-lite lo ha OFF di default): budget "low", economico, inoltrato
  // fino al gateway Lovable. Per i documenti normali nessun thinking (task meccanico).
  const hasFormImages = pageImages.length > 0;
  const response = await callGeminiOnce({
    model: model,
    contents: { role: "user", parts },
    temperature: 0.1,
    responseMimeType: "application/json",
    maxOutputTokens: EXTRACTION_MAX_OUTPUT_TOKENS,
    reasoning: hasFormImages ? { effort: "low" } : undefined,
    nameMask,
  });

  return parseExtractionResponse(response);
}

/** Tetto dei token di risposta dell'estrazione: una scheda con decine di righe produce un JSON lungo che il limite predefinito troncava. */
const EXTRACTION_MAX_OUTPUT_TOKENS = 32768;

// Una risposta troncata a metà non è un JSON valido: si recuperano gli elementi COMPLETI (tagliando all'ultimo `}` che chiude un
// oggetto valido) e si DICHIARA nella sintesi che il resto può mancare. Prima l'intera risposta grezza finiva come «sintesi» e
// l'elenco dei parametri restava vuoto, senza alcun avviso.
const TRUNCATION_NOTE = " [Attenzione: la risposta del modello è stata troncata, alcuni parametri possono mancare: controlla il documento.]";

// ponytail: al massimo 400 tentativi di taglio all'ultimo `}` valido (costo O(n) per tentativo), upgrade: un parser incrementale se compaiono risposte troncate molto lunghe (>1 MB).
function salvageTruncatedJson(text: string): ParsedExtraction | null {
  let tries = 0;
  for (let i = text.lastIndexOf("}"); i > 0 && tries < 400; i = text.lastIndexOf("}", i - 1), tries++) {
    const head = text.slice(0, i + 1);
    for (const closer of ["]}", "}", ""]) {
      try {
        const v = JSON.parse(head + closer);
        if (v && typeof v === "object" && !Array.isArray(v)) return v as ParsedExtraction;
      } catch {
        /* prossimo tentativo */
      }
    }
  }
  return null;
}

export function parseExtractionResponse(response: string): ParsedExtraction {
  const text = response.replace(/```json\s*|```\s*/gi, "").trim();
  try {
    return JSON.parse(text);
  } catch {
    // Testo semplice (il modello ha ignorato il formato): come sempre, un riassunto senza parametri.
    if (!/^[\[{]/.test(text)) return { summary: response.slice(0, 500), data: [] };
    const salvaged = salvageTruncatedJson(text);
    if (!salvaged) throw new Error("risposta del modello non interpretabile (JSON incompleto)");
    console.warn("[analyzeDocuments] risposta JSON troncata: recuperati solo gli elementi completi");
    return { ...salvaged, summary: `${String(salvaged.summary ?? "").trim()}${TRUNCATION_NOTE}`.trim() };
  }
}

const norm = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");

// Unisce le sintesi parziali (una per gruppo di pagine) in una sola. Se la chiamata fallisce si ripiega sull'elenco delle sintesi:
// meglio una sintesi lunga che un documento perso (i dati estratti sono già al sicuro).
async function consolidateSummaries(summaries: string[], nameMask?: NameMask | null): Promise<string> {
  const fallback = summaries.join(" ");
  try {
    const text = await callGeminiOnce({
      model: MODEL_PDF_TEXT,
      contents: {
        role: "user",
        parts: [
          {
            text:
              "Sono sintesi cliniche successive dello STESSO documento, scritte per gruppi di pagine consecutivi. " +
              "Uniscile in un'unica sintesi discorsiva (max 4 frasi), nell'ordine del documento, senza duplicazioni e " +
              "senza aggiungere nulla che non compaia nelle sintesi. Rispondi SOLO con il testo della sintesi.\n\n" +
              summaries.map((t, i) => `Gruppo ${i + 1}: ${t}`).join("\n"),
          },
        ],
      },
      temperature: 0.1,
      disableThinking: true,
      nameMask,
    });
    return text.trim() || fallback;
  } catch (e) {
    console.warn("[analyzeDocuments] sintesi finale non riuscita, uso l'elenco delle sintesi:", e);
    return fallback;
  }
}

// Unisce le estrazioni dei gruppi: dati concatenati senza doppioni, data = la prima trovata (intestazione), esito = l'ultimo
// (la conclusione sta in fondo), sintesi = una sola.
async function mergeExtractions(list: ParsedExtraction[], nameMask?: NameMask | null): Promise<ParsedExtraction> {
  if (list.length === 1) return list[0];
  const seen = new Set<string>();
  const data: NonNullable<ParsedExtraction["data"]> = [];
  for (const item of list.flatMap((p) => p.data ?? [])) {
    const key = `${norm(item.category)}|${norm(item.value)}|${norm(item.source)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    data.push(item);
  }
  const dates = list.map((p) => p.documentDate).filter((d): d is string => typeof d === "string" && d.trim() !== "" && norm(d) !== "null");
  const esiti = list.map((p) => p.esito).filter((e): e is string => typeof e === "string" && e.trim() !== "" && norm(e) !== "null");
  const summaries = list.map((p) => (p.summary ?? "").trim()).filter(Boolean);
  return {
    data,
    documentDate: dates[0] ?? null,
    esito: esiti.at(-1) ?? null,
    summary: summaries.length > 1 ? await consolidateSummaries(summaries, nameMask) : (summaries[0] ?? ""),
  };
}

function failedAnalysis(file: FileData, e: unknown): DocumentAnalysis {
  return {
    fileId: file.id,
    fileName: file.name,
    summary: `[Analisi non riuscita: ${(e as Error)?.message?.slice(0, 100)}]`,
    data: [],
    isValidated: false,
    docType: { tipo: "medico", sottotipo: "non classificato", confidenza: 0 },
    hasError: true,
    failedAttempts: 1,
  };
}

export async function analyzeDocuments(
  files: FileData[],
  // Le chiavi Gemini sono gestite dall'edge function ai-proxy (fallback free/billing):
  // il parametro resta per compatibilità col call-site ma non è usato qui.
  _apiKey?: string,
  opts: AnalyzeOptions = {},
): Promise<DocumentAnalysis[]> {
  const { onFileStart, onDocumentAnalyzed, isCancelled } = opts;
  const results: DocumentAnalysis[] = [];

  let fileIndex = 0;
  for (const file of files) {
    fileIndex++;
    // Eliminato prima ancora di iniziare: nessun lavoro, nessun progresso mostrato.
    if (isCancelled?.(file.id)) continue;
    const cancelled = () => !!isCancelled?.(file.id);
    onFileStart?.(file.name, fileIndex, files.length);
    let textContent: string;
    let extraction: ExtractionReport | undefined;
    try {
      const read = await readDocumentText(file, opts, cancelled);
      textContent = read.text;
      extraction = read.extraction;
    } catch (e) {
      if (cancelled()) continue;
      const failed = failedAnalysis(file, e);
      results.push(failed);
      onDocumentAnalyzed?.(failed);
      continue;
    }
    // Estrazione/OCR possono durare minuti: se nel frattempo il file è sparito,
    // non spendiamo la chiamata di estrazione dati.
    if (cancelled()) continue;
    try {
      const docType = await classifyDocument(file, textContent, opts.nameMask);
      // Un documento lungo si analizza a GRUPPI di pagine (uno per chiamata) invece di tagliarlo: nulla resta fuori in silenzio.
      const { groups, truncatedAtChar } = splitIntoGroups(textContent);
      if (truncatedAtChar !== undefined) {
        console.warn(`[analyzeDocuments] ${file.name}: oltre ${MAX_EXTRACTION_GROUPS} gruppi, analizzati i primi ${truncatedAtChar} caratteri`);
        // Anche un TXT/CSV senza pagine dichiara il troncamento (rapporto minimo con 0 pagine: l'avviso si basa su truncatedAtChar).
        extraction = { ...(extraction ?? { pagesTotal: 0, textPages: 0, ocrPages: 0, failedPages: [], skippedPages: [] }), truncatedAtChar };
      }
      // «Guardando le pagine»: pagine da allegare come immagine (le sole presenti nel testo letto); i gruppi si spezzano perché ognuno ne abbia al massimo MAX_PAGE_IMAGES.
      const requested = opts.getImagePages?.(file.id);
      const isPdf = (file.mimeType || "").includes("pdf") || file.name.toLowerCase().endsWith(".pdf");
      // Le sole pagine che finiscono davvero in un gruppo da analizzare (testo letto e non oltre il limite di gruppi).
      const present = requested && isPdf ? [...new Set(groups.flatMap(pagesInGroup))] : [];
      const forced = requested === "all" ? present : Array.isArray(requested) ? present.filter((p) => requested.includes(p)) : [];
      // Pagine scelte a mano ma senza testo analizzabile (OCR fallito, oltre il limite): non si parte con un'analisi diversa da quella confermata.
      if (Array.isArray(requested) && isPdf) {
        const noText = requested.filter((p) => !present.includes(p));
        if (noText.length > 0) throw new Error(`Le pagine ${formatPageRanges(noText)} non hanno testo da analizzare: non si possono guardare insieme al testo. Rileggi il documento da capo o scegli altre pagine.`);
      }
      const runGroups = forced.length > 0 ? splitGroupsForImages(groups, new Set(forced), MAX_PAGE_IMAGES) : groups;
      const parsedList: ParsedExtraction[] = [];
      const attached = new Set<number>();
      for (let i = 0; i < runGroups.length; i++) {
        if (cancelled()) break;
        if (runGroups.length > 1) opts.onAnalysisProgress?.(file.name, i, runGroups.length);
        const forcedHere = forced.filter((p) => !attached.has(p) && pagesInGroup(runGroups[i]).includes(p));
        // Il fisioterapista ha chiesto di rileggere guardando le pagine: i gruppi con immagini allegate usano il modello migliore scelto per le riletture.
        const model = forcedHere.length > 0 ? opts.ocrModel : undefined;
        parsedList.push(await extractFromText(file, runGroups[i], cancelled, forcedHere, forced.length > 0 ? attached : undefined, model, opts.nameMask));
      }
      if (cancelled()) continue;
      if (runGroups.length > 1) opts.onAnalysisProgress?.(file.name, runGroups.length, runGroups.length);
      const parsed = await mergeExtractions(parsedList, opts.nameMask);

      const data: ExtractedItem[] = (parsed.data ?? []).map((item) => ({
        id: generateId(),
        category: item.category || "Altro",
        value: item.value || "",
        source: item.source || "",
      }));

      // Normalizza la data clinica estratta in ISO YYYY-MM-DD (o undefined se non parsabile).
      const documentDate = toSortableDate(parsed.documentDate);
      // Esito: stringa non vuota → tienila; "null"/vuoto/undefined → undefined.
      const esitoRaw = typeof parsed.esito === "string" ? parsed.esito.trim() : "";
      const esito = esitoRaw && esitoRaw.toLowerCase() !== "null" ? esitoRaw : undefined;
      const analyzed: DocumentAnalysis = {
        fileId: file.id,
        fileName: file.name,
        summary: parsed.summary || "",
        documentDate: documentDate === "9999-99-99" ? undefined : documentDate,
        esito,
        data,
        isValidated: false,
        extractedText: textContent.slice(0, 4000),
        docType: docType ?? { tipo: "medico", sottotipo: "altro", confidenza: 0.5 },
        ...(extraction ? { extraction } : {}),
      };
      if (cancelled()) continue;
      results.push(analyzed);
      onDocumentAnalyzed?.(analyzed);
    } catch (e) {
      if (cancelled()) continue;
      console.warn(`analyzeDocuments: errore per ${file.name}:`, e);
      const failed = failedAnalysis(file, e);
      results.push(failed);
      onDocumentAnalyzed?.(failed);
    }
  }

  return results;
}
