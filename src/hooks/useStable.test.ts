import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useState } from "react";
import { useStable } from "./useStable";
import { useUI } from "./useUI";

describe("useStable (T8.3)", () => {
  it("stessa identità finché nessun valore cambia; nuova identità (con valori aggiornati) appena ne cambia uno", () => {
    const { result, rerender } = renderHook(({ n }) => useStable({ n, f: () => 1 as number }), { initialProps: { n: 1 } });
    const first = result.current;
    rerender({ n: 1 });
    // `f` è una funzione nuova a ogni render: l'oggetto cambia (come prima di T8.3). Con valori tutti stabili resta identico:
    expect(result.current).not.toBe(first);
    const stable = () => 1;
    const h = renderHook(({ n }) => useStable({ n, stable }), { initialProps: { n: 1 } });
    const a = h.result.current;
    h.rerender({ n: 1 });
    expect(h.result.current).toBe(a);
    h.rerender({ n: 2 });
    expect(h.result.current).not.toBe(a);
    expect(h.result.current.n).toBe(2); // mai stantio
  });

  it("un hook reale (useUI): un render che non cambia nulla restituisce lo stesso oggetto", () => {
    const { result, rerender } = renderHook(() => useUI());
    const a = result.current;
    rerender();
    expect(result.current).toBe(a);
    act(() => result.current.addToast("ciao", "info"));
    expect(result.current).not.toBe(a);
    expect(result.current.toasts.map((t) => t.message)).toContain("ciao");
  });

  it("stato locale che cambia: l'oggetto riflette il valore corrente", () => {
    const { result } = renderHook(() => {
      const [v, setV] = useState(0);
      return useStable({ v, setV });
    });
    act(() => result.current.setV(5));
    expect(result.current.v).toBe(5);
  });
});
