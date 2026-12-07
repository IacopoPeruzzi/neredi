import { describe, it, expect, vi } from "vitest";
import { buildIndex, publishIndex, pruneOldVersions } from "./index-file";
import { chunkArticle } from "./chunk";

const arts = [
  { id: "wiki-a", title: "A", content: "# A\n\n## Uno\n\n" + "testo ".repeat(100) },
  { id: "wiki-b", title: "B", content: "# B\n\n## Due\n\n" + "altro ".repeat(100) },
];
const fakeEmbed = vi.fn(async (t: string[]) => t.map((_, i) => [i + 1, 0, 0]));

describe("buildIndex / publishIndex (Fase 6b)", () => {
  it("riusa gli embedding di una corsa precedente e calcola solo quelli mancanti", async () => {
    fakeEmbed.mockClear();
    const first = await buildIndex(arts, fakeEmbed);
    expect(first.chunks.length).toBeGreaterThanOrEqual(2);
    expect(fakeEmbed.mock.calls[0][0]).toHaveLength(first.chunks.length);

    fakeEmbed.mockClear();
    const second = await buildIndex(arts, fakeEmbed, first);
    expect(fakeEmbed).not.toHaveBeenCalled();
    expect(second.version).toBe(first.version); // stesso contenuto = stessa versione

    fakeEmbed.mockClear();
    const changed = await buildIndex([arts[0], { ...arts[1], content: arts[1].content + "\n\n## Tre\n\nnuovo" }], fakeEmbed, first);
    expect(fakeEmbed.mock.calls[0][0].length).toBeLessThan(changed.chunks.length);
    expect(changed.version).not.toBe(first.version);
  });

  it("embedding di un altro modello non si riusano (hash e versione cambiano); il modello è scritto nell'indice", async () => {
    const gemini = await buildIndex(arts, fakeEmbed, undefined, undefined, "gemini-embedding-001");
    fakeEmbed.mockClear();
    const local = await buildIndex(arts, fakeEmbed, gemini, undefined, "bge-m3");
    expect(fakeEmbed.mock.calls[0][0]).toHaveLength(local.chunks.length); // ricalcolati tutti
    expect(local.version).not.toBe(gemini.version);
    expect(local.model).toBe("bge-m3");
  });

  it("pubblica prima i chunk, poi sposta il puntatore, e NON cancella nulla da sola", async () => {
    const idx = await buildIndex(arts, fakeEmbed);
    const calls: string[] = [];
    const db = {
      from: (t: string) => ({
        select: () => ({ maybeSingle: async () => ({ data: { active_version: "vecchia" }, error: null }) }),
        upsert: async (rows: any[]) => { calls.push(`upsert ${t} ${rows.length}`); return { error: null }; },
        delete: () => ({ neq: async (c: string, v: string) => { calls.push(`delete ${t} ${c}<>${v}`); return { error: null }; } }),
      }),
    };
    await publishIndex(db, idx);
    expect(calls[0]).toMatch(/^upsert wiki_chunks/);
    expect(calls[calls.length - 1]).toBe("upsert wiki_index_state 1");
    expect(calls.some((c) => c.startsWith("delete"))).toBe(false);
  });

  it("se la scrittura dei chunk fallisce NON sposta il puntatore (la ricerca resta sul vecchio indice)", async () => {
    const idx = await buildIndex(arts, fakeEmbed);
    const calls: string[] = [];
    const db = {
      from: (t: string) => ({
        select: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        upsert: async () => { calls.push(`upsert ${t}`); return { error: t === "wiki_chunks" ? { message: "boom" } : null }; },
        delete: () => ({ neq: async () => { calls.push("delete"); return { error: null }; } }),
      }),
    };
    await expect(publishIndex(db, idx)).rejects.toThrow(/boom/);
    expect(calls).toEqual(["upsert wiki_chunks"]);
  });

  it("checkpoint: un'interruzione dopo il primo gruppo non butta il lavoro fatto; il rilancio calcola solo i chunk mancanti", async () => {
    const big = [{ id: "wiki-big", title: "BIG", content: "# BIG\n\n" + Array.from({ length: 120 }, (_, i) => `## S${i}\n\n${("riga " + i + " ").repeat(80)}`).join("\n\n") }];
    const total = big.flatMap(chunkArticle).length;
    expect(total).toBeGreaterThan(50);
    let saved: Array<{ hash: string; embedding: number[] }> = [];
    let calls = 0;
    const flaky = async (t: string[]) => { if (++calls === 2) throw new Error("rete caduta"); return t.map(() => [1, 0, 0]); };
    await expect(buildIndex(big, flaky, undefined, (d) => { saved = d; })).rejects.toThrow(/rete caduta/);
    expect(saved).toHaveLength(50); // il primo gruppo è salvato
    const resumed = vi.fn(async (t: string[]) => t.map(() => [1, 0, 0]));
    const idx = await buildIndex(big, resumed, { chunks: saved });
    expect(resumed.mock.calls.flatMap((c) => c[0])).toHaveLength(total - 50);
    expect(idx.chunks).toHaveLength(total);
  });

  it("scenario di Codex (X attiva, A pubblica Y, B ripubblica X, A riprende): nessuna pubblicazione cancella, l'attiva ha sempre i suoi chunk", async () => {
    const chunks = new Set<string>(["X"]); let active = "X";
    const db = {
      from: (t: string) => ({
        select: () => ({ maybeSingle: async () => ({ data: { active_version: active }, error: null }) }),
        upsert: async (rows: any[]) => { if (t === "wiki_chunks") chunks.add(rows[0].version); else active = rows[0].active_version; return { error: null }; },
        delete: () => ({ neq: async (_c: string, v: string) => { for (const c of [...chunks]) if (c !== v) chunks.delete(c); return { error: null }; } }),
      }),
    };
    const Y = await buildIndex(arts, fakeEmbed);
    const X = { ...Y, version: "X" };
    await Promise.all([publishIndex(db, Y), publishIndex(db, X)]);
    expect(chunks.has(active)).toBe(true);
  });

  it("pruneOldVersions: cancella le diverse dall'attiva; senza puntatore non cancella nulla", async () => {
    const calls: string[] = [];
    const mk = (data: any) => ({
      from: () => ({
        select: () => ({ maybeSingle: async () => ({ data, error: null }) }),
        upsert: async () => ({ error: null }),
        delete: () => ({ neq: async (_c: string, v: string) => { calls.push(`<>${v}`); return { error: null }; } }),
      }),
    });
    await pruneOldVersions(mk(null)); expect(calls).toEqual([]);
    await pruneOldVersions(mk({ active_version: "v7" })); expect(calls).toEqual(["<>v7"]);
  });
});
