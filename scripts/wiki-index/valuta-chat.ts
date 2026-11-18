#!/usr/bin/env tsx
// Fase 6b — PROVA APPROFONDITA della chat con e senza wiki, su pazienti di prova (la lanci TU, con la tua chiave Gemini; FUORI da Lovable,
// da ai-proxy e da Supabase). Per ogni paziente × conversazione (3 messaggi) × ripetizione chiede la risposta in due condizioni:
//   A = SENZA wiki (com'è oggi in produzione)   B = CON wiki, con la query REALE dell'app (solo il messaggio dell'utente)
//   C (opzionale, --con-query-arricchita) = CON wiki, query = messaggio + sintesi dei documenti.
// Il contesto è ricostruito come in `useChat` (valuta-lib.ts), lo stesso prompt di sistema e gli stessi parametri della chat (temperatura 0,1, thinking «low»).
// DATI: i pazienti vengono da `DIDI_SAVE=<etichetta> scripts/local-gemini-test/run.sh …` (dati clinici reali di test, SOLO su questo computer, fuori da Git).
// I risultati (testi con dati clinici) vanno in didi-lovable-1-external-material/didi-test-output/valutazione-<data>/: schede per la valutazione CIECA,
// la chiave (quale risposta è quale condizione), le metriche. Il terminale stampa solo numeri.
// SPESA: tetto rigido (--budget-usd, default 1,2) su token reali; prezzi di riferimento prudenti, da verificare in AI Studio (DIDI_PRICE_IN / DIDI_PRICE_OUT, USD per milione).
//   export GEMINI_API_KEY="..."
//   npx tsx scripts/wiki-index/valuta-chat.ts --pazienti a,b,c            # piano e stima, NON spende
//   npx tsx scripts/wiki-index/valuta-chat.ts --pazienti a,b,c --vai      # esegue
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { embedTexts, cosine, MODEL as EMBED_MODEL, DIM as EMBED_DIM, type FetchLike } from "./embed";
import type { WikiIndex } from "./index-file";
import { selectWikiChunks, DEFAULT_MIN_SIMILARITY } from "../../supabase/functions/rag-search/wiki";
import { toNativePayload } from "../../supabase/functions/_shared/gemini-request";
import { buildWikiContextMessage } from "../../src/lib/rag/wikiContext";
import { buildSystemPrompt } from "../../src/lib/ai/prompts";
import { MODEL_CHAT } from "../../src/config/constants";
import { WIKI_INDEX_DIR, TEST_OUTPUT_DIR } from "./paths";
import { assembleContents, chunkDocs, topChunks, ragContext, estimateTokens, Budget, chargeFor, cacheKey, embedTokensUpperBound, isInside, unsupportedNumbers, mentionsWiki, blindOrder, rng, SafeError, safeMessage, classifyFinish, SCRIPTS, type PazDoc, type Msg } from "./valuta-lib";

type SysCtx = Parameters<typeof buildSystemPrompt>[0];
const arg = (name: string) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const flag = (name: string) => process.argv.includes(name);

