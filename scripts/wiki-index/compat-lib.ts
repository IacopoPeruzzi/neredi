import fs from "node:fs";
import path from "node:path";
// Prova di compatibilità degli embedding (Fase 6b): stessi testi dal percorso Lovable (funzione `embed`, usata per le domande in chat) e dal
// percorso nativo con la chiave della responsabile (usato per indicizzare la wiki). Logica pura, provata in compat-lib.test.ts.
import { cosine } from "./embed";

export interface CompatReport {
  diagonal: number[];
  worstOffDiagonal: number;
  normLovable: number[];
  normNative: number[];
  pass: boolean;
  reason: string;
}

const norm = (v: number[]) => Math.sqrt(v.reduce((s, x) => s + x * x, 0));

/** `lovable[i]` e `native[i]` sono lo STESSO testo. Compatibili se ogni coppia ha coseno ≈ 1 e ogni coppia giusta batte tutte quelle sbagliate. */
export function compareEmbeddings(lovable: number[][], native: number[][], minCosine = 0.995, dim?: number): CompatReport {
  if (lovable.length !== native.length || lovable.length < 2) throw new Error("servono almeno 2 testi e lo stesso numero di vettori");
  // Dimensioni diverse (o diverse da quella attesa) non si confrontano: `cosine` scorre solo la lunghezza del primo vettore e ignorerebbe la coda.
  const wrong = [...lovable, ...native].some((v) => v.length !== (dim ?? lovable[0].length));
  if (wrong) throw new Error(`vettori di dimensione diversa${dim ? ` da ${dim}` : " fra loro"}: non confrontabili`);
  const diagonal = lovable.map((l, i) => cosine(l, native[i]));
  let worst = -1;
  lovable.forEach((l, i) => native.forEach((n, j) => { if (i !== j) worst = Math.max(worst, cosine(l, n)); }));
  const minDiag = Math.min(...diagonal);
  const pass = minDiag >= minCosine && minDiag > worst;
  const reason = pass
    ? "compatibili: stessi testi → vettori nello stesso spazio"
    : minDiag < minCosine
      ? `NON compatibili: il coseno più basso fra lo stesso testo è ${minDiag.toFixed(4)} (atteso ≥ ${minCosine})`
      : "ambigue: le coppie giuste non battono quelle sbagliate";
  return { diagonal, worstOffDiagonal: worst, normLovable: lovable.map(norm), normNative: native.map(norm), pass, reason };
}

/**
 * Segno «una sola richiesta a Lovable»: creazione esclusiva e atomica (flag "wx"). true = puoi chiamare; false = già fatta, o non riesco a
 * scrivere il segno (nel dubbio NON si chiama). Con `again` il vecchio segno si sostituisce.
 */
export function claimOnce(file: string, again = false): boolean {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (again) fs.rmSync(file, { force: true });
    fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString() }), { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}

/** Legge `embeddings` dalla risposta di `embed`. Qualunque anomalia (JSON non valido, forma inattesa) → messaggio FISSO: mai un estratto del corpo. */
export async function readEmbeddings(res: { json(): Promise<any> }): Promise<number[][]> {
  let data: any;
  try {
    data = await res.json();
  } catch {
    throw new Error("risposta di embed non valida (non è JSON)");
  }
  const e = data?.embeddings;
  if (!Array.isArray(e) || !e.length || !e.every((v: unknown) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "number"))) {
    throw new Error("risposta di embed non valida (forma inattesa)");
  }
  return e;
}
