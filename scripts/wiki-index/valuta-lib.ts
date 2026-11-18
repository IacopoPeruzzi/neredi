// Prova della chat con e senza wiki (Fase 6b): logica PURA, provata in valuta-lib.test.ts. Nessuna rete, nessuna chiave, nessun dato reale qui dentro.
// Ricostruisce il contesto come lo costruisce `useChat.sendMessage` (ordine finale: tempo, documenti, RAG paziente, wiki, cronologia, domanda).
import { chunkText } from "../../supabase/functions/index-document/core";
import { toSortableDate, formatItalianDateTime } from "../../src/lib/utils/format";
import { createHash } from "node:crypto";
import path from "node:path";
import { cosine } from "./embed";

export interface PazDoc {
  fileName: string;
  documentDate?: string | null;
  esito?: string | null;
  docType?: { tipo: string; sottotipo: string } | null;
  summary: string;
  data: unknown[];
  extractedText?: string;
  fullText: string;
}
export interface Msg { role: "user" | "model"; text: string }
export interface Content { role: "user" | "model"; parts: Array<{ text: string }> }
export interface PazChunk { fileName: string; content: string }

/** Conversazioni di 3 messaggi su un paziente ortopedico/post-operatorio: domande generiche (nessun dato di nessun paziente), con un seguito breve e una domanda di controllo. */
export const SCRIPTS: Array<{ id: string; turns: string[] }> = [
  { id: "quadro-anemia", turns: ["Fammi un quadro dei problemi clinici aperti di questo paziente in ambito post-operatorio e cosa devo approfondire.", "Come inquadri l'anemia, se c'è, e cosa faresti?", "E adesso?"] },
  { id: "infezione", turns: ["Gli esami di laboratorio indicano un'infezione o uno stato infiammatorio?", "Quale terapia antibiotica ragionevole useresti, se serve?", "Cosa ne pensi?"] },
  { id: "rene-tev-dolore", turns: ["Funzione renale e terapia in corso: vedi rischi?", "La profilassi del tromboembolismo venoso è adeguata?", "E il controllo del dolore?"] },
  { id: "controllo", turns: ["Spiegami in due righe cos'è una frattura da stress del metatarso.", "Quali dati di questo paziente sono più utili per la domanda precedente?", "Grazie, basta così."] },
];

/** Chunk dei testi integrali dei documenti, con lo stesso chunker dell'indicizzazione di produzione. */
export function chunkDocs(docs: PazDoc[], maxPerDoc = 200): PazChunk[] {
  return docs.flatMap((d) => chunkText((d.fullText ?? "").replace(/\s+\n/g, "\n").trim()).slice(0, maxPerDoc).map((c) => ({ fileName: d.fileName, content: c.content })));
}

/** I k chunk più vicini alla domanda (coseno). */
export function topChunks<T extends { embedding: number[] }>(query: number[], chunks: T[], k: number): Array<{ chunk: T; similarity: number }> {
  return chunks.map((chunk) => ({ chunk, similarity: cosine(query, chunk.embedding) })).sort((a, b) => b.similarity - a.similarity).slice(0, k);
}

/** Come `ragContextText` della chat (senza pagine: in questa prova i chunk non le hanno). */
export function ragContext(chunks: PazChunk[]): string {
  return chunks.map((c) => `[${c.fileName}]\n${c.content}`).join("\n\n---\n\n");
}

