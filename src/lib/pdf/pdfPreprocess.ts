// Smart PDF preprocessor.
//
// Responsabilità:
//  1. Espandere `inlineData: application/pdf` decidendo per ogni pagina se usare
//     il testo selezionabile (estratto via pdfjs) o un rendering JPEG.
//  2. Spezzare il documento in chunk parallelizzabili, ciascuno con un
//     `modelHint`: "full" se contiene almeno una pagina-immagine (serve OCR),
//     "lite" se è tutto testo (il modello deve solo strutturare).
//
// Il dispatcher parallelo + dedup + reduce sta in `pdfExtraction.ts`.

import * as pdfjsLib from "pdfjs-dist";
import { PDF_WORKER_URL } from "./pdfWorker";

pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL;

// ─────────────────────────────────────────────────────────────────────────────
// Default configurabili. Valori scelti per stare sotto il budget-token di un
// singolo chunk anche con flash-lite (1M ctx) e per coprire documenti reali
// fino a ~800 pagine.
// ─────────────────────────────────────────────────────────────────────────────
export const PDF_DEFAULTS = {
  MIN_TEXT_CHARS: 40, // < di questo, pagina considerata "scannerizzata" (stessa soglia storica del gate per documento)
  RENDER_SCALE: 1.6, // qualità JPEG (conservativa, da verificare su scansioni reali)
  JPEG_QUALITY: 0.78,
  // Rendering più alto SOLO per le pagine-form checkbox: leggere una casella spuntata
  // è visione fine, serve più risoluzione della semplice OCR testo. Volume bassissimo
  // (poche pagine-form), quindi il costo extra in token è trascurabile.
  FORM_RENDER_SCALE: 2.5,
  FORM_JPEG_QUALITY: 0.9,
  MAX_TOTAL_PAGES: 800, // tetto di pagine lette; oltre, le pagine risultano «non lette» nel rapporto (mai troncamento silenzioso)
  MAX_PDF_PAGES: 5000, // oltre il PDF non viene aperto (il rapporto elenca le pagine non lette una per una)
  // T5.9: ricostruisce righe e colonne dagli item di pdf.js (coordinate), invece di unirli tutti con uno spazio su UNA riga. Le tabelle
  // (schede terapia: farmaco × data) tornano leggibili. Acceso il 15/10/2026 dopo la prova su PDF reali (48 pagine, nessun cambio di
  // modo né di rilevamento); `false` ripristina esattamente il comportamento precedente.
  STRUCTURED_TEXT: true,
  MAX_PDF_BYTES: 60 * 1024 * 1024, // oltre il file non viene aperto (memoria del browser): errore chiaro
} as const;

// Scansione con testo sovrapposto (timbro, firma digitale, numero di pagina): una pagina è «scansionata» anche se ha un po' di
// testo digitale, quando UNA immagine ne copre quasi tutta l'area E il testo digitale è poco. Valori euristici (T5.6): da
// confermare su un campione reale fuori dal repository; un falso positivo costa una chiamata OCR in più, un falso negativo
// lascia il comportamento precedente (pagina letta solo dal testo digitale).
// ponytail: soglie 60% di area e 200 caratteri tarate a mano e provate su 5 PDF reali (nessun falso positivo), upgrade: ritarare con un campione di scansioni con timbro/firma quando ne arrivano in produzione.
export const FULL_PAGE_IMAGE_MIN_COVERAGE = 0.6; // quota minima di pagina coperta da una sola immagine
export const OVERLAY_MAX_TEXT_CHARS = 200; // oltre, il testo digitale è contenuto vero e la pagina resta «testo»

/** Testo segnaposto di una pagina che non si è riusciti né a leggere né a rendere. */
export const UNPROCESSABLE_PAGE_TEXT = "[Pagina non elaborabile: estrazione testo e rendering falliti.]";

export type PageMode = "text" | "image";

export interface PageAsset {
  pageNum: number; // 1-indexed
  mode: PageMode;
  text?: string; // presente se mode === "text"
  inlineData?: { mimeType: string; data: string }; // presente se mode === "image"
  // Solo mode "image": testo digitale che la pagina aveva (timbro/firma su una scansione). Serve come ripiego se l'OCR fallisce.
  overlayText?: string;
  // Solo mode "image", con `lazyImages`: produce il JPEG al momento dell'OCR (una pagina alla volta, senza tenerle tutte in memoria).
  render?: () => Promise<string | null>;
}

