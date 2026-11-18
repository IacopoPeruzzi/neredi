// Unione di analisi documentali (DocumentAnalysis) per `fileId`.
import type { DocumentAnalysis, ExtractedField, ExtractedItem, FileData, ItemSnapshot } from "@/types";

/**
 * Aggiunge/sostituisce per `fileId`, mantenendo l'ordine di `base`.
 * `keepValidated`: un'analisi già VALIDATA dall'utente in `base` non viene mai sostituita (le sue correzioni
 * valgono più di un risultato arrivato dopo, per esempio una ri-analisi in ritardo).
 */
export function mergeAnalyses(base: DocumentAnalysis[], extra: DocumentAnalysis[], keepValidated = false): DocumentAnalysis[] {
  const byId = new Map(base.map((d) => [d.fileId, d]));
  for (const d of extra) {
    if (keepValidated && byId.get(d.fileId)?.isValidated) continue;
    // Una nuova analisi dello stesso documento (anche in ritardo) conserva la nota e conta i fallimenti di fila.
    const prev = byId.get(d.fileId);
    byId.set(d.fileId, prev ? carryOverAnalysis(prev, d) : d);
  }
  return Array.from(byId.values());
}

/**
 * Aggiunge le risposte alla chat saltando quelle già presenti con lo stesso `replyId`: una consegna ritentata non le
 * duplica, ma due risposte legittimamente identiche ("Ok") a domande diverse restano entrambe.
 */
export function appendUniqueMessages<M extends { replyId?: string }>(base: M[], extra: M[]): M[] {
  const out = [...base];
  for (const m of extra) if (!m.replyId || !out.some((x) => x.replyId === m.replyId)) out.push(m);
  return out;
}

/** Un documento non letto (analisi fallita) non può diventare «validato»; annullare una validazione già presente resta sempre possibile. */
export function blocksValidation(doc: Pick<DocumentAnalysis, "hasError" | "isValidated"> | undefined): boolean {
  return !!doc?.hasError && !doc.isValidated;
}

/**
 * Pagine di un documento che non sono state lette (OCR fallito o non eseguito), in ordine e senza duplicati.
 * Il rapporto può arrivare da un ZIP importato o da sessioni vecchie: se non è coerente (`pagesTotal` mancante o pagine
 * fuori dal documento) quelle pagine si ignorano, così un file manomesso non inventa avvisi né blocca la validazione.
 */
export function unreadPages(doc: Pick<DocumentAnalysis, "extraction"> | undefined): number[] {
  const e = doc?.extraction;
  if (!e || typeof e !== "object") return [];
  const total = e.pagesTotal;
  if (!Number.isInteger(total) || total <= 0) return [];
  const nums = [e.failedPages, e.skippedPages]
    .flatMap((a) => (Array.isArray(a) ? a : []))
    .filter((n): n is number => Number.isInteger(n) && n > 0 && n <= total);
  return [...new Set(nums)].sort((a, b) => a - b);
}

/** "7, 12–15, 21–60": elenco di pagine con gli intervalli consecutivi raccolti (per l'avviso di pagine non lette). */
export function formatPageRanges(pages: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < pages.length; ) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    out.push(j - i >= 2 ? `${pages[i]}–${pages[j]}` : pages.slice(i, j + 1).join(", "));
    i = j + 1;
  }
  return out.join(", ");
}

/** Se le pagine non lette sono una coda continua (documento lungo analizzato solo in parte): «1–20 di 60». */
export function analyzedPrefix(doc: Pick<DocumentAnalysis, "extraction"> | undefined): { upTo: number; of: number } | null {
  const e = doc?.extraction;
  const unread = unreadPages(doc);
  if (!e || unread.length === 0) return null;
  const upTo = unread[0] - 1;
  const isTail = unread.every((n, i) => n === unread[0] + i) && unread.at(-1) === e.pagesTotal;
  return isTail && upTo >= 1 ? { upTo, of: e.pagesTotal } : null;
}

// ── Idoneità al ragionamento (D2/T6.1): UNA sola regola, usata da chat, sidebar e validazione ─────────────────────────────
/** Dopo questo numero di analisi fallite l'opzione «prosegui senza» viene messa in evidenza. */
export const EXCLUDE_HIGHLIGHT_AFTER = 3;

type EligibilityFields = Pick<DocumentAnalysis, "isValidated" | "excluded">;

/** Un documento entra nella conversazione SOLO se è validato (e non escluso). Un documento nuovo resta fuori finché non lo si valida. */
export const isEligible = (d: EligibilityFields): boolean => !!d.isValidated && !d.excluded;

/** Per «Avvia chat»: il documento è stato deciso dal fisioterapista (validato o escluso con consapevolezza). */
export const isResolved = (d: EligibilityFields): boolean => !!d.isValidated || !!d.excluded;

export const eligibleDocuments = <T extends EligibilityFields>(docs: T[]): T[] => docs.filter(isEligible);

/** Si può proseguire senza un documento solo se non è stato letto (e non è già validato). */
export const canExclude = (d: Pick<DocumentAnalysis, "hasError" | "isValidated">): boolean => !!d.hasError && !d.isValidated;

/**
 * Voci di un documento come le vede il MODELLO: senza i metadati di revisione (`original`, `manual`: il valore precedente a una correzione e
 * la provenienza manuale non sono dati clinici e non vanno mai nel contesto). Tiene tutti gli altri campi com'erano.
 * Va pubblicata PRIMA dei metadati stessi (#31): un rollback del frontend deve già proiettare i campi giusti.
 */
export function itemsForModel<T extends object>(items: T[]): Array<Omit<T, "original" | "manual">> {
  return items.map((it) => {
    const { original: _o, manual: _m, ...rest } = it as T & { original?: unknown; manual?: unknown };
    return rest;
  });
}

