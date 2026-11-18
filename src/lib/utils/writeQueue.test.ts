import { describe, it, expect, vi, afterEach } from "vitest";
import { createWriteQueue } from "./writeQueue";
import { deferred as sharedDeferred } from "@/test/scenarios";

afterEach(() => vi.useRealTimers());

const deferred = () => sharedDeferred<boolean>();

describe("createWriteQueue", () => {
  it("la stessa chiave si esegue una scrittura alla volta, nell'ordine di accodamento", async () => {
    const q = createWriteQueue();
    const log: string[] = [];
    const first = deferred();
    const a = q.enqueue("s", async () => (log.push("a:start"), await first.promise, log.push("a:end"), true));
    const b = q.enqueue("s", async () => (log.push("b"), true));
    await new Promise((r) => setTimeout(r, 0)); // lascia correre i microtask: a è partita, b no
    expect(log).toEqual(["a:start"]); // b attende la fine di a
    first.resolve(true);
    expect(await a).toBe(true);
    expect(await b).toBe(true);
    expect(log).toEqual(["a:start", "a:end", "b"]);
  });

  it("chiavi diverse non si bloccano a vicenda", async () => {
    const q = createWriteQueue();
    const slow = deferred();
    void q.enqueue("s1", () => slow.promise);
    const other = await q.enqueue("s2", async () => true);
    expect(other).toBe(true);
    slow.resolve(true);
  });

  it("una scrittura che fallisce (false o eccezione) non blocca le successive", async () => {
    const q = createWriteQueue();
    const a = q.enqueue("s", async () => false);
    const b = q.enqueue("s", async () => {
      throw new Error("rete");
    });
    const c = q.enqueue("s", async () => true);
    expect([await a, await b, await c]).toEqual([false, false, true]);
  });

  it("timeout: chi attende riceve false, ma la coda NON scavalca la scrittura ancora attiva (non può sovrascrivere la successiva)", async () => {
    vi.useFakeTimers();
    const q = createWriteQueue(30_000);
    const log: string[] = [];
    const gate = deferred();
    const slow = q.enqueue("s", async () => (log.push("a:start"), await gate.promise, log.push("a:end"), true));
    const next = q.enqueue("s", async () => (log.push("b"), true));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await slow).toBe(false); // l'attesa è scaduta...
    expect(log).toEqual(["a:start"]); // ...ma b non è partita: a sta ancora scrivendo
    gate.resolve(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual(["a:start", "a:end", "b"]); // a finisce DOPO il timeout e b parte solo dopo di lei
    expect(await next).toBe(false); // anche la sua attesa è scaduta (contata dall'accodamento), ma la scrittura è avvenuta in ordine
  });

  it("pending() scade dopo il timeout anche se la scrittura non finisce (la riapertura non resta bloccata)", async () => {
    vi.useFakeTimers();
    const q = createWriteQueue(30_000);
    void q.enqueue("s", () => new Promise<boolean>(() => {}));
    const waited = q.pending("s")!;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await waited).toBe(false);
  });

  it("pending() vale finché ci sono scritture in corso e poi sparisce; seq() conta quelle accodate", async () => {
    const q = createWriteQueue();
    expect(q.pending("s")).toBeUndefined();
    expect(q.seq("s")).toBe(0);
    const gate = deferred();
    const w = q.enqueue("s", () => gate.promise);
    expect(q.pending("s")).toBeDefined();
    expect(q.seq("s")).toBe(1);
    q.enqueue("s", async () => true);
    expect(q.seq("s")).toBe(2);
    gate.resolve(true);
    await w;
    await q.pending("s");
    await Promise.resolve();
    expect(q.pending("s")).toBeUndefined();
    expect(q.seq("s")).toBe(2); // il contatore non torna indietro
  });

  it("onIdle: chiamata quando la coda di una chiave si svuota davvero (non mentre ci sono altre scritture)", async () => {
    const idle: string[] = [];
    const q = createWriteQueue(30_000, (k) => idle.push(k));
    const a = q.enqueue("s", async () => true);
    const b = q.enqueue("s", async () => true);
    await a;
    await new Promise((r) => setTimeout(r, 0));
    await b;
    await new Promise((r) => setTimeout(r, 0));
    expect(idle).toEqual(["s"]); // una sola volta, a coda vuota
    expect(q.pending("s")).toBeUndefined();
  });
});