const positive = (v: string | undefined, dflt: number): number => {
  if (v === undefined || v === "") return dflt;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) { console.error("Errore: tetto e prezzi (DIDI_PRICE_*, --budget-usd) devono essere numeri finiti maggiori di zero."); process.exit(1); }
  return n;
};
const labels = (arg("--pazienti") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
if (labels.some((l) => !/^[A-Za-z0-9_-]+$/.test(l))) { console.error("Errore: le etichette dei pazienti possono contenere solo lettere, numeri, «_» e «-» (finiscono nei nomi dei file)."); process.exit(1); }
const fatal = (e: unknown): never => { console.error(`Errore: ${safeMessage(e)}`); process.exit(1); };
if (labels.length === 0) { console.error("Uso: --pazienti etichetta1,etichetta2 (file in <materiali>/didi-test-output/pazienti/)"); process.exit(1); }
const scripts = SCRIPTS.filter((s) => !arg("--script") || arg("--script")!.split(",").includes(s.id));
const repeats = Math.max(1, Math.min(10, Math.floor(Number(arg("--ripetizioni") ?? 2)) || 2));
const capUsd = positive(arg("--budget-usd"), 1.2);
const soloRicerca = flag("--solo-ricerca"); // NON genera risposte: confronta solo cosa troverebbe la ricerca nella wiki con la query reale e con quella arricchita (costa solo gli embedding)
const withC = flag("--con-query-arricchita") || soloRicerca;
const conds = withC ? (["A", "B", "C"] as const) : (["A", "B"] as const);
type Cond = (typeof conds)[number];
const priceIn = positive(process.env.DIDI_PRICE_IN, 0.5);
const priceOut = positive(process.env.DIDI_PRICE_OUT, 3);
const model = process.env.DIDI_MODEL || MODEL_CHAT;
const pace = process.env.DIDI_PACE_MS !== undefined ? Number(process.env.DIDI_PACE_MS) : 300;
const threshold = Number(process.env.RAG_WIKI_MIN_SIMILARITY) || DEFAULT_MIN_SIMILARITY;
/** Sintesi dei primi documenti aggiunta alla query della condizione C: UNA sola definizione, usata dal piano e dall'esecuzione. */
const enrichedContext = (docs: PazDoc[]): string => docs.slice(0, 3).map((d) => d.summary).join(" ").slice(0, 700);
const OUT_TOKENS_EST = 2500; // risposta + thinking «low»: stima REALISTICA per il piano
// Differenze volute rispetto alla chat (dichiarate): maxOutputTokens 8192 invece di 16384 (serve a far valere il tetto di spesa: ogni chiamata prenota il caso peggiore),
// recupero del paziente SOLO vettoriale sui testi integrali (la produzione è ibrida RRF, con prefissi di contesto e dati validati). Il confronto A/B riguarda la WIKI:
// i due bracci ricevono lo stesso contesto del paziente, ma non è identico a quello di produzione.
const MAX_OUT = Math.min(32768, Math.floor(positive(process.env.DIDI_MAX_OUT, 8192)));
const THINK_MARGIN = 2048;
const priceEmbed = positive(process.env.DIDI_PRICE_EMBED, 0.3); // USD per milione di token, prudente

// I risultati contengono dati clinici: la cartella dei materiali deve stare FUORI dal repository (anche attraverso symlink), prima di qualunque spesa o scrittura.
try {
  fs.mkdirSync(TEST_OUTPUT_DIR, { recursive: true, mode: 0o700 });
  const repoRoot = fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."));
  if (isInside(fs.realpathSync(TEST_OUTPUT_DIR), repoRoot)) throw new SafeError("la cartella dei materiali è DENTRO il repository: spostala fuori (DIDI_MATERIAL_DIR) per non rischiare di committare dati clinici");
} catch (e) {
  console.error(`Errore: ${safeMessage(e)}`);
  process.exit(1);
}
let index: WikiIndex;
let patients: Array<{ label: string; docs: PazDoc[]; file: string }>;
try {
  index = JSON.parse(fs.readFileSync(path.join(WIKI_INDEX_DIR, "index.json"), "utf-8"));
  patients = labels.map((l) => {
    const p = path.join(TEST_OUTPUT_DIR, "pazienti", `${l.replace(/[^A-Za-z0-9_-]/g, "_")}.json`);
    if (!fs.existsSync(p)) throw new SafeError(`paziente #${labels.indexOf(l) + 1} non trovato in pazienti/: crealo con DIDI_SAVE=<etichetta> scripts/local-gemini-test/run.sh …`);
    try { return { label: l, docs: (JSON.parse(fs.readFileSync(p, "utf-8")).documents ?? []) as PazDoc[], file: p }; } catch { throw new SafeError(`file del paziente #${labels.indexOf(l) + 1} non leggibile`); }
  });
} catch (e) {
  console.error(`Errore: ${safeMessage(e)}`);
  process.exit(1);
}

// ── Piano e stima (senza rete) ────────────────────────────────────────────────────────────────────────────────────────
const turnsPerConv = 3;
const budget = new Budget(capUsd, priceIn, priceOut);
let estCalls = 0;
let estCost = 0;
for (const p of patients) {
  const sysChars = buildSystemPrompt({ documentsData: p.docs.map((d) => ({ fileName: d.fileName })) } as unknown as SysCtx).length;
  const docChars = JSON.stringify(p.docs.map((d) => ({ s: d.summary, d: d.data }))).length;
  for (const _s of scripts) for (let r = 0; r < repeats; r++) for (const _c of conds) for (let t = 0; t < turnsPerConv; t++) {
    const inTok = estimateTokens(sysChars + docChars) + 3500 /* RAG paziente */ + 1800 /* wiki */ + t * 1200 /* cronologia */;
    estCalls++;
    estCost += budget.cost(inTok, OUT_TOKENS_EST);
  }
}
let embedTokens = 0;
// Embedding: limite SUPERIORE garantito (byte UTF-8, tetto 2048 token per testo), lo stesso usato in esecuzione. Domande una volta, e per paziente se --con-query-arricchita.
const uniqQuestions = [...new Set(scripts.flatMap((s) => s.turns))];
const questionBound = uniqQuestions.reduce((n, q) => n + embedTokensUpperBound(q), 0);
for (const p of patients) embedTokens += chunkDocs(p.docs).reduce((n, c) => n + embedTokensUpperBound(c.content), 0);
embedTokens = 3 * (embedTokens + questionBound + (withC ? patients.reduce((t, p) => t + uniqQuestions.reduce((n, q) => n + embedTokensUpperBound(`${q}\n${enrichedContext(p.docs)}`), 0), 0) : 0)); // ×3: tentativi ripetuti
const estEmbed = (embedTokens * priceEmbed) / 1e6;
estCost += estEmbed;
if (soloRicerca) { estCost = estEmbed; estCalls = 0; } // nessuna generazione
console.log(`Pazienti: ${patients.map((p, i) => `#${i + 1} (${p.docs.length} doc)`).join(", ")}. Conversazioni: ${scripts.length}×${turnsPerConv} messaggi, ${repeats} ripetizioni, condizioni ${conds.join("/")}.`);
console.log(`Modello: ${model}. Chiamate previste: ${estCalls}. Stima PRUDENTE: ≈ $${estCost.toFixed(2)} (prezzi di riferimento $${priceIn}/M in, $${priceOut}/M out — verificali in AI Studio e correggili con DIDI_PRICE_IN/DIDI_PRICE_OUT). Tetto rigido: $${capUsd} (si ferma prima di ogni chiamata se il caso PEGGIORE di quella chiamata lo supererebbe). Incluso ≈ $${estEmbed.toFixed(3)} di embedding.`);
console.log(`Approssimazioni dichiarate: recupero del paziente solo vettoriale (produzione: ibrido), max output ${MAX_OUT} token.`);
if (estCost > capUsd) { console.error(`La stima supera il tetto: riduci pazienti, conversazioni (--script) o ripetizioni.`); process.exit(2); }
if (!flag("--vai")) { console.log("\nNon ho speso nulla. Per eseguire: aggiungi --vai (serve GEMINI_API_KEY)."); process.exit(0); }

const dir = path.join(TEST_OUTPUT_DIR, `valutazione-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}`);
try { fs.mkdirSync(path.join(dir, "schede"), { recursive: true, mode: 0o700 }); } catch (e) { fatal(e); }
const jsonl = path.join(dir, "grezzo.jsonl");
const apiKey = process.env.GEMINI_API_KEY ?? "";
if (!apiKey) { console.error("Manca GEMINI_API_KEY (export nel terminale)."); process.exit(1); }
const fetchImpl: FetchLike = (url, init) => fetch(url, init) as ReturnType<FetchLike>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── Embedding (paziente con cache su disco, domande, wiki già indicizzata) ───────────────────────────────────────────
async function embed(texts: string[]): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 50) {
    const batch = texts.slice(i, i + 50);
    const usd = (3 * batch.reduce((n, t) => n + embedTokensUpperBound(t), 0) * priceEmbed) / 1e6; // ×3: copre i tentativi ripetuti di embedTexts sugli errori transitori
    if (!budget.canAffordUsd(usd)) throw new SafeError("tetto di spesa raggiunto negli embedding");
    try {
      out.push(...(await embedTexts(batch, { apiKey, fetchImpl, retries: 0 }))); // nessun tentativo ripetuto: un 5xx potrebbe essere addebitato, si ferma
    } catch (e) {
      // mai il corpo della risposta remota (potrebbe contenere testo): solo il codice di stato
      throw new SafeError(`embedding fallito (stato ${/\b[1-5]\d\d\b/.exec(String((e as Error).message))?.[0] ?? "?"})`);
    }
    budget.addUsd(usd);
  }
  return out;
}
let qEmb: number[][] = [];
let qVec = new Map<string, number>();
const qEnrichedEmb = new Map<string, number[]>(); // per la condizione C: messaggio + sintesi dei primi documenti
try {
for (const p of patients) {
  const cachePath = p.file.replace(/\.json$/, ".emb.json");
  const chunks = chunkDocs(p.docs);
  const key = cacheKey(chunks, EMBED_MODEL, EMBED_DIM);
  let cached: { key: string; embeddings: number[][] } | null = null;
  try { cached = JSON.parse(fs.readFileSync(cachePath, "utf-8")); } catch { /* nessuna cache */ }
  const valid = !!cached && cached.key === key && cached.embeddings.length === chunks.length && cached.embeddings.every((v) => v.length === EMBED_DIM);
  const embeddings = valid ? cached!.embeddings : await embed(chunks.map((c) => c.content));
  if (!valid) { fs.writeFileSync(cachePath, JSON.stringify({ key, embeddings }), { mode: 0o600 }); fs.chmodSync(cachePath, 0o600); } // chmod anche se il file esisteva già con permessi più aperti
  (p as unknown as { chunks: Array<{ fileName: string; content: string; embedding: number[] }> }).chunks = chunks.map((c, i) => ({ ...c, embedding: embeddings[i] }));
}
const allQuestions = [...new Set(scripts.flatMap((s) => s.turns))];
qVec = new Map(allQuestions.map((q, i) => [q, i] as const));
qEmb = await embed(allQuestions);
if (withC) for (const p of patients) {
  const ctx = enrichedContext(p.docs);
  const e = await embed(allQuestions.map((q) => `${q}\n${ctx}`));
  allQuestions.forEach((q, i) => qEnrichedEmb.set(`${p.label}|${q}`, e[i]));
}
} catch (e) {
  fatal(e);
}
console.log(`Embedding pronti (spesa finora ≈ $${budget.spentTotal.toFixed(3)}).`);
if (soloRicerca) {
  // Solo titoli di articoli e somiglianze (nessun testo clinico). Soglia di produzione: ${threshold}.
  console.log(`\nRICERCA NELLA WIKI (soglia ${threshold}). Per ogni domanda e paziente: migliore somiglianza con la query REALE (solo il messaggio) e con quella ARRICCHITA (messaggio + sintesi dei documenti).`);
  const top = (v: number[]) => index.chunks.map((k) => ({ a: k.articleTitle, s: cosine(v, k.embedding) })).sort((x, y) => y.s - x.s).slice(0, 3).map((t) => `${t.a} ${t.s.toFixed(3)}`).join(" | ");
  for (const sc of scripts) for (const q of sc.turns) for (const [pi, p] of patients.entries()) {
    console.log(`[${sc.id}] «${q.slice(0, 50)}» paziente #${pi + 1}\n   reale:     ${top(qEmb[qVec.get(q)!])}\n   arricchita: ${top(qEnrichedEmb.get(`${p.label}|${q}`)!)}`);
  }
  process.exit(0);
}