/** Esito di `expandPdfPages`: `totalPages` = pagine vere del PDF (anche oltre il tetto); `release` chiude il documento (solo con `lazyImages`). */
export type ExpandedPages = PageAsset[] & { totalPages?: number; release?: () => Promise<void> };

export interface PdfProcessOptions {
  /** Espande SOLO queste pagine (1-indexed): serve a rileggere le mancanti senza rifare tutto il documento. */
  onlyPages?: number[];
  /** Le pagine da leggere con OCR non vengono renderizzate subito: ognuna porta `render()`. Il chiamante chiude con `release()`. */
  lazyImages?: boolean;
  /** T5.9: testo per righe/colonne (vedi `PDF_DEFAULTS.STRUCTURED_TEXT`). */
  structuredText?: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers interni
// ─────────────────────────────────────────────────────────────────────────────

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Un frammento di testo di pdf.js con la posizione (le sole proprietà che servono a ricostruire le righe). */
export interface TextItemLike {
  str?: unknown;
  transform?: number[];
  width?: number;
  height?: number;
  dir?: string;
}

/**
 * T5.9 — Ricostruisce il testo di una pagina per RIGHE e COLONNE dalle coordinate degli item (pdf.js li consegna nell'ordine del
 * flusso del file, che nelle tabelle non è quello di lettura). Si lavora nello spazio della pagina COME SI VEDE (`viewTransform`
 * = matrice della vista di pdf.js, che include la rotazione della pagina: le schede in orizzontale sono pagine ruotate di 90°):
 * righe dall'alto in basso, celle da sinistra a destra; uno spazio largo fra due celle diventa « | ». Se più di un quinto del testo
 * non scorre in orizzontale (testo davvero ruotato nella pagina) si torna alla vecchia unione: nessuna ipotesi sulla geometria.
 */
const joinFlow = (items: TextItemLike[]): string =>
  items
    .map((it) => (typeof it?.str === "string" ? it.str : ""))
    .join(" ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

// Colonne di PROSA (giornale) e non celle di tabella: righe con due o più blocchi lunghi. Intercalarle mescolerebbe due sequenze di
// lettura indipendenti, quindi nel dubbio la pagina resta nell'ordine del flusso del file.
// ponytail: soglie 1,5× e 0,15× del corpo, 45 caratteri per le colonne di prosa, tarate su 5 PDF reali; le celle di tabella che vanno a capo restano su righe separate (es. «MORFINA | 20 mg» / «CLORIDRATO | 10mg/ml»), upgrade: unire le righe di continuazione quando compare un caso che confonde il modello.
const PROSE_CELL_CHARS = 45;
const looksLikeProseColumns = (lines: Array<Array<{ str: string }>>): boolean => {
  const multi = lines.filter((l) => l.length >= 2);
  if (multi.length < 3) return false;
  const prose = multi.filter((l) => l.filter((c) => c.str.trim().length >= PROSE_CELL_CHARS).length >= 2);
  return prose.length >= 3 && prose.length / multi.length >= 0.3;
};

export function reconstructPageText(items: TextItemLike[], viewTransform: number[] = [1, 0, 0, -1, 0, 0]): string {
  type Cell = { str: string; x: number; y: number; w: number; h: number };
  const [va, vb, vc, vd, ve, vf] = viewTransform;
  const cells: Cell[] = [];
  let notHorizontal = 0;
  for (const it of items) {
    if (typeof it?.str !== "string" || !it.str.trim() || !Array.isArray(it.transform)) continue;
    if (it.dir === "rtl") return joinFlow(items); // scrittura da destra a sinistra: nessuna ricostruzione bidirezionale, si resta sul flusso del file
    const [a, b, c, d, tx, ty] = it.transform;
    // Direzione della scrittura nello spazio della vista: orizzontale da sinistra a destra?
    const dx = va * a + vc * b;
    const dy = vb * a + vd * b;
    if (!(dx > 0 && Math.abs(dy) <= 0.05 * dx)) notHorizontal++;
    const h = Math.abs(it.height || Math.hypot(c, d) || Math.hypot(a, b)) || 10;
    cells.push({
      str: it.str,
      x: va * tx + vc * ty + ve,
      y: vb * tx + vd * ty + vf,
      h,
      w: typeof it.width === "number" ? it.width : it.str.length * h * 0.5,
    });
  }
  if (cells.length === 0) return joinFlow(items); // item senza coordinate: nulla da ricostruire
  if (notHorizontal / cells.length > 0.2) return joinFlow(items);
  // Righe: dall'alto in basso (y crescente nella vista); una cella appartiene alla riga se la sua y dista meno di mezza altezza.
  cells.sort((p, q) => p.y - q.y || p.x - q.x);
  const lines: Cell[][] = [];
  for (const cell of cells) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line[0].y - cell.y) <= Math.max(1.5, Math.min(line[0].h, cell.h) * 0.5)) line.push(cell);
    else lines.push([cell]);
  }
  for (const line of lines) line.sort((p, q) => p.x - q.x);
  if (looksLikeProseColumns(lines)) return joinFlow(items);
  return lines
    .map((line) => {
      let out = line[0].str;
      for (let i = 1; i < line.length; i++) {
        const prev = line[i - 1];
        const cur = line[i];
        const gap = cur.x - (prev.x + prev.w);
        const h = Math.max(prev.h, cur.h);
        const touching = gap < h * 0.15 && !/\s$/.test(prev.str) && !/^\s/.test(cur.str);
        out += gap > h * 1.5 ? " | " : touching ? "" : " ";
        out += cur.str;
      }
      return out.replace(/[ \t]+$/, "");
    })
    .join("\n")
    .trim();
}

