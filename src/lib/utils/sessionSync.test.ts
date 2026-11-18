import { describe, it, expect, vi } from "vitest";
import { createSessionSync } from "./sessionSync";

const setup = () => {
  const write = vi.fn(async (_sid: string, _payload: Record<string, unknown>) => true);
  return { write, sync: createSessionSync(write) };
};
const A = [{ a: 1 }];
const B = [{ b: 2 }];
const F: unknown[] = [];

describe("createSessionSync", () => {
  it("scrive solo le colonne cambiate rispetto all'ultima scrittura riuscita", async () => {
    const { write, sync } = setup();
    await sync.request("s", { messages: A, documents_data: B, files: F })();
    expect(write).toHaveBeenLastCalledWith("s", { messages: A, documents_data: B, files: F });
    const A2 = [...A, { a: 3 }];
    await sync.request("s", { messages: A2, documents_data: B, files: F })();
    expect(write).toHaveBeenLastCalledWith("s", { messages: A2 }); // documenti e file: stessi riferimenti → non riscritti
  });

  it("stesso stato → nessuna scrittura (e l'esito è true)", async () => {
    const { write, sync } = setup();
    await sync.request("s", { messages: A })();
    write.mockClear();
    expect(await sync.request("s", { messages: A })()).toBe(true);
    expect(write).not.toHaveBeenCalled();
  });

  it("il seed (contenuto letto dal database) non va riscritto, una modifica sì", async () => {
    const { write, sync } = setup();
    sync.seed("s", { messages: A, documents_data: B, files: F });
    expect(await sync.request("s", { messages: A, documents_data: B })()).toBe(true);
    expect(write).not.toHaveBeenCalled();
    const A2 = [...A, { a: 3 }];
    await sync.request("s", { messages: A2 })();
    expect(write).toHaveBeenCalledWith("s", { messages: A2 });
  });

  it("richieste accodate si fondono: la prima scrive lo stato più recente, le altre non trovano nulla", async () => {
    const { write, sync } = setup();
    const A2 = [...A, { a: 3 }];
    const r1 = sync.request("s", { messages: A });
    const r2 = sync.request("s", { messages: A2 });
    await r1();
    await r2();
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith("s", { messages: A2 });
  });

  it("una scrittura fallita non segna la colonna come salvata: il tentativo successivo la riprova", async () => {
    const { write, sync } = setup();
    write.mockResolvedValueOnce(false);
    expect(await sync.request("s", { messages: A })()).toBe(false);
    expect(await sync.request("s", { messages: A })()).toBe(true);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("le chiavi non tracciate (feedback) si scrivono sempre; sessioni diverse sono indipendenti", async () => {
    const { write, sync } = setup();
    await sync.request("s1", { messages: A })();
    await sync.request("s1", { feedback: { rating: "positive" } })();
    expect(write).toHaveBeenLastCalledWith("s1", { feedback: { rating: "positive" } });
    await sync.request("s2", { messages: A })();
    expect(write).toHaveBeenLastCalledWith("s2", { messages: A });
  });

  it("seedEmpty: una sessione appena creata con colonne vuote non scrive nulla; con contenuto scrive solo ciò che c'è", async () => {
    const { write, sync } = setup();
    sync.seedEmpty("n");
    expect(await sync.request("n", { messages: [], documents_data: [], files: [] })()).toBe(true);
    expect(write).not.toHaveBeenCalled();
    await sync.request("n", { messages: A, documents_data: [], files: [] })();
    expect(write).toHaveBeenCalledWith("n", { messages: A });
  });

  it("release: dopo il rilascio lo stato non è più trattenuto (una nuova richiesta riscrive tutto)", async () => {
    const { write, sync } = setup();
    await sync.request("s", { messages: A })();
    sync.release("s");
    write.mockClear();
    await sync.request("s", { messages: A })();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("un aggiornamento non tracciato (feedback) fallito viene ritentato con la richiesta successiva, anche senza colonne sporche", async () => {
    const { write, sync } = setup();
    await sync.request("s", { messages: A })();
    write.mockResolvedValueOnce(false);
    expect(await sync.request("s", { feedback: { rating: "positive" } })()).toBe(false);
    write.mockClear();
    expect(await sync.request("s", { messages: A })()).toBe(true); // nessuna colonna sporca, ma il feedback va riprovato
    expect(write).toHaveBeenCalledWith("s", { feedback: { rating: "positive" } });
    write.mockClear();
    await sync.request("s", { messages: A })();
    expect(write).not.toHaveBeenCalled(); // riuscito: non si riscrive più
  });
});