// ── Chiamata al modello ───────────────────────────────────────────────────────────────────────────────────────────────
interface Gen { text: string; inTok: number; outTok: number; ms: number; complete: boolean; finish: "ok" | "troncata" | "bloccata" | "vuota" }
async function post(url: string, payload: unknown): Promise<Response> {
  try {
    return await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey }, body: JSON.stringify(payload) });
  } catch {
    throw new SafeError("errore di rete");
  }
}
async function json(res: Response): Promise<any> {
  try { return await res.json(); } catch { throw new SafeError("risposta non valida (non è JSON)"); }
}
/** Token di input ESATTI (endpoint countTokens: gratuito). Se non si riesce a contare non si spende: il tetto non sarebbe garantito. */
async function countInput(payload: ReturnType<typeof toNativePayload>): Promise<number> {
  const res = await post(`https://generativelanguage.googleapis.com/v1beta/models/${model}:countTokens`, {
    generateContentRequest: { model: `models/${model}`, contents: payload.contents, ...(payload.systemInstruction ? { systemInstruction: payload.systemInstruction } : {}) },
  });
  if (!res.ok) throw new SafeError(`conteggio dei token fallito (stato ${res.status}): mi fermo per non rischiare il tetto`);
  const d = await json(res);
  if (typeof d?.totalTokens !== "number") throw new SafeError("conteggio dei token non valido: mi fermo");
  return d.totalTokens;
}
async function generate(system: string, contents: unknown[]): Promise<Gen | null> {
  const body = { model, contents, config: { systemInstruction: { parts: [{ text: system }] }, temperature: 0.1, maxOutputTokens: MAX_OUT, reasoning: { effort: "low" } } };
  const payload = toNativePayload(body);
  const reserve = { inTok: await countInput(payload), outTok: MAX_OUT + THINK_MARGIN }; // input esatto, output = massimo consentito + margine thinking
  if (!budget.canAfford(reserve.inTok, reserve.outTok)) return null; // il caso peggiore di QUESTA chiamata supererebbe il tetto: non si parte
  for (let attempt = 0; attempt < 3; attempt++) {
    const t0 = Date.now();
    const res = await post(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, payload);
    if (res.status === 429) { await sleep(8000 * (attempt + 1)); continue; } // quota: non fatturata, si riprova
    if (res.status >= 500) throw new SafeError(`errore del server Gemini (${res.status}): mi fermo, non so se la richiesta sia stata addebitata`);
    if (!res.ok) throw new SafeError(`Gemini ha risposto ${res.status}`);
    const d = await json(res);
    const c = chargeFor(d.usageMetadata, reserve.inTok, reserve.outTok);
    budget.add(c.inTok, c.outTok);
    // L'uso reale non può superare la prenotazione; se succede (margine thinking insufficiente) ci si ferma.
    const overrun = c.complete && (c.outTok > reserve.outTok || c.inTok > reserve.inTok);
    const text = ((d.candidates?.[0]?.content?.parts ?? []) as Array<{ text?: string; thought?: boolean }>).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
    await sleep(pace);
    return { text, inTok: c.inTok, outTok: c.outTok, ms: Date.now() - t0, complete: c.complete && !overrun, finish: classifyFinish(d.candidates?.[0]?.finishReason, text) };
  }
  throw new SafeError("Gemini: quota esaurita (429) dopo 3 tentativi");
}

