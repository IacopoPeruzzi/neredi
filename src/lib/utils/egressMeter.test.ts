import { describe, it, expect, vi } from "vitest";
import { createEgressMeter, requestKey, wrapFetchWithMeter, installEgressMeterIfEnabled } from "./egressMeter";

const BASE = "https://x.supabase.co";
/** Il conteggio avviene in background: lascia correre i microtask. */
const flush = () => new Promise((r) => setTimeout(r, 0));
const respondWith = (text: string) => vi.fn(async () => new Response(text)) as unknown as typeof fetch;

describe("requestKey", () => {
  it("non registra espressioni JSON, alias o filtri: solo nomi di colonna semplici", () => {
    const key = requestKey("GET", `${BASE}/rest/v1/x?select=id,dati->>DIAGNOSI_SINTETICA,alias:colonna&nome=eq.MARIO`);
    expect(key).toBe("GET /rest/v1/x?select=id,…,…");
    expect(key).not.toMatch(/DIAGNOSI|MARIO/);
  });

  it("metodo + percorso, senza query ma con le colonne richieste (distingue liste leggere e pesanti)", () => {
    expect(requestKey("get", `${BASE}/rest/v1/sessions?select=id,patient_id&user_id=eq.1`)).toBe("GET /rest/v1/sessions?select=id,patient_id");
    expect(requestKey("POST", `${BASE}/functions/v1/drive-download?fileId=abc`)).toBe("POST /functions/v1/drive-download");
  });
});

describe("wrapFetchWithMeter — robustezza", () => {
  it("restituisce la risposta SUBITO, anche se il corpo è uno stream non ancora chiuso", async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start: (c) => (controller = c) });
    const inner = vi.fn(async () => new Response(stream)) as unknown as typeof fetch;
    const res = await wrapFetchWithMeter(inner, createEgressMeter(), BASE)(`${BASE}/a`); // non si blocca in attesa di EOF
    expect(res.status).toBe(200);
    controller.close();
  });

  it("conserva status, header e corpo; accetta Request e URL come input", async () => {
    const meter = createEgressMeter();
    const inner = vi.fn(async () => new Response("xy", { status: 201, headers: { "x-test": "1" } })) as unknown as typeof fetch;
    const f = wrapFetchWithMeter(inner, meter, BASE);
    const res = await f(new Request(`${BASE}/a`, { method: "POST" }));
    await f(new URL(`${BASE}/b`));
    expect([res.status, res.headers.get("x-test"), await res.text()]).toEqual([201, "1", "xy"]);
    await flush();
    expect([...meter.byRequest.keys()].sort()).toEqual(["GET /b", "POST /a"]);
  });

  it("un errore del fetch interno si propaga (nessun inghiottimento)", async () => {
    const inner = vi.fn(async () => { throw new Error("rete"); }) as unknown as typeof fetch;
    await expect(wrapFetchWithMeter(inner, createEgressMeter(), BASE)(`${BASE}/a`)).rejects.toThrow("rete");
  });
});

describe("wrapFetchWithMeter", () => {
  it("somma chiamate e byte per richiesta e restituisce la risposta intatta", async () => {
    const meter = createEgressMeter();
    const f = wrapFetchWithMeter(respondWith("12345"), meter, BASE);
    const res = await f(`${BASE}/rest/v1/patients?select=id`);
    await f(`${BASE}/rest/v1/patients?select=id`);
    await flush();
    expect(await res.text()).toBe("12345"); // il corpo originale resta leggibile
    expect(meter.byRequest.get("GET /rest/v1/patients?select=id")).toEqual({ count: 2, bytes: 10 });
    expect(meter.total()).toEqual({ count: 2, bytes: 10 });
    expect(meter.report()[0]).toEqual({ richiesta: "GET /rest/v1/patients?select=id", chiamate: 2, byte: 10 });
  });

  it("le richieste verso altri host non vengono contate", async () => {
    const meter = createEgressMeter();
    await wrapFetchWithMeter(respondWith("abc"), meter, BASE)("https://altro.example/api");
    await wrapFetchWithMeter(respondWith("abc"), meter, BASE)("https://x.supabase.co.altro.invalid/a"); // prefisso uguale, host diverso
    await flush();
    expect(meter.total()).toEqual({ count: 0, bytes: 0 });
  });

  it("un errore di lettura del corpo non rompe la richiesta", async () => {
    const meter = createEgressMeter();
    const broken = vi.fn(async () => ({ clone: () => ({ arrayBuffer: async () => { throw new Error("x"); } }) }) as unknown as Response) as unknown as typeof fetch;
    await expect(wrapFetchWithMeter(broken, meter, BASE)(`${BASE}/a`)).resolves.toBeDefined();
  });

  it("reset azzera", async () => {
    const meter = createEgressMeter();
    await wrapFetchWithMeter(respondWith("ab"), meter, BASE)(`${BASE}/a`);
    await flush();
    meter.reset();
    expect(meter.total().count).toBe(0);
  });
});

describe("installEgressMeterIfEnabled", () => {
  it("senza flag non tocca il fetch globale né espone nulla", () => {
    const target = { fetch: vi.fn() } as unknown as typeof globalThis;
    const before = target.fetch;
    expect(installEgressMeterIfEnabled(BASE, false, target)).toBeNull();
    expect(target.fetch).toBe(before);
    expect((target as unknown as { __egress?: unknown }).__egress).toBeUndefined();
  });

  it("con il flag sostituisce il fetch ed espone window.__egress", async () => {
    const target = { fetch: respondWith("abcd") } as unknown as typeof globalThis;
    const meter = installEgressMeterIfEnabled(BASE, true, target)!;
    await target.fetch(`${BASE}/rest/v1/wiki_articles?select=id`);
    await flush();
    expect(meter.total().bytes).toBe(4);
    expect((target as unknown as { __egress: unknown }).__egress).toBe(meter);
  });
});
