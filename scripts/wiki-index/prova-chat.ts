#!/usr/bin/env tsx
// Fase 6b — PROVA LOCALE della chat con la wiki (la lanci TU, con la tua chiave Gemini; FUORI da Lovable, da ai-proxy e da Supabase).
// Per 4 casi clinici SINTETICI (inventati, nessun dato di pazienti):
//   1. incorpora la domanda (percorso nativo) e cerca nell'indice locale didi-lovable-1-external-material/didi-wiki-index/index.json con la stessa soglia di produzione;
//   2. senza --genera si ferma qui: stampa quali chunk entrerebbero (articolo, somiglianza). 1 sola chiamata Gemini (gli embedding dei 4 casi).
//   3. con --genera chiede anche una risposta alla chat SENZA e CON la wiki (8 chiamate di generazione in tutto, modello della chat,
//      stesso prompt di sistema dell'app) e salva i testi in didi-lovable-1-external-material/didi-wiki-index/prova-chat/ per leggerli e confrontarli. Stampa solo numeri.
//   export GEMINI_API_KEY="..."
//   npx tsx scripts/wiki-index/prova-chat.ts            # solo ricerca (quasi gratis)
//   npx tsx scripts/wiki-index/prova-chat.ts --genera   # anche le risposte
import fs from "node:fs";
import path from "node:path";
import { embedTexts, cosine, type FetchLike } from "./embed";
import type { WikiIndex } from "./index-file";
import { selectWikiChunks, DEFAULT_MIN_SIMILARITY } from "../../supabase/functions/rag-search/wiki";
import { buildWikiContextMessage } from "../../src/lib/rag/wikiContext";
import { buildSystemPrompt } from "../../src/lib/ai/prompts";
import { MODEL_CHAT } from "../../src/config/constants";
import { WIKI_INDEX_DIR } from "./paths";

const genera = process.argv.includes("--genera");
// Gli embedding usano il modello locale (embed.ts); la chiave Gemini serve solo per generare le risposte (--genera, da rivedere col modello locale della chat).
const apiKey = process.env.GEMINI_API_KEY ?? "";
if (genera && !apiKey) { console.error("Manca GEMINI_API_KEY (export nel terminale): serve solo con --genera."); process.exit(1); }
const DIR = WIKI_INDEX_DIR;
// Una sola cartella di output (DIDI_TAG=nuovo → prova-chat-nuovo): prima di cambiare il prompt si salva la serie vecchia, poi si rilancia con un'etichetta.
const OUT = path.join(DIR, `prova-chat${process.env.DIDI_TAG ? "-" + process.env.DIDI_TAG : ""}`);
const index: WikiIndex = JSON.parse(fs.readFileSync(path.join(DIR, "index.json"), "utf-8"));

const cases = [
  { id: "emicrania", sintesi: "Donna, 34 anni. Cefalea pulsante unilaterale 3-4 volte/mese con nausea e fotofobia, preceduta da scotomi scintillanti. Fumatrice (10 sigarette/die), assume contraccettivo orale estroprogestinico. PA 118/74. Esame neurologico nella norma.", domanda: "Quale approccio di profilassi consideri adeguato e quali rischi vanno valutati in questa paziente?" },
  { id: "scompenso", sintesi: "Uomo, 68 anni. Dispnea da sforzo ingravescente, ortopnea (3 cuscini), edemi declivi bilaterali, turgore giugulare. BNP 1.450 pg/mL, ecocardiogramma: frazione di eiezione 35%. Ipertensione e pregresso infarto.", domanda: "Come inquadri il quadro e quale terapia di base imposteresti?" },
  { id: "chetoacidosi", sintesi: "Uomo, 55 anni, diabete di tipo 1. Nausea, vomito e dolore addominale da 24 ore, respiro profondo. Glicemia 480 mg/dL, pH 7,12, bicarbonati 9 mEq/L, chetonemia elevata, potassio 4,9 mEq/L.", domanda: "Quali sono le priorità nelle prime ore di gestione?" },
  { id: "fuori-wiki", sintesi: "Uomo, 40 anni. Acufene bilaterale acuto comparso dopo un concerto molto rumoroso, ipoacusia soggettiva sulle alte frequenze, otoscopia normale.", domanda: "Che cosa consiglieresti nelle prime settimane?" },
];

const fetchImpl: FetchLike = (url, init) => fetch(url, init) as any;
const qv = await embedTexts(cases.map((c) => c.sintesi + "\n" + c.domanda), { fetchImpl });
const threshold = Number(process.env.RAG_WIKI_MIN_SIMILARITY) || DEFAULT_MIN_SIMILARITY;
console.log(`Soglia ${threshold}. Indice: ${index.chunks.length} chunk.\n`);

async function ask(system: string, texts: string[]): Promise<{ text: string; tokens: number }> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${process.env.DIDI_MODEL || MODEL_CHAT}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: texts.map((t) => ({ role: "user", parts: [{ text: t }] })) }),
  });
  if (!res.ok) throw new Error(`Gemini ha risposto ${res.status}`);
  const d = await res.json();
  return { text: (d.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join(""), tokens: d.usageMetadata?.totalTokenCount ?? 0 };
}

if (genera) fs.mkdirSync(OUT, { recursive: true });
for (const [i, c] of cases.entries()) {
  const top = index.chunks.map((k) => ({ k, s: cosine(qv[i], k.embedding) })).sort((a, b) => b.s - a.s).slice(0, 6);
  const rows = top.map(({ k, s }) => ({ source: k.source, article_id: k.articleId, article_title: k.articleTitle, chunk_index: k.chunkIndex, content: k.content, similarity: s }));
  const chosen = selectWikiChunks(rows, threshold);
  console.log(`# ${c.id}: migliori ${top.slice(0, 3).map((t) => t.s.toFixed(3)).join(" / ")} → entrano ${chosen.length}: ${chosen.map((w) => `${w.articleTitle}#${w.chunkIndex} (${w.similarity.toFixed(3)})`).join(", ") || "nessuno"}`);
  if (!genera) continue;
  const system = buildSystemPrompt({ documentsData: [{ fileName: "caso-sintetico.pdf" }] as any });
  const paziente = `[SINTESI E DATI CLINICI ESTRATTI]:\n${c.sintesi}`;
  const wiki = buildWikiContextMessage(chosen);
  const senza = await ask(system, [paziente, c.domanda]);
  const con = await ask(system, [...(wiki ? [wiki] : []), paziente, c.domanda]);
  fs.writeFileSync(path.join(OUT, `${c.id}-senza-wiki.md`), senza.text);
  fs.writeFileSync(path.join(OUT, `${c.id}-con-wiki.md`), con.text);
  console.log(`   risposte salvate (senza: ${senza.text.length} caratteri, ${senza.tokens} token; con: ${con.text.length} caratteri, ${con.tokens} token)`);
}
if (genera) console.log(`\nLeggi i file in ${OUT}`);
