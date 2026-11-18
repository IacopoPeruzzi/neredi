import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { usePatientRecord } from "./usePatientRecord";
import { fake } from "../test/fakeSupabase";

beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => vi.useRealTimers());

const writes = () => fake.queries.filter((q) => q.op === "update");

describe("usePatientRecord", () => {
  it("legge SOLO id e clinical_record del paziente aperto (mai nell'elenco); cartella vuota se la colonna è nulla", async () => {
    fake.respond = () => ({ data: { id: "p1", clinical_record: null } });
    const { result } = renderHook(() => usePatientRecord("u1", "p1"));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    const q = fake.queries.find((x) => x.op === "select")!;
    expect(q.table).toBe("patients");
    expect(q.columns).toBe("id, clinical_record");
    expect(q.filters).toContainEqual(["eq", "id", "p1"]);
    expect(q.filters).toContainEqual(["eq", "user_id", "u1"]);
    expect(result.current.record).toEqual({ version: 1, fields: {}, tables: {} });
  });

  it("senza paziente non legge nulla", () => {
    const { result } = renderHook(() => usePatientRecord("u1", null));
    expect(fake.queries).toHaveLength(0);
    expect(result.current.status).toBe("idle");
    expect(result.current.loaded).toBe(false);
  });

  it("salva da sola dopo una pausa; raggruppa più modifiche in una scrittura", async () => {
    fake.respond = (c) => (c.op === "select" ? { data: { id: "p1", clinical_record: { fields: { anagrafica: { occupazione: "idraulico" } } } } } : {});
    const { result } = renderHook(() => usePatientRecord("u1", "p1"));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.record.fields.anagrafica.occupazione).toBe("idraulico");

    vi.useFakeTimers();
    act(() => { result.current.setField("anamnesiRecente", "intensita", "7"); });
    act(() => { result.current.setField("anamnesiRecente", "intensita", "8"); });
    act(() => { result.current.addRow("movimentiAttivi"); });
    act(() => { result.current.updateRow("movimentiAttivi", 0, "movimento", "abduzione"); });
    expect(writes()).toHaveLength(0);
    expect(result.current.status).toBe("saving");
    await act(async () => { await vi.advanceTimersByTimeAsync(1300); });
    expect(writes()).toHaveLength(1);
    expect(writes()[0].payload).toMatchObject({
      clinical_record: { fields: { anagrafica: { occupazione: "idraulico" }, anamnesiRecente: { intensita: "8" } }, tables: { movimentiAttivi: [{ movimento: "abduzione" }] } },
    });
    expect(writes()[0].filters).toContainEqual(["eq", "user_id", "u1"]);
    expect(result.current.status).toBe("saved");
  });

  it("errore di scrittura: stato «error», nessun crash; lettura fallita (colonna assente): «error» e cartella vuota", async () => {
    fake.respond = () => ({ error: { message: "column does not exist" } });
    const { result } = renderHook(() => usePatientRecord("u1", "p1"));
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.loaded).toBe(false);
    expect(result.current.record).toEqual({ version: 1, fields: {}, tables: {} });
  });

  it("cambiando paziente salva subito le modifiche in sospeso del precedente e poi carica il nuovo", async () => {
    fake.respond = (c) => (c.op === "select" ? { data: { id: "x", clinical_record: null } } : {});
    const { result, rerender } = renderHook(({ id }) => usePatientRecord("u1", id), { initialProps: { id: "p1" } });
    await waitFor(() => expect(result.current.loaded).toBe(true));
    act(() => { result.current.setField("anagrafica", "occupazione", "idraulico"); });
    rerender({ id: "p2" });
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].filters).toContainEqual(["eq", "id", "p1"]);
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.record.fields).toEqual({});
  });
});