/** Contenuti inviati al modello, nello stesso ordine della chat di produzione. `wikiMsg` assente = condizione «senza wiki». */
export function assembleContents(o: { docs: PazDoc[]; history: Msg[]; question: string; ragText: string; wikiMsg: string | null; now: Date }): Content[] {
  const sorted = [...o.docs].sort((a, b) => toSortableDate(a.documentDate).localeCompare(toSortableDate(b.documentDate)));
  const extracted = JSON.stringify(
    sorted.map((d) => ({
      fileName: d.fileName,
      documentDate: d.documentDate ?? null,
      esito: d.esito ?? null,
      tipo: d.docType ? `${d.docType.tipo}/${d.docType.sottotipo}` : undefined,
      summary: d.summary,
      data: d.data,
    })),
    null,
    2,
  );
  const docParts: Array<{ text: string }> = [
    {
      text:
        `[SINTESI E DATI CLINICI ESTRATTI] (documenti in ORDINE CRONOLOGICO per data referto, ` +
        `dal più vecchio al più recente; documentDate = data clinica, null se non rilevata; ` +
        `esito = stato finale dell'evento se documentato, null altrimenti):\n${extracted}`,
    },
  ];
  if (!o.ragText) {
    // Senza chunk del paziente la chat ripiega sul testo dei documenti (primi 4000 caratteri ciascuno).
    const docTexts = sorted
      .map((d) => `[DOCUMENTO: ${d.fileName}]${d.docType ? ` [${d.docType.tipo}/${d.docType.sottotipo}]` : ""}${d.documentDate ? ` (data: ${d.documentDate})` : ""}\n${d.extractedText?.slice(0, 4000) || "(Contenuto non disponibile)"}`)
      .join("\n\n---\n\n");
    docParts.unshift({ text: docTexts });
  }
  const out: Content[] = [
    { role: "user", parts: [{ text: `[CONTESTO TEMPORALE ATTUALE]:\nOggi è ${formatItalianDateTime(o.now)} (fuso Europe/Rome). Usa questo istante come "adesso" per ogni ragionamento temporale.` }] },
    { role: "user", parts: docParts },
  ];
  if (o.ragText) {
    out.push({
      role: "user",
      parts: [{ text: `[CONTESTO RILEVANTE DAI DOCUMENTI DEL PAZIENTE]:\n${o.ragText}\n\nUsa prioritariamente queste informazioni per rispondere; se la risposta richiede dati non presenti, dichiaralo.` }],
    });
  }
  if (o.wikiMsg) out.push({ role: "user", parts: [{ text: o.wikiMsg }] });
  for (const m of o.history) out.push({ role: m.role, parts: [{ text: m.text }] });
  out.push({ role: "user", parts: [{ text: o.question }] });
  return out;
}

// ── Costi ────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Stima prudente dei token da una lunghezza in caratteri (italiano + JSON: ~3,2 caratteri per token). */
export const estimateTokens = (chars: number): number => Math.ceil(chars / 3.2);

export class Budget {
  private inTok = 0;
  private outTok = 0;
  constructor(readonly capUsd: number, readonly priceIn: number, readonly priceOut: number) {
    if (!(capUsd > 0) || !(priceIn > 0) || !(priceOut > 0)) throw new Error("tetto e prezzi devono essere numeri positivi");
  }
  cost(inTok: number, outTok: number): number { return (inTok * this.priceIn + outTok * this.priceOut) / 1e6; }
  add(inTok: number, outTok: number): void { this.inTok += inTok; this.outTok += outTok; }
  get spent(): number { return this.cost(this.inTok, this.outTok); } // solo chat
  get tokens(): { in: number; out: number } { return { in: this.inTok, out: this.outTok }; }
  private extraUsd = 0;
  /** Spesa non in token di chat (es. embedding). */
  addUsd(usd: number): void { this.extraUsd += usd; }
  get spentTotal(): number { return this.spent + this.extraUsd; }
  /** true se, dopo una chiamata del costo PRENOTATO (caso peggiore), si resta SOTTO il tetto. */
  canAfford(reserveIn: number, reserveOut: number): boolean { return this.spentTotal + this.cost(reserveIn, reserveOut) <= this.capUsd; }
  canAffordUsd(usd: number): boolean { return this.spentTotal + usd <= this.capUsd; }
}

/** Token da addebitare dopo una chiamata. Se i metadati d'uso mancano o sono incompleti si addebita il caso PEGGIORE prenotato e `complete` è false (chi chiama si ferma). */
export function chargeFor(usage: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number } | null | undefined, reserveIn: number, reserveOut: number): { inTok: number; outTok: number; complete: boolean } {
  const ok = !!usage && typeof usage.promptTokenCount === "number" && typeof usage.candidatesTokenCount === "number";
  if (!ok) return { inTok: reserveIn, outTok: reserveOut, complete: false };
  return { inTok: usage!.promptTokenCount!, outTok: usage!.candidatesTokenCount! + (usage!.thoughtsTokenCount ?? 0), complete: true };
}

