import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { compareEmbeddings, claimOnce, readEmbeddings } from "./compat-lib";

const a = [1, 0, 0, 0], b = [0, 1, 0, 0], c = [0, 0, 1, 0];

describe("compareEmbeddings (Fase 6b)", () => {
  it("stessa direzione ma norma diversa (come il gateway, norma ≈ 0,6) = compatibili", () => {
    const r = compareEmbeddings([a, b, c].map((v) => v.map((x) => x * 0.6)), [a, b, c]);
    expect(r.pass).toBe(true);
    expect(r.diagonal.every((d) => d > 0.999)).toBe(true);
    expect(r.normLovable[0]).toBeCloseTo(0.6);
    expect(r.normNative[0]).toBeCloseTo(1);
  });
  it("spazi diversi (vettori scambiati) = NON compatibili", () => {
    const r = compareEmbeddings([b, c, a], [a, b, c]);
    expect(r.pass).toBe(false);
    expect(r.reason).toMatch(/NON compatibili/);
  });
  it("coseno alto ma coppie sbagliate altrettanto vicine = ambigue", () => {
    const r = compareEmbeddings([a, a, a], [a, a, a]);
    expect(r.pass).toBe(false);
    expect(r.reason).toMatch(/ambigue/);
  });
  it("meno di 2 testi o lunghezze diverse: errore", () => {
    expect(() => compareEmbeddings([a], [a])).toThrow();
    expect(() => compareEmbeddings([a, b], [a])).toThrow();
  });

  it("claimOnce: la prima volta sì, la seconda no (anche se la richiesta fosse fallita), --again la rinnova", () => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "compat-")), "sotto", "done.json");
    expect(claimOnce(f)).toBe(true);
    expect(claimOnce(f)).toBe(false);
    expect(claimOnce(f, true)).toBe(true);
    expect(claimOnce(f)).toBe(false);
  });
  it("claimOnce: due tentativi insieme → uno solo passa; cartella non scrivibile → false", async () => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "compat-")), "done.json");
    const r = await Promise.all([Promise.resolve().then(() => claimOnce(f)), Promise.resolve().then(() => claimOnce(f))]);
    expect(r.filter(Boolean)).toHaveLength(1);
    expect(claimOnce(path.join(f, "sotto-un-file", "done.json"))).toBe(false); // «cartella» che in realtà è un file: ENOTDIR, nel dubbio non si chiama
  });

  it("readEmbeddings: risposta valida ok; JSON rotto o forma inattesa → messaggio fisso, senza estratti del corpo", async () => {
    await expect(readEmbeddings({ json: async () => ({ embeddings: [[1, 2], [3, 4]] }) })).resolves.toEqual([[1, 2], [3, 4]]);
    const broken = { json: async () => { throw new SyntaxError('Unexpected token \'S\', "SYNTHETIC_TOKEN" is not valid JSON'); } };
    const err = (await readEmbeddings(broken).catch((e) => e)) as Error;
    expect(err.message).toMatch(/non è JSON/);
    expect(err.message).not.toContain("SYNTHETIC_TOKEN");
    for (const bad of [{}, { embeddings: [] }, { embeddings: ["x"] }, { embeddings: [[1, "a"]] }, null]) {
      const e2 = (await readEmbeddings({ json: async () => bad }).catch((e) => e)) as Error;
      expect(e2.message).toMatch(/forma inattesa/);
    }
  });

  it("dimensioni diverse fra Lovable e nativo (o diverse da quella attesa) → errore, mai «compatibili»", () => {
    const short = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const long = short.map((v) => [...v, 100]);
    expect(() => compareEmbeddings(short, long)).toThrow(/dimensione diversa/);
    expect(() => compareEmbeddings(short, short, 0.995, 1024)).toThrow(/diversa da 1024/);
    expect(compareEmbeddings(short, short, 0.995, 3).pass).toBe(true);
  });
});