/**
 * Correzione di un campo da parte del fisioterapista (#31). Alla PRIMA modifica salva i valori di prima in `original` (mai sovrascritto dalle
 * successive); se i tre campi tornano uguali all'originale, `original` si toglie. Le voci aggiunte a mano (`manual`) non hanno un originale.
 * Per i dati vecchi (senza marcatori) l'«originale» è il valore prima della prima correzione in questa sessione di lavoro, non necessariamente quello dell'AI.
 */
export function applyItemEdit(item: ExtractedItem, field: ExtractedField, value: string): ExtractedItem {
  const next: ExtractedItem = { ...item, [field]: value };
  if (item.manual) {
    const { original: _o, ...rest } = next; // una voce manuale non ha mai un originale (nemmeno se un file esterno ne portava uno)
    return rest;
  }
  const base: ItemSnapshot = item.original ?? { category: item.category, value: item.value, source: item.source };
  if (next.category === base.category && next.value === base.value && next.source === base.source) {
    const { original: _o, ...rest } = next;
    return rest;
  }
  return { ...next, original: base };
}

/** Voce da un file esterno (ZIP importato): `original` solo se è uno snapshot ben formato, `manual` solo se `true`; il resto invariato. */
export function sanitizeItemMetadata<T extends object>(item: T): T {
  const { original, manual, ...rest } = item as T & { original?: unknown; manual?: unknown };
  const o = original as Partial<ItemSnapshot> | null | undefined;
  const wellFormed = !!o && typeof o === "object" && typeof o.category === "string" && typeof o.value === "string" && typeof o.source === "string";
  const it = rest as { category?: unknown; value?: unknown; source?: unknown };
  // Incoerenti con la voce → scartati: una voce manuale non ha originale; uno snapshot uguale ai valori correnti non dice nulla.
  const validOriginal = wellFormed && manual !== true && !(o!.category === it.category && o!.value === it.value && o!.source === it.source);
  return {
    ...(rest as T),
    ...(validOriginal ? { original: { category: o!.category, value: o!.value, source: o!.source } } : {}),
    ...(manual === true ? { manual: true } : {}),
  };
}

/** Stato di un documento analizzato, per etichette e indicatori in validazione (un solo posto: tab e intestazione dicono la stessa cosa). */
export type DocumentStatus = "excluded" | "validated" | "failed" | "partial" | "toValidate";
export function documentStatus(d: Pick<DocumentAnalysis, "isValidated" | "excluded" | "hasError" | "extraction">): DocumentStatus {
  if (d.excluded) return "excluded";
  if (d.isValidated) return "validated";
  if (d.hasError) return "failed";
  if (unreadPages(d).length > 0 || d.extraction?.truncatedAtChar) return "partial";
  return "toValidate";
}
export const DOCUMENT_STATUS_LABEL: Record<DocumentStatus | "processing", string> = {
  processing: "In elaborazione",
  toValidate: "Da validare",
  validated: "Validato",
  excluded: "Escluso",
  failed: "Analisi non riuscita",
  partial: "Letto in parte",
};

/** Elenco delle voci validate che si antepone al testo indicizzato per il RAG: SOLO categoria, valore e fonte (mai i metadati di revisione). */
export function validatedItemsText(items: Array<{ category: string; value: string; source?: string }>): string {
  return items.map((it) => `- ${it.category}: ${it.value}${it.source ? ` (${it.source})` : ""}`).join("\n");
}

/**
 * Documenti della sessione che NON stanno ancora contribuendo alla conversazione (#32), per l'avviso in chat.
 * - `toValidate`: analizzati ma non risolti (né validati né esclusi), contati per fileId: stessa regola `isResolved` di «Avvia chat».
 * - `analyzing`: file già caricati senza analisi (l'analisi sta girando); si conta solo se `isAnalyzing`, per non inventare avvisi su file senza analisi di sessioni vecchie.
 */
export function pendingDocuments(
  files: Array<Pick<FileData, "id" | "status">>,
  docs: Array<Pick<DocumentAnalysis, "fileId" | "isValidated" | "excluded">>,
  isAnalyzing: boolean,
): { analyzing: number; toValidate: number } {
  const analysed = new Set(docs.map((d) => d.fileId));
  const analyzing = isAnalyzing ? new Set(files.filter((f) => !analysed.has(f.id) && f.status !== "error").map((f) => f.id)).size : 0;
  const toValidate = new Set(docs.filter((d) => !isResolved(d)).map((d) => d.fileId)).size;
  return { analyzing, toValidate };
}

/** Note del professionista sui documenti esclusi: il modello sa che esistono e perché mancano, ma non ne vede il contenuto. */
export function exclusionNotes(docs: DocumentAnalysis[]): Array<{ fileName: string; note: string }> {
  return docs
    .filter((d) => d.excluded === true && typeof d.professionalNote === "string" && d.professionalNote.trim())
    .map((d) => ({ fileName: d.fileName, note: d.professionalNote!.trim() }));
}

/** Una nuova analisi sostituisce la voce: conta i fallimenti di fila e conserva la nota; l'esclusione decade (il documento torna da decidere). */
export function carryOverAnalysis(prev: DocumentAnalysis | undefined, result: DocumentAnalysis): DocumentAnalysis {
  return {
    ...result,
    failedAttempts: result.hasError ? (prev?.failedAttempts ?? (prev?.hasError ? 1 : 0)) + 1 : undefined,
    ...(typeof prev?.professionalNote === "string" && prev.professionalNote ? { professionalNote: prev.professionalNote } : {}),
  };
}
