#!/usr/bin/env tsx
// Fase 6b — PROVA DI COMPATIBILITÀ (la lanci TU). Tre testi (una domanda in italiano, una frase, un chunk vero della wiki) passano:
//   · dal percorso NATIVO con la tua chiave Gemini (come si indicizzerà la wiki): 1 chiamata, gratuita con la chiave gratuita;
//   · dalla funzione `embed` di DiDi, cioè dal gateway Lovable (come si incorporano le domande in chat): UNA SOLA richiesta con i 3 testi
//     insieme, nessun tentativo ripetuto. Consuma una frazione trascurabile di crediti Lovable.
// Poi confronta: lo stesso testo deve dare vettori con coseno ≈ 1. Se sì, si può indicizzare tutta la wiki; se no, NON si indicizza.
// Una seconda chiamata a Lovable è bloccata (segno in didi-lovable-1-external-material/didi-wiki-index/compat-done.json) finché non aggiungi --again.
//
//   export GEMINI_API_KEY="..."            (chiave Gemini, solo in questo terminale)
//   export DIDI_ACCESS_TOKEN="..."         (il tuo access_token di DiDi: vedi sotto; solo in questo terminale, non viene mai stampato)
//   npx tsx scripts/wiki-index/compat.ts --dry     # mostra i 3 testi e cosa farebbe, senza rete né chiavi
//   npx tsx scripts/wiki-index/compat.ts
//
// Come ottenere DIDI_ACCESS_TOKEN: apri DiDi nel browser (già loggata) → F12 → Application → Local Storage → chiave
// `sb-iydnkedpgsmsjlylvgjv-auth-token` → copia il valore del campo "access_token" (dura circa un'ora). Non incollarlo in chat né in file.
import fs from "node:fs";
import path from "node:path";
import { embedTexts, DIM, type FetchLike } from "./embed";
import { chunkArticle } from "./chunk";
import { compareEmbeddings, claimOnce, readEmbeddings } from "./compat-lib";
import { WIKI_INDEX_DIR } from "./paths";

// URL pubblico del Supabase di DiDi (lo stesso hardcoded in src/integrations/supabase/external.ts) e chiave publishable (pubblica).
const SUPABASE_URL = "https://iydnkedpgsmsjlylvgjv.supabase.co";
const PUBLISHABLE_KEY = "sb_publishable_H3Iqo3Nl-KLI0EeTTCjwGw_ShpO3IUr";
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const DONE = path.join(WIKI_INDEX_DIR, "compat-done.json");

const wikiChunk = chunkArticle({ id: "wiki-migraine", title: "MIGRAINE", content: fs.readFileSync(path.join(ROOT, "wiki", "migraine.md"), "utf-8") })
  .sort((x, y) => y.embedText.length - x.embedText.length)[0].embedText;
const texts = [
  "Quali sono i criteri per la profilassi dell'emicrania con aura in una donna giovane?",
  "Atrial fibrillation increases the risk of embolic stroke; anticoagulation is guided by the CHA2DS2-VASc score.",
  wikiChunk,
];

if (process.argv.includes("--dry")) {
  console.log("Prova a secco: nessuna rete, nessuna chiave.");
  texts.forEach((t, i) => console.log(`  testo ${i + 1}: ${t.length} caratteri — ${t.replace(/\s+/g, " ").slice(0, 70)}…`));
  console.log(`Farebbe: 1 chiamata nativa a Gemini (3 testi) + 1 richiesta a ${SUPABASE_URL}/functions/v1/embed (3 testi). Nessun dato di pazienti.`);
  process.exit(0);
}

const geminiKey = process.env.GEMINI_API_KEY ?? "";
const token = process.env.DIDI_ACCESS_TOKEN ?? "";
if (!geminiKey || !token) { console.error("Mancano GEMINI_API_KEY e/o DIDI_ACCESS_TOKEN (export nel terminale; leggi le istruzioni in testa al file)."); process.exit(1); }
if (fs.existsSync(DONE) && !process.argv.includes("--again")) {
  console.error(`Hai già fatto la chiamata a Lovable (${DONE}). Per rifarla (costa altri crediti) aggiungi --again.`);
  process.exit(1);
}
const AGAIN = process.argv.includes("--again");

const fetchImpl: FetchLike = (url, init) => fetch(url, init) as any;
console.log("1/2 percorso nativo (Gemini, tua chiave)…");
let native: number[][];
try {
  native = await embedTexts(texts, { apiKey: geminiKey, fetchImpl });
} catch (e) {
  // Niente corpo della risposta remota nei messaggi: solo lo stato. Lovable non è stato ancora chiamato.
  console.error(`La chiamata a Gemini è fallita (${/\b(\d{3})\b/.exec((e as Error).message)?.[1] ?? "errore di rete"}). Lovable NON è stato chiamato.`);
  process.exit(1);
}

// Il segno si crea PRIMA di chiamare Lovable, in modo esclusivo e atomico (flag "wx"): due esecuzioni insieme o una connessione caduta
// dopo l'invio non possono produrre una seconda richiesta. Se non riesco a crearlo, non chiamo.
if (!claimOnce(DONE, AGAIN)) {
  console.error(`Non posso creare ${DONE} (esiste già o cartella non scrivibile): per sicurezza non chiamo Lovable.`);
  process.exit(1);
}
console.log("2/2 funzione embed di DiDi (gateway Lovable): UNA richiesta…");
let res: Response;
try {
  res = await fetch(`${SUPABASE_URL}/functions/v1/embed`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}` },
    body: JSON.stringify({ inputs: texts }),
  });
} catch {
  console.error("La richiesta a Lovable non ha avuto risposta (rete). Potrebbe essere stata comunque addebitata: non riprovo da solo (--again per rifarla).");
  process.exit(1);
}
if (!res.ok) {
  // Solo lo stato: il corpo della risposta non si stampa.
  console.error(`embed ha risposto ${res.status}.`);
  console.error(res.status === 401 ? "Token scaduto o errato: ricopialo dal browser e rilancia con --again." : "Non riprovo da solo.");
  process.exit(1);
}
let lovable: number[][];
try {
  lovable = await readEmbeddings(res);
} catch (e) {
  console.error(`${(e as Error).message}. La richiesta a Lovable è già stata fatta: non riprovo da solo.`);
  process.exit(1);
}

let r: ReturnType<typeof compareEmbeddings>;
try {
  r = compareEmbeddings(lovable, native, 0.995, DIM);
} catch (e) {
  console.error(`${(e as Error).message}. NON compatibili o risposta anomala: non indicizzare la wiki.`);
  process.exit(1);
}
console.log("\nRisultato");
r.diagonal.forEach((d, i) => console.log(`  testo ${i + 1}: coseno Lovable↔nativo = ${d.toFixed(5)}   (norma Lovable ${r.normLovable[i].toFixed(3)}, nativo ${r.normNative[i].toFixed(3)})`));
console.log(`  coppia SBAGLIATA più vicina: ${r.worstOffDiagonal.toFixed(5)}`);
console.log(`\n${r.pass ? "✔" : "✘"} ${r.reason}`);
process.exit(r.pass ? 0 : 1);