/**
 * `gate` = testo come sempre (unione dei frammenti): decide se la pagina è testo, scansione o testo cifrato (MIN_TEXT_CHARS, T5.6).
 * `content` = ciò che si restituisce come testo della pagina: con `structured` è quello per righe e colonne. Il gate NON deve dipendere
 * dalla formattazione (i separatori « | » aggiungono caratteri e farebbero passare per testo una scansione).
 */
async function extractPageText(page: any, structured = false): Promise<{ gate: string; content: string }> {
  try {
    const tc: any = await page.getTextContent();
    const gate = joinFlow(tc.items || []);
    return { gate, content: structured ? reconstructPageText(tc.items || [], page.getViewport?.({ scale: 1 })?.transform) : gate };
  } catch {
    return { gate: "", content: "" };
  }
}

async function renderPageImage(
  page: any,
  scale: number,
  quality: number,
): Promise<string | null> {
  let canvas: HTMLCanvasElement | null = null;
  try {
    const viewport = page.getViewport({ scale });
    canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    // pdfjs typings recenti richiedono `canvas` nel render context
    await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;
    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    const commaIdx = dataUrl.indexOf(",");
    return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : null;
  } catch (e) {
    console.warn("[pdfPreprocess] render pagina fallito:", e);
    return null;
  } finally {
    if (canvas) canvas.width = canvas.height = 0; // libera il buffer del canvas, anche in caso di errore
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Esposizioni pubbliche
// ─────────────────────────────────────────────────────────────────────────────

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
// Composizione affine nella convenzione PDF (riga × matrice): prima `a`, poi `b`.
function mul(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

type Pt = [number, number];
// Taglia un poligono contro un rettangolo (Sutherland–Hodgman) e ne restituisce l'area (formula dei lacci).
function clippedArea(poly: Pt[], x0: number, y0: number, x1: number, y1: number): number {
  const edges: Array<(p: Pt) => number> = [
    (p) => p[0] - x0, // dentro se ≥ 0
    (p) => x1 - p[0],
    (p) => p[1] - y0,
    (p) => y1 - p[1],
  ];
  let out = poly;
  for (const inside of edges) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i];
      const prev = input[(i + input.length - 1) % input.length];
      const dc = inside(cur);
      const dp = inside(prev);
      if (dc >= 0 !== dp >= 0) {
        const t = dp / (dp - dc);
        out.push([prev[0] + t * (cur[0] - prev[0]), prev[1] + t * (cur[1] - prev[1])]);
      }
      if (dc >= 0) out.push(cur);
    }
    if (out.length === 0) return 0;
  }
  let area = 0;
  for (let i = 0; i < out.length; i++) {
    const [ax, ay] = out[i];
    const [bx, by] = out[(i + 1) % out.length];
    area += ax * by - bx * ay;
  }
  return Math.abs(area) / 2;
}