// ── Esecuzione ────────────────────────────────────────────────────────────────────────────────────────────────────────
interface Rec {
  patient: string; script: string; rep: number; cond: Cond; turn: number; question: string; answer: string;
  inTok: number; outTok: number; ms: number; ragChunks: number; wiki: Array<{ article: string; sim: number }>; unsupported: string[]; wikiMention: boolean;
}
const records: Rec[] = [];
let stopped = false;
let failure: string | null = null;
const now = new Date();
// Cartella dei risultati creata SUBITO e righe salvate man mano (jsonl): un errore tardivo non perde le risposte già pagate.

try {
runAll: for (const p of patients) {
  const system = buildSystemPrompt({ documentsData: p.docs.map((d) => ({ fileName: d.fileName })) } as unknown as SysCtx);
  const chunks = (p as unknown as { chunks: Array<{ fileName: string; content: string; embedding: number[] }> }).chunks;
  for (const s of scripts) for (let rep = 0; rep < repeats; rep++) for (const cond of conds) {
    const history: Msg[] = [];
    for (const [ti, question] of s.turns.entries()) {
      const qv = qEmb[qVec.get(question)!];
      const ragTop = topChunks(qv, chunks, 8);
      const ragText = ragContext(ragTop.map((r) => r.chunk));
      let wikiMsg: string | null = null;
      let wikiInfo: Array<{ article: string; sim: number }> = [];
      if (cond !== "A") {
        const wq = cond === "C" ? qEnrichedEmb.get(`${p.label}|${question}`)! : qv;
        const rows = index.chunks.map((k) => ({ k, s: cosine(wq, k.embedding) })).sort((a, b) => b.s - a.s).slice(0, 6)
          .map(({ k, s: sim }) => ({ source: k.source, article_id: k.articleId, article_title: k.articleTitle, chunk_index: k.chunkIndex, content: k.content, similarity: sim }));
        const chosen = selectWikiChunks(rows, threshold);
        wikiMsg = buildWikiContextMessage(chosen);
        wikiInfo = chosen.map((w) => ({ article: w.articleTitle ?? "", sim: Number(w.similarity.toFixed(3)) }));
      }
      const contents = assembleContents({ docs: p.docs, history, question, ragText, wikiMsg, now });
      const g = await generate(system, contents);
      if (!g) { stopped = true; break runAll; }
      if (g.finish !== "ok") { failure = `risposta ${g.finish} (la spesa è stata addebitata): mi fermo; se è troncata alza il limite con DIDI_MAX_OUT`; break runAll; }
      const ctxText = JSON.stringify(contents) + " " + system;
      const rec: Rec = {
        patient: p.label, script: s.id, rep, cond, turn: ti, question, answer: g.text, inTok: g.inTok, outTok: g.outTok, ms: g.ms,
        ragChunks: ragTop.length, wiki: wikiInfo, unsupported: unsupportedNumbers(g.text, ctxText), wikiMention: mentionsWiki(g.text),
      };
      records.push(rec);
      fs.appendFileSync(jsonl, JSON.stringify(rec) + "\n", { mode: 0o600 });
      if (!g.complete) { failure = "token usati mancanti o oltre la prenotazione: mi fermo per non sbagliare i conti della spesa"; break runAll; }
      history.push({ role: "user", text: question }, { role: "model", text: g.text });
    }
    process.stdout.write(`\r${records.length} risposte, spesa ≈ $${budget.spentTotal.toFixed(3)}   `);
  }
}
} catch (e) {
  // solo lo stato/il messaggio breve: mai corpi di risposta remoti
  failure = safeMessage(e);
}
console.log(`\n${failure ? `INTERROTTO (${failure}): risultati parziali.` : stopped ? "FERMATO dal tetto di spesa: risultati parziali." : "Completato."} Spesa stimata sui token reali: ≈ $${budget.spentTotal.toFixed(3)} (${budget.tokens.in} token in, ${budget.tokens.out} out, embedding inclusi nel totale).`);

