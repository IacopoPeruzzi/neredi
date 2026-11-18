import { describe, it, expect } from "vitest";
import { chunkText, indexDocument, IndexError, MAX_CHUNKS, CONTEXT_BATCH, EMBED_BATCH, CONTEXT_BUDGET_MS, type IndexDeps, type ChunkRow } from "./core";

const USER = "u1";
const para = (n: number) => `Il paziente presenta un quadro clinico stabile, senza novità rilevanti nel decorso. `.repeat(n);
const longText = (chunks: number) => para(Math.ceil((chunks * 1050) / 80)); // ≈ `chunks` chunk da ~1200 caratteri con overlap

interface Calls {
  contextualize: number[]; // dimensione di ogni gruppo
  embed: number[];
  upserts: ChunkRow[][];
  tails: number[];
  order: string[];
}

function setup(over: Partial<IndexDeps> = {}, opts: { patientOwner?: string | null; previous?: number } = {}) {
  const calls: Calls = { contextualize: [], embed: [], upserts: [], tails: [], order: [] };
  let clock = 0;
  const deps: IndexDeps = {
    patientOwner: async () => (opts.patientOwner === undefined ? USER : opts.patientOwner),
    previousCount: async () => opts.previous ?? 0,
    contextualize: async (_n, _d, chunks) => {
      calls.contextualize.push(chunks.length);
      calls.order.push("ctx");
      return chunks.map((_, i) => `contesto ${i}`);
    },
    embed: async (inputs) => {
      calls.embed.push(inputs.length);
      calls.order.push("embed");
      return inputs.map(() => [0.1, 0.2]);
    },
    upsertChunks: async (rows) => {
      calls.upserts.push(rows);
      calls.order.push("upsert");
      return null;
    },
    deleteTail: async (_d, _u, from) => {
      calls.tails.push(from);
      calls.order.push("tail");
      return null;
    },
    now: () => clock,
    log: () => {},
    ...over,
  };
  return { deps, calls, advance: (ms: number) => (clock += ms) };
}
const params = (text: string) => ({ userId: USER, documentId: "doc-1", patientId: "p1", documentName: "Referto.pdf", documentType: "medico", text });