/**
 * true se UNA singola immagine copre almeno `FULL_PAGE_IMAGE_MIN_COVERAGE` della pagina.
 * `opList` è l'operator list di pdf.js (`fnArray`/`argsArray`), `OPS` la tabella dei codici (`pdfjsLib.OPS`), `view` il
 * rettangolo della pagina `[x0, y0, x1, y1]`. Si segue la matrice di trasformazione (save/restore/transform) e, a ogni
 * immagine disegnata, si ritaglia il quadrato unitario trasformato contro la pagina (le parti fuori pagina non contano).
 */
export function hasFullPageImage(
  opList: { fnArray: number[]; argsArray: any[] },
  OPS: Record<string, number>,
  view: [number, number, number, number],
): boolean {
  const [x0, y0, x1, y1] = view;
  const pageArea = (x1 - x0) * (y1 - y0);
  if (!(pageArea > 0)) return false;
  const painters = new Set(
    ["paintImageXObject", "paintInlineImageXObject", "paintImageMaskXObject", "paintJpegXObject"]
      .map((n) => OPS[n])
      .filter((n) => typeof n === "number"),
  );
  let ctm: Matrix = IDENTITY;
  const stack: Matrix[] = [];
  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() ?? IDENTITY;
    else if (fn === OPS.transform) {
      const m = opList.argsArray[i] as number[];
      if (Array.isArray(m) && m.length === 6) ctm = mul(m as Matrix, ctm);
    } else if (painters.has(fn)) {
      const quad: Pt[] = ([[0, 0], [1, 0], [1, 1], [0, 1]] as Pt[]).map(([x, y]) => [
        x * ctm[0] + y * ctm[2] + ctm[4],
        x * ctm[1] + y * ctm[3] + ctm[5],
      ]);
      if (clippedArea(quad, x0, y0, x1, y1) / pageArea >= FULL_PAGE_IMAGE_MIN_COVERAGE) return true;
    }
  }
  return false;
}

async function pageHasFullPageImage(page: any): Promise<boolean> {
  try {
    const [x0, y0, x1, y1] = page.view as number[];
    const opList = await page.getOperatorList();
    return hasFullPageImage(opList, (pdfjsLib as any).OPS, [x0, y0, x1, y1]);
  } catch {
    return false; // nel dubbio si resta sul testo digitale (comportamento precedente)
  }
}

/**
 * Espande un PDF base64 in `PageAsset[]`, uno per pagina.
 * - Pagina con testo "utile" (≥ MIN_TEXT_CHARS, leggibile, non una scansione con timbro) → mode "text"
 * - Altrimenti → render JPEG, mode "image" (da leggere con OCR)
 * - Se entrambi falliscono → placeholder testuale
 */
