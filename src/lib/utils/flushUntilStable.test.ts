import { describe, it, expect, vi } from "vitest";
import { flushUntilStable } from "./flushUntilStable";

const eq = (a: number, b: number) => a === b;

describe("flushUntilStable", () => {
  it("stato stabile → un solo salvataggio", async () => {
    const save = vi.fn(async () => true);
    expect(await flushUntilStable(() => 1, save, eq)).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("stato cambiato durante il salvataggio → si risalva con lo stato nuovo", async () => {
    let state = 1;
    const save = vi.fn(async (s: number) => {
      if (s === 1) state = 2; // arriva una modifica mentre si salva
      return true;
    });
    expect(await flushUntilStable(() => state, save, eq)).toBe(true);
    expect(save.mock.calls.map((c) => c[0])).toEqual([1, 2]);
  });

  it("scrittura fallita → false", async () => {
    expect(await flushUntilStable(() => 1, async () => false, eq)).toBe(false);
  });

  it("stato che cambia a ogni giro oltre il limite → false (non si dichiara salvato)", async () => {
    let state = 0;
    const save = vi.fn(async () => {
      state++;
      return true;
    });
    expect(await flushUntilStable(() => state, save, eq, 5)).toBe(false);
    expect(save).toHaveBeenCalledTimes(5);
  });
});