describe("indexDocument (T5.12)", () => {
  it("documento normale: contesti, embedding, UNA scrittura; risposta con la copertura", async () => {
    const { deps, calls } = setup();
    const text = "[Pagina 1]\n" + longText(3);
    const r = await indexDocument(deps, params(text));
    expect(r.chunks).toBeGreaterThanOrEqual(3);
    expect(calls.upserts).toHaveLength(1);
    expect(calls.upserts[0]).toHaveLength(r.chunks);
    expect(calls.order.at(-1)).toBe("upsert");
    expect(calls.tails).toEqual([]); // nessuna versione precedente: niente coda da togliere
    expect(r.indexedUntil).toBeGreaterThan(0);
    expect(r.totalChars).toBe(text.trim().length);
  });

  it("BUG corretto: 150 chunk → embed in due chiamate (100 + 50), mai più di 100 per volta", async () => {
    const { deps, calls } = setup();
    const r = await indexDocument(deps, params(longText(150)));
    expect(r.chunks).toBeGreaterThan(EMBED_BATCH);
    expect(Math.max(...calls.embed)).toBeLessThanOrEqual(EMBED_BATCH);
    expect(calls.embed.reduce((a, b) => a + b, 0)).toBe(r.chunks);
    expect(calls.upserts[0]).toHaveLength(r.chunks); // tutti i chunk, non solo i primi 100
  });

  it("contesti a gruppi da 20, in sequenza; ogni chunk ha il suo contesto prima del testo", async () => {
    const { deps, calls } = setup();
    const r = await indexDocument(deps, params(longText(45)));
    expect(calls.contextualize.every((n) => n <= CONTEXT_BATCH)).toBe(true);
    expect(calls.contextualize.reduce((a, b) => a + b, 0)).toBe(r.chunks);
    expect(calls.upserts[0][0].content_with_context.startsWith("contesto 0\n\n")).toBe(true);
    expect(calls.upserts[0][0].context_prefix).toBe("contesto 0");
  });

  it("un gruppo di contesti che fallisce non blocca l'indicizzazione: quei chunk restano senza prefisso", async () => {
    let n = 0;
    const { deps, calls } = setup({
      contextualize: async (_a, _b, chunks) => {
        if (++n === 1) throw new Error("gateway giù");
        return chunks.map(() => "ctx");
      },
    });
    const r = await indexDocument(deps, params(longText(45)));
    expect(r.chunks).toBeGreaterThan(CONTEXT_BATCH);
    const rows = calls.upserts[0];
    expect(rows[0].context_prefix).toBe(""); // primo gruppo fallito
    expect(rows[0].content_with_context).toBe(rows[0].content);
    expect(rows[CONTEXT_BATCH].context_prefix).toBe("ctx"); // il secondo è andato
  });

  it("tempo per i contesti esaurito: i chunk rimasti vanno senza prefisso, ma l'indice si scrive", async () => {
    const h = setup();
    let calls = 0;
    h.deps.contextualize = async (_a, _b, chunks) => {
      calls++;
      h.advance(CONTEXT_BUDGET_MS + 1); // la prima chiamata «consuma» tutto il budget
      return chunks.map(() => "ctx");
    };
    const r = await indexDocument(h.deps, params(longText(60)));
    expect(calls).toBe(1);
    const rows = h.calls.upserts[0];
    expect(rows).toHaveLength(r.chunks);
    expect(rows[0].context_prefix).toBe("ctx");
    expect(rows[CONTEXT_BATCH].context_prefix).toBe("");
  });

  it("SOSTITUZIONE SICURA: se l'embedding fallisce non si scrive né si cancella NULLA (l'indice vecchio resta)", async () => {
    const { deps, calls } = setup({ embed: async () => { throw new Error("quota"); } });
    await expect(indexDocument(deps, params(longText(5)))).rejects.toMatchObject({ code: "embed" });
    expect(calls.upserts).toHaveLength(0);
    expect(calls.tails).toHaveLength(0);
  });

  it("embedding con un numero di vettori sbagliato → errore, nessuna scrittura", async () => {
    const { deps, calls } = setup({ embed: async (inputs) => inputs.slice(1).map(() => [0]) });
    await expect(indexDocument(deps, params(longText(5)))).rejects.toMatchObject({ code: "embed" });
    expect(calls.upserts).toHaveLength(0);
  });

  it("scrittura fallita (anche per la RLS: riga di un altro utente) → errore e la coda NON viene toccata", async () => {
    const { deps, calls } = setup({ upsertChunks: async () => "new row violates row-level security policy" }, { previous: 50 });
    await expect(indexDocument(deps, params(longText(5)))).rejects.toMatchObject({ code: "write" });
    expect(calls.tails).toHaveLength(0);
  });

  it("coda non rimossa: l'indice nuovo è comunque completo, nessun errore", async () => {
    const { deps, calls } = setup({ deleteTail: async () => "rete" }, { previous: 50 });
    const r = await indexDocument(deps, params(longText(5)));
    expect(r.chunks).toBeGreaterThan(0);
    expect(calls.upserts).toHaveLength(1);
  });

  it("S4: paziente di un altro utente → rifiutato prima di qualsiasi lavoro", async () => {
    const { deps, calls } = setup({}, { patientOwner: "altro" });
    await expect(indexDocument(deps, params(longText(2)))).rejects.toMatchObject({ code: "forbidden" });
    expect(calls.contextualize).toHaveLength(0);
    expect(calls.upserts).toHaveLength(0);
  });

  it("S4: paziente inesistente → rifiutato", async () => {
    const { deps } = setup({}, { patientOwner: null });
    await expect(indexDocument(deps, params(longText(2)))).rejects.toBeInstanceOf(IndexError);
  });

  it("errore nel leggere il paziente (non «non trovato»): l'indicizzazione si ferma, nessuna scrittura", async () => {
    const { deps, calls } = setup({ patientOwner: async () => { throw new Error("rete"); } });
    await expect(indexDocument(deps, params(longText(2)))).rejects.toThrow("rete");
    expect(calls.upserts).toHaveLength(0);
  });

  it("errore nel leggere i chunk esistenti: si ferma prima di fare qualsiasi lavoro", async () => {
    const { deps, calls } = setup({ previousCount: async () => { throw new Error("lettura chunk"); } });
    await expect(indexDocument(deps, params(longText(2)))).rejects.toThrow("lettura chunk");
    expect(calls.contextualize).toHaveLength(0);
    expect(calls.upserts).toHaveLength(0);
  });

  it("la coda si toglie SOLO se il documento si è accorciato (prima 50 chunk, ora meno)", async () => {
    const { deps, calls } = setup({}, { previous: 50 });
    const r = await indexDocument(deps, params(longText(3)));
    expect(calls.tails).toEqual([r.chunks]);
    expect(calls.order.at(-2)).toBe("upsert");
  });

  it("stesso numero di chunk o più lungo: NESSUNA cancellazione (due indicizzazioni che si incrociano non si troncano a vicenda)", async () => {
    const same = setup({}, { previous: 1 });
    await indexDocument(same.deps, params(longText(3)));
    expect(same.calls.tails).toEqual([]);
    const longer = setup({}, { previous: 2 });
    await indexDocument(longer.deps, params(longText(10)));
    expect(longer.calls.tails).toEqual([]);
  });

  it("una chiamata di contesto che non risponde viene interrotta al tempo residuo: si passa agli embedding", async () => {
    const { deps, calls } = setup({
      contextBudgetMs: 30,
      now: () => Date.now(),
      contextualize: () => new Promise(() => {}), // non risponde mai
    });
    const r = await indexDocument(deps, params(longText(3)));
    expect(r.chunks).toBeGreaterThan(0);
    expect(calls.embed.length).toBeGreaterThan(0);
    expect(calls.upserts[0].every((row) => row.context_prefix === "")).toBe(true);
  });

  it("pagine: l'intestazione prima del primo marcatore non cita pagina; il testo sì (T5.10 resta valido)", async () => {
    const { deps, calls } = setup();
    await indexDocument(deps, params("[DATI VALIDATI]\n- Hb: 9\n\n[Pagina 1]\n" + longText(2)));
    const rows = calls.upserts[0];
    expect(rows[0].page_start).toBeNull();
    expect(rows.at(-1)!.page_start).toBe(1);
  });

  it("testo vuoto dopo la pulizia: nessun lavoro", async () => {
    const { deps, calls } = setup();
    expect(await indexDocument(deps, params("   \r\n  "))).toEqual({ chunks: 0 });
    expect(calls.upserts).toHaveLength(0);
  });

  it("tetto di chunk: oltre MAX_CHUNKS il testo in più non si indicizza e la risposta dice dove si ferma", async () => {
    const { deps } = setup();
    const text = longText(MAX_CHUNKS + 40);
    const r = await indexDocument(deps, params(text));
    expect(r.chunks).toBe(MAX_CHUNKS);
    expect(r.indexedUntil!).toBeLessThan(r.totalChars!);
  });
});

describe("chunkText", () => {
  it("testo vuoto → nessun chunk; testo breve → uno", () => {
    expect(chunkText("")).toEqual([]);
    expect(chunkText("breve")).toEqual([{ content: "breve", charStart: 0, charEnd: 5 }]);
  });
});