// ponytail: ogni stadio (classificazione, estrazione, rilettura pagine, rendering di moduli/antibiogrammi) riapre il PDF, nessun parse condiviso, upgrade: se la lettura di PDF da 50 MB supera i ~5 secondi o la memoria del browser.
export async function expandPdfPages(
  b64: string,
  opts: PdfProcessOptions = {},
): Promise<ExpandedPages> {
  const cfg = PDF_DEFAULTS; // le opzioni per chiamata sono solo quelle di PdfProcessOptions (niente più chiavi che non avevano effetto)
  const bytes = base64ToUint8Array(b64);
  if (bytes.length > cfg.MAX_PDF_BYTES) {
    throw new Error(`PDF troppo grande (${Math.round(bytes.length / 1048576)} MB, massimo ${Math.round(cfg.MAX_PDF_BYTES / 1048576)} MB)`);
  }
  const task = pdfjsLib.getDocument({ data: bytes });
  const release = async () => {
    try {
      await task.destroy?.();
    } catch {
      /* già chiuso */
    }
  };
  try {
    const pdf = await task.promise;
    if (pdf.numPages > cfg.MAX_PDF_PAGES) throw new Error(`PDF con troppe pagine (${pdf.numPages}, massimo ${cfg.MAX_PDF_PAGES})`);
    const total = Math.min(pdf.numPages, cfg.MAX_TOTAL_PAGES);
    const wanted = opts.onlyPages ? opts.onlyPages.filter((n) => Number.isInteger(n) && n >= 1 && n <= total) : null;

    const assets: ExpandedPages = [];
    for (let i = 0; i < (wanted ? wanted.length : total); i++) {
      const n = wanted ? wanted[i] : i + 1;
      const page = await pdf.getPage(n);
      try {
        const { gate: txt, content } = await extractPageText(page, opts.structuredText ?? cfg.STRUCTURED_TEXT);

        // Pagina con abbastanza testo E leggibile → si usa il testo. Se il testo è cifrato
        // da un font simbolico (tanti caratteri, ma illeggibili) si cade nel ramo immagine:
        // l'OCR/vision lo legge davvero, il testo estratto sarebbe spazzatura.
        const readable = txt.length >= cfg.MIN_TEXT_CHARS && !looksLikeCipheredText(txt);
        // Poco testo digitale + un'immagine a piena pagina = scansione con timbro/firma: va letta con OCR (T5.6). Il controllo
        // costa un'operator list, quindi si fa solo per le pagine con poco testo.
        const overlayScan = readable && txt.length <= OVERLAY_MAX_TEXT_CHARS && (await pageHasFullPageImage(page));
        if (readable && !overlayScan) {
          assets.push({ pageNum: n, mode: "text", text: content });
          continue;
        }

        const overlay = txt && !looksLikeCipheredText(txt) ? { overlayText: content } : {};
        if (opts.lazyImages) {
          // Nessun rendering ora: si produce pagina per pagina durante l'OCR (e solo dopo l'eventuale conferma su un documento lungo).
          assets.push({
            pageNum: n,
            mode: "image",
            render: async () => {
              const p = await pdf.getPage(n);
              try {
                return await renderPageImage(p, cfg.RENDER_SCALE, cfg.JPEG_QUALITY);
              } finally {
                p.cleanup?.();
              }
            },
            ...overlay,
          });
          continue;
        }
        const img = await renderPageImage(page, cfg.RENDER_SCALE, cfg.JPEG_QUALITY);
        if (img) {
          assets.push({ pageNum: n, mode: "image", inlineData: { mimeType: "image/jpeg", data: img }, ...overlay });
        } else if (txt && !looksLikeCipheredText(txt)) {
          assets.push({ pageNum: n, mode: "text", text: content }); // rendering fallito: almeno il testo digitale
        } else {
          assets.push({ pageNum: n, mode: "text", text: UNPROCESSABLE_PAGE_TEXT });
        }
      } finally {
        page.cleanup?.(); // libera le risorse della pagina (operator list, immagini decodificate)
      }
    }
    assets.totalPages = pdf.numPages;
    if (opts.lazyImages) assets.release = release;
    else await release();
    return assets;
  } catch (e) {
    await release();
    throw e;
  }
}

// Il testo per righe/colonne (T5.9) separa le celle con « | »; le euristiche sono nate sul testo con spazi larghi: lo stesso significato.
const unpipe = (t: string) => t.replace(/ \| /g, "  ");

/**
 * Euristica: rileva se il testo di una pagina sembra un modulo con checkbox.
 * Cerca coppie SI/NO ripetute, glifi checkbox (☐ ☑ ☒ □ ✓ ✗), "X" isolate su
 * riga corta, o elenchi di etichette MAIUSCOLE tipiche dei moduli (es.
 * "ANESTESIA GENERALE", "INTUBAZIONE OROTRACHEALE").
 *
 * Ritorna true se almeno 3 indicatori di checkbox vengono rilevati.
 */