// ── Risultati: schede cieche + chiave + metriche
try {
// ─────────────────────────────────────────────────────────────────────
const rand = rng(Date.now() & 0xffff);
const key: Record<string, Cond[]> = {};
const groups = new Map<string, Rec[]>();
for (const r of records) { const k = `${r.patient}__${r.script}__r${r.rep}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
for (const [k, rs] of groups) {
  const order = blindOrder([...conds], rand);
  key[k] = order;
  const md = [`# Scheda ${k}`, "", "Per ogni domanda leggi le risposte (l'ordine è casuale) e segna quale preferisci, se ci sono errori clinici o attribuzioni sbagliate, e una nota.", ""];
  for (let t = 0; t < turnsPerConv; t++) {
    const turn = rs.filter((r) => r.turn === t);
    if (turn.length === 0) continue;
    md.push(`## Domanda ${t + 1}: ${turn[0].question}`, "");
    if (turn.length < conds.length) { md.push("_Confronto INCOMPLETO (esecuzione interrotta): non valutabile, risposta lasciata fuori dalla scheda._", "", "---", ""); continue; }
    order.forEach((c, i) => { const r = turn.find((x) => x.cond === c); if (r) md.push(`### Risposta ${i + 1}`, "", r.answer, ""); });
    md.push(`**Preferita:** [ ] 1  [ ] 2${withC ? "  [ ] 3" : ""}  [ ] pari   **Errori clinici:** [ ] nessuno  [ ] in ___   **Note:** `, "", "---", "");
  }
  fs.writeFileSync(path.join(dir, "schede", `${k}.md`), md.join("\n"), { mode: 0o600 });
}
fs.writeFileSync(path.join(dir, "chiave.json"), JSON.stringify(key, null, 2), { mode: 0o600 });
fs.writeFileSync(path.join(dir, "grezzo.json"), JSON.stringify(records, null, 2), { mode: 0o600 });
const metrics = conds.map((c) => {
  const rs = records.filter((r) => r.cond === c);
  const avg = (f: (r: Rec) => number) => (rs.length ? rs.reduce((n, r) => n + f(r), 0) / rs.length : 0);
  return { cond: c, risposte: rs.length, caratteriMedi: Math.round(avg((r) => r.answer.length)), tokenInMedi: Math.round(avg((r) => r.inTok)), tokenOutMedi: Math.round(avg((r) => r.outTok)),
    latenzaMediaS: Number((avg((r) => r.ms) / 1000).toFixed(1)), turniConWiki: rs.filter((r) => r.wiki.length > 0).length, chunkWikiMediPerTurno: Number(avg((r) => r.wiki.length).toFixed(2)),
    numeriNonNelContestoMediPerRisposta: Number(avg((r) => r.unsupported.length).toFixed(2)), risposteCheNominanoLaWiki: rs.filter((r) => r.wikiMention).length };
});
fs.writeFileSync(path.join(dir, "metriche.json"), JSON.stringify({ model, threshold, spentUsd: Number(budget.spentTotal.toFixed(3)), parziale: !!(failure || stopped), note: `recupero del paziente solo vettoriale (produzione: ibrido); maxOutputTokens ${MAX_OUT}`, metrics }, null, 2), { mode: 0o600 });
console.table(metrics);
console.log("Articoli entrati (solo titoli, non dati di pazienti):");
const byArt = new Map<string, number>();
for (const r of records) for (const w of r.wiki) byArt.set(w.article, (byArt.get(w.article) ?? 0) + 1);
for (const [a, n] of [...byArt].sort((x, y) => y[1] - x[1]).slice(0, 12)) console.log(`  ${n}× ${a}`);
console.log(`\nSchede da valutare (dati clinici, solo su questo computer): ${path.join(dir, "schede")}\nLa chiave resta in ${path.join(dir, "chiave.json")}: aprila SOLO dopo aver valutato.`);
} catch (e) {
  fatal(e);
}
