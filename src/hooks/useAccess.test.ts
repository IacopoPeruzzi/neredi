import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useAccess, FOCUS_RECHECK_MIN_MS } from "./useAccess";
import { fake, type QueryCall } from "../test/fakeSupabase";

const statusReads = () => fake.queries.filter((q) => q.table === "rpc:access_status");
const legacyReads = () => fake.queries.filter((q) => q.table === "access_requests");
const accessReads = statusReads;
type R = { data?: unknown; error?: { message: string; code?: string } };
const answer = (rpc: R, legacy: R = {}) => {
  fake.respond = (c: QueryCall) => (c.table === "rpc:access_status" ? rpc : c.table === "access_requests" ? legacy : undefined);
};
const becomeVisible = () => document.dispatchEvent(new Event("visibilitychange"));
const OK = { approved: true, rejected: false };
const WAIT = { approved: false, rejected: false };

describe("useAccess", () => {
  it("una sola chiamata a access_status() senza argomenti (nessuna lettura diretta della propria riga)", async () => {
    answer({ data: OK });
    const { result } = renderHook(() => useAccess("user-1"));
    await waitFor(() => expect(result.current.status).toBe("approved"));
    expect(statusReads()).toHaveLength(1);
    expect(statusReads()[0]).toMatchObject({ op: "rpc", payload: undefined });
    expect(legacyReads()).toHaveLength(0);
  });

  it.each([
    ["approvato", { data: OK }, "approved"],
    ["accesso APERTO: l'utente in attesa risulta approvato dal server", { data: { approved: true, rejected: false } }, "approved"],
    ["in attesa", { data: WAIT }, "pending"],
    ["rifiutato", { data: { approved: false, rejected: true } }, "rejected"],
    ["rifiutato anche se il server dicesse approvato (incoerente): resta rifiutato", { data: { approved: true, rejected: true } }, "rejected"],
    ["errore del server", { error: { message: "rete", code: "500" } }, "error"],
    ["risposta vuota", { data: null }, "error"],
    ["risposta non oggetto", { data: "si" }, "error"],
    ["approved non booleano", { data: { approved: "true", rejected: false } }, "error"],
    ["campo mancante", { data: {} }, "error"],
    ["manca rejected (approved vero)", { data: { approved: true } }, "error"],
    ["manca approved", { data: { rejected: false } }, "error"],
    ["rejected non booleano (stringa)", { data: { approved: true, rejected: "true" } }, "error"],
    ["rejected nullo", { data: { approved: true, rejected: null } }, "error"],
    ["rejected numero", { data: { approved: true, rejected: 0 } }, "error"],
    ["array", { data: [{ approved: true, rejected: false }] }, "error"],
  ] as const)("chiuso per default: %s → %s", async (_n, rpc, expected) => {
    answer(rpc as R);
    const { result } = renderHook(() => useAccess("user-1"));
    await waitFor(() => expect(result.current.status).toBe(expected));
    expect(legacyReads()).toHaveLength(0); // un errore qualunque NON ripiega sulla lettura diretta
  });

  describe("ripiego se la funzione non esiste (migrazione T7.12 non ancora applicata)", () => {
    const MISSING = { message: "Could not find the function public.access_status without parameters in the schema cache", code: "PGRST202" };
    it.each([
      ["riga approvata", { data: { approved: true, rejected_at: null } }, "approved"],
      ["riga in attesa", { data: { approved: false, rejected_at: null } }, "pending"],
      ["riga rifiutata", { data: { approved: false, rejected_at: "2026-10-01T00:00:00Z" } }, "rejected"],
      ["nessuna riga", { data: null }, "pending"],
      ["errore di lettura", { error: { message: "rete" } }, "error"],
    ] as const)("PGRST202 → vecchia lettura: %s → %s", async (_n, legacy, expected) => {
      answer({ error: MISSING }, legacy as R);
      const { result } = renderHook(() => useAccess("user-1"));
      await waitFor(() => expect(result.current.status).toBe(expected));
      expect(legacyReads()).toHaveLength(1);
      expect(legacyReads()[0]).toMatchObject({ op: "select", columns: "approved,rejected_at", single: true });
      expect(legacyReads()[0].filters).toContainEqual(["eq", "user_id", "user-1"]);
    });
    it("anche il codice Postgres 42883 (funzione non definita) ripiega", async () => {
      answer({ error: { message: "function does not exist", code: "42883" } }, { data: { approved: true, rejected_at: null } });
      const { result } = renderHook(() => useAccess("user-1"));
      await waitFor(() => expect(result.current.status).toBe("approved"));
    });
  });

  it("un'eccezione di rete non apre l'app", async () => {
    fake.respond = () => {
      throw new Error("boom");
    };
    const { result } = renderHook(() => useAccess("user-1"));
    await waitFor(() => expect(result.current.status).toBe("error"));
  });

  it("il pulsante ricontrolla e l'approvazione sblocca; da approvato non si ricontrolla più", async () => {
    answer({ data: WAIT });
    const { result } = renderHook(() => useAccess("user-1"));
    await waitFor(() => expect(result.current.status).toBe("pending"));
    answer({ data: OK }); // l'admin ha approvato oppure ha acceso l'accesso aperto
    await act(() => result.current.recheck());
    expect(result.current.status).toBe("approved");
    const n = accessReads().length;
    act(() => becomeVisible());
    expect(accessReads()).toHaveLength(n);
  });

  describe("ricontrollo quando la scheda torna visibile", () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
    afterEach(() => vi.useRealTimers());

    it("non prima dell'intervallo minimo, poi sì; nessun polling", async () => {
      answer({ data: WAIT });
      const { result } = renderHook(() => useAccess("user-1"));
      await waitFor(() => expect(result.current.status).toBe("pending"));
      expect(accessReads()).toHaveLength(1);
      act(() => becomeVisible());
      expect(accessReads()).toHaveLength(1);
      vi.setSystemTime(Date.now() + FOCUS_RECHECK_MIN_MS + 1);
      act(() => becomeVisible());
      await waitFor(() => expect(accessReads()).toHaveLength(2));
    });
  });

  it("due ricontrolli ravvicinati non sovrappongono richieste", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    fake.respond = (c: QueryCall) => (c.table === "rpc:access_status" ? gate.then(() => ({ data: WAIT })) : undefined);
    const { result } = renderHook(() => useAccess("user-1"));
    await act(async () => {
      void result.current.recheck();
      void result.current.recheck();
    });
    release();
    await waitFor(() => expect(result.current.status).toBe("pending"));
    expect(accessReads()).toHaveLength(1);
  });
});