export function looksLikeCheckboxForm(rawText: string): boolean {
  if (!rawText) return false;
  const pageText = unpipe(rawText);
  let score = 0;
  // Glifi checkbox Unicode
  const glyphs = /[☐☑☒□✓✗⊠⊡]/g;
  const glyphMatches = pageText.match(glyphs);
  if (glyphMatches && glyphMatches.length >= 2) score += 2;
  // Coppie SI/NO ravvicinate (tipiche righe spunta: "SI □  NO ☑")
  const siNoPairs = pageText.match(/\bSI\b[\s□☐☑☒]*\bNO\b|\bNO\b[\s□☐☑☒]*\bSI\b/gi);
  if (siNoPairs && siNoPairs.length >= 1) score += 2;
  // "X" isolate su riga corta (checkbox spuntata)
  const xLines = pageText.match(/^[\s]*X[\s]*$/gm);
  if (xLines && xLines.length >= 2) score += 1;
  // Etichette MAIUSCOLE di ~2+ parole, separate da spazi multipli (layout form)
  const uppercaseLabels = pageText.match(/\b[A-ZÀ-Ü]{2,}(?:\s+[A-ZÀ-Ü]{2,})+\b/g);
  if (uppercaseLabels && uppercaseLabels.length >= 3) score += 1;
  // Righe con pattern "etichetta" seguito da spazi e "X"/"✓"/simbolo
  const labelCheck = pageText.match(/[A-ZÀ-Ü][a-zà-ü]+(?:\s+[A-ZÀ-Ü][a-zà-ü]+)*\s{2,}[X✓☑☒]/g);
  if (labelCheck && labelCheck.length >= 2) score += 2;
  return score >= 3;
}

// Radici dei nomi di antibiotici/antimicotici più comuni negli antibiogrammi italiani.
// Radici e non nomi interi: "ampicillin" copre AMPICILLINA, ampicillina, Ampicillin.
//
// Servono a riconoscere un antibiogramma quando le SIGLE non aiutano — il caso in cui
// tutti i farmaci hanno lo stesso stato (es. tutti "S"). Un elenco di tre o più
// antibiotici incolonnati, ciascuno seguito da una sigla, è un antibiogramma anche senza
// titolo, legenda o MIC; tre righe "ALLEGATO I" non lo sono. La lista non deve essere
// esaustiva: basta che copra abbastanza farmaci da far scattare il conteggio.
const ANTIBIOTIC_STEMS = [
  "penicillin", "ampicillin", "amoxicillin", "oxacillin", "piperacillin", "tazobactam",
  "cefazolin", "cefotaxim", "ceftriaxon", "ceftazidim", "cefepim", "cefuroxim",
  "imipenem", "meropenem", "ertapenem", "aztreonam",
  "gentamicin", "tobramicin", "amikacin", "streptomicin",
  "ciprofloxacin", "levofloxacin", "moxifloxacin", "norfloxacin",
  "eritromicin", "azitromicin", "claritromicin", "clindamicin",
  "tetraciclin", "doxiciclin", "minociclin", "tigeciclin",
  "vancomicin", "teicoplanin", "daptomicin", "linezolid",
  "rifampicin", "colistin", "fosfomicin", "nitrofurantoin",
  "trimetoprim", "sulfametoxazol", "cotrimoxazol", "metronidazol", "cloramfenicol",
  "fluconazol", "voriconazol", "caspofungin", "amfotericin",
];

/**
 * Quanti antibiotici DIVERSI compaiono nel testo della pagina.
 * Confronto su testo minuscolo: le radici sono già in minuscolo.
 */
function countDistinctAntibiotics(pageText: string): number {
  const lower = pageText.toLowerCase();
  let n = 0;
  for (const stem of ANTIBIOTIC_STEMS) {
    if (lower.includes(stem)) n++;
  }
  return n;
}

// Parola che contiene la radice di un antibiotico, seguita (dopo spazi o a capo) da una
// sigla R/I/S isolata: "CEFTAZIDIME   I   4", "CEFTAZIDIME\nI\n4",
// "PIPERACILLINA-TAZOBACTAM S". Nessun ancoraggio di riga: il testo di pdf.js arriva su
// UNA sola riga (gli item sono uniti da spazi), quello di OCR/PyMuPDF su righe separate,
// e la regola deve reggere entrambe le forme.
const ANTIBIOTIC_SIR_RE = new RegExp(
  `[a-zà-ü\\-/]*(?:${ANTIBIOTIC_STEMS.join("|")})[a-zà-ü\\-/]*\\s+[SIR](?=\\s|$)`,
  "gi",
);