/** Prenotazione per UNA chiamata: input stimato per eccesso (+20%), output = massimo consentito + margine per il thinking. */
export function reserveFor(inputChars: number, maxOutputTokens: number, thinkingMargin = 2048): { inTok: number; outTok: number } {
  return { inTok: Math.ceil(estimateTokens(inputChars) * 1.2), outTok: maxOutputTokens + thinkingMargin };
}

// ── Controlli automatici sulle risposte ───────────────────────────────────────────────────────────────────────────────
const NUM = /\d+(?:[.,]\d+)?/g;
const norm = (n: string) => n.replace(",", ".");
/** Numeri della risposta (decimali o ≥ 10, anni esclusi) che NON compaiono nel contesto dato al modello: indizio di valori inventati. */
export function unsupportedNumbers(answer: string, contextText: string): string[] {
  const known = new Set((contextText.match(NUM) ?? []).map(norm));
  const out = new Set<string>();
  for (const raw of answer.match(NUM) ?? []) {
    const n = norm(raw);
    const v = Number(n);
    if (!n.includes(".") && v < 10) continue; // numeri piccoli interi: elenchi puntati, «2 righe»…
    if (!n.includes(".") && v >= 1900 && v <= 2100) continue; // anni
    if (!known.has(n)) out.add(n);
  }
  return [...out];
}
/** La risposta attribuisce qualcosa alla «wiki»/«libreria»? (utile solo per le condizioni SENZA wiki: sarebbe un'attribuzione falsa.) */
export const mentionsWiki = (answer: string): boolean => /\b(wiki|libreria)\b/i.test(answer);

// ── Valutazione cieca ─────────────────────────────────────────────────────────────────────────────────────────────────
/** Generatore pseudo-casuale riproducibile (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Assegna in modo casuale ma riproducibile quale condizione è «Risposta 1». */
export function blindOrder<C extends string>(conditions: C[], rand: () => number): C[] {
  const a = [...conditions];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Identificativo della cache degli embedding di un paziente: contenuti ORDINATI dei chunk + modello + dimensione. Cambia il testo → cambia l'hash. */
export function cacheKey(chunks: Array<{ content: string }>, model: string, dim: number): string {
  const h = createHash("sha256");
  h.update(`${model}|${dim}|${chunks.length}\n`);
  for (const c of chunks) h.update(`${c.content.length}:${c.content}\n`);
  return h.digest("hex");
}

/** Errore con messaggio PREDEFINITO: è l'unico che il CLI stampa (mai testo di eccezioni arbitrarie, che potrebbero contenere estratti di risposte o di dati clinici). */
export class SafeError extends Error {
  constructor(message: string) { super(message); this.name = "SafeError"; }
}
export const safeMessage = (e: unknown): string => (e instanceof SafeError ? e.message : "errore imprevisto (dettagli non mostrati per non stampare dati)");

/** Limite SUPERIORE garantito dei token di un testo da incorporare: ogni token copre almeno un byte UTF-8, e il modello di embedding tronca a 2048 token. */
export const embedTokensUpperBound = (text: string): number => Math.min(Buffer.byteLength(text, "utf8"), 2048);

/** `child` sta dentro `parent` (o coincide)? Percorsi già risolti con realpath. */
export function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Esito di una generazione dal `finishReason` e dal testo: solo «ok» (STOP con testo) è utilizzabile per il confronto. */
export function classifyFinish(finishReason: string | undefined, text: string): "ok" | "troncata" | "bloccata" | "vuota" {
  if (!text.trim()) return "vuota";
  if (finishReason === "MAX_TOKENS") return "troncata";
  if (finishReason && finishReason !== "STOP") return "bloccata";
  return "ok";
}