/**
 * Quante coppie "farmaco noto → sigla R/I/S" contiene il testo, contando ogni farmaco
 * una volta sola. Sopravvive all'appiattimento della griglia purché la sigla resti
 * subito dopo il nome, come fa pdf.js leggendo la tabella riga per riga.
 */
function countAntibioticSirPairs(pageText: string): number {
  const names = new Set<string>();
  for (const m of pageText.matchAll(ANTIBIOTIC_SIR_RE)) {
    // Il flag `i` serve ai nomi ("Clindamicina", "AMIKACINA"), ma la sigla deve essere
    // MAIUSCOLA: "ciprofloxacina i controlli" è prosa, non una riga di antibiogramma.
    if (!/[SIR]$/.test(m[0])) continue;
    names.add(m[0].replace(/\s+[SIR]$/, "").toLowerCase());
  }
  return names.size;
}

/**
 * Euristica: rileva se il testo di una pagina sembra una TABELLA DI SENSIBILITÀ
 * (antibiogramma / antimicogramma).
 *
 * Perché serve: l'estrazione testuale di pdf.js appiattisce la griglia e la colonna
 * R/I/S si stacca dalla riga del farmaco. Il modello, leggendo solo il testo, ricostruisce
 * l'associazione a caso — e un antibiotico SENSIBILE riportato come RESISTENTE è un errore
 * clinicamente pericoloso, non cosmetico (caso reale: Enterococcus faecalis, 10/07/2026,
 * ampicillina S letta come R). Le pagine rilevate qui vengono rese in JPEG e allegate al
 * prompt, così il modello legge la griglia con gli occhi invece che indovinarla.
 *
 * Volutamente generosa: un falso positivo costa un'immagine in più nel prompt, un falso
 * negativo costa un antibiogramma invertito.
 *
 * Il caso "tutte le sigle uguali" (es. tutti S), che le sole lettere non distinguono da
 * un elenco numerato, è coperto dal riconoscimento dei NOMI dei farmaci: vedi
 * ANTIBIOTIC_STEMS. Restano fuori solo gli antibiogrammi che non nominano nessuno dei
 * farmaci in lista, non hanno titolo né legenda e hanno tutte le sigle uguali — a quel
 * punto nel testo non è rimasto alcun segnale su cui appoggiarsi.
 */
export function looksLikeSusceptibilityTable(rawText: string): boolean {
  if (!rawText) return false;
  const pageText = unpipe(rawText);
  let score = 0;
  // Titolo esplicito della sezione.
  if (/antibiogramma|antimicogramma|antibiogram/i.test(pageText)) score += 2;
  // Legenda della colonna: "R: Resistente  I: Intermedio  S: Sensibile".
  if (/\bR\s*:\s*Resistente/i.test(pageText) && /\bS\s*:\s*Sensibile/i.test(pageText)) score += 2;
  // Concentrazione minima inibente: compare praticamente solo negli antibiogrammi.
  if (/\bMIC\b/.test(pageText)) score += 1;
  // Coppia di termini che, insieme, indicano un referto di sensibilità.
  if (/sensibil/i.test(pageText) && /resistent/i.test(pageText)) score += 1;

  // Righe "NOME_FARMACO   S" — nome in maiuscolo seguito da una sigla R/I/S isolata.
  // È la forma PERICOLOSA: lo stato sta in colonna, quindi l'appiattimento del testo lo
  // stacca dalla riga. Da sola deve bastare a mandare la pagina al modello di visione,
  // perché un antibiogramma incolonnato può non avere né titolo, né legenda, né MIC.
  //
  // Guardia contro i falsi positivi: servono almeno DUE sigle distinte fra S, I e R.
  // Senza, tre righe tipo "ALLEGATO I" / "SEZIONE I" farebbero scattare il rilevatore.
  //
  // ⚠️ La classe del nome NON può contenere `\s`: includerebbe il newline, e il pattern
  // divorerebbe più righe in un match solo, contandone una invece di cinque. Solo spazi
  // e tab, così ogni riga conta per sé.
  const letters = new Set<string>();
  const rowRe = /^[A-ZÀ-Ü][A-ZÀ-Ü0-9\-/. \t]{2,40}[ \t]+([SIR])\b/gm;
  let m: RegExpExecArray | null;
  let rowCount = 0;
  while ((m = rowRe.exec(pageText)) !== null) {
    rowCount++;
    letters.add(m[1]);
  }
  if (rowCount >= 3) {
    // Due modi indipendenti di essere sicuri che quelle righe siano un antibiogramma:
    // sigle diverse fra loro (S accanto a I o R), oppure nomi di antibiotici riconosciuti.
    // Il secondo copre il caso in cui TUTTI i farmaci hanno lo stesso stato, dove le sigle
    // non distinguono più una tabella di sensibilità da un elenco numerato.
    const sigleDiverse = letters.size >= 2;
    const farmaciNoti = countDistinctAntibiotics(pageText) >= 3;
    score += sigleDiverse || farmaciNoti ? 3 : 2;
  }

  // Griglia APPIATTITA: tre o più farmaci noti, ciascuno seguito dalla sua sigla. È la
  // pagina di continuazione di un antibiogramma (senza titolo, legenda né MIC) e la regola
  // sopra non la vede: vuole nome e sigla a inizio riga, ma pdf.js consegna la pagina su
  // una riga sola. Caso reale (issue #6): RefertoLaboratorio_4701093, pagina 2.
  if (countAntibioticSirPairs(pageText) >= 3) score += 3;

  return score >= 3;
}

/**
 * Il testo estratto sembra CIFRATO da un font simbolico?
 *
 * Alcuni gestionali (es. referti di laboratorio) usano font con una ToUnicode map
 * sbagliata o assente: pdf.js estrae caratteri, ma sono la mappatura errata dei glifi.
 * "AMPICILLINA" diventa "$03,&,//,1$". Il testo NON è vuoto — la soglia dei 40 char per
 * l'OCR non scatta — ma è illeggibile, e nessuna euristica basata sul contenuto (nomi di
 * farmaci, legenda R/I/S) può funzionarci sopra.
 *
 * Segnale indipendente dal contenuto: la quota di VOCALI. In italiano una parola ha ~45%
 * di vocali; un font che rimappa le lettere a caso avvicina quella quota al livello
 * alfabetico casuale (~24%), e in pratica la fa crollare ben più in basso. Misurato sui
 * documenti reali: sano 46-47%, cifrato 16%. Soglia a 0.30 con ampio margine da entrambi
 * i lati. Si richiede un minimo di lettere, altrimenti una pagina quasi vuota (poche
 * sigle) darebbe un rapporto instabile.
 */
export function looksLikeCipheredText(text: string): boolean {
  const letters = (text.match(/[a-zà-ÿA-ZÀ-Ý]/g) || []).length;
  if (letters < 200) return false; // troppo poco testo per un giudizio affidabile
  const vowels = (text.match(/[aeiouàèéìòùAEIOUÀÈÉÌÒÙ]/g) || []).length;
  return vowels / letters < 0.3;
}

/**
 * Renderizza pagine specifiche di un PDF in JPEG base64.
 * Usato per allegare immagini di pagine checkbox-form al prompt di estrazione.
 */
export async function renderPagesAsJpeg(
  b64: string,
  pageNums: number[],
  scale: number = PDF_DEFAULTS.FORM_RENDER_SCALE,
  quality: number = PDF_DEFAULTS.FORM_JPEG_QUALITY,
): Promise<Array<{ pageNum: number; inlineData: { mimeType: string; data: string } }>> {
  if (pageNums.length === 0) return [];
  const bytes = base64ToUint8Array(b64);
  const task = pdfjsLib.getDocument({ data: bytes });
  const results: Array<{ pageNum: number; inlineData: { mimeType: string; data: string } }> = [];
  try {
    const pdf = await task.promise;
    for (const n of pageNums) {
      if (n < 1 || n > pdf.numPages) continue;
      const page = await pdf.getPage(n);
      const img = await renderPageImage(page, scale, quality);
      page.cleanup?.();
      if (img) {
        results.push({ pageNum: n, inlineData: { mimeType: "image/jpeg", data: img } });
      }
    }
    return results;
  } finally {
    await task.destroy?.();
  }
}
