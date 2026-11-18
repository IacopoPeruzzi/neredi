import { describe, it, expect } from "vitest";
import { createByteCache } from "./byteCache";

describe("createByteCache", () => {
  it("restituisce ciò che ha memorizzato e conta i caratteri", () => {
    const c = createByteCache(100);
    c.set("a", "xxxx");
    expect(c.get("a")).toBe("xxxx");
    expect(c.get("b")).toBeUndefined();
    expect(c.size()).toBe(4);
  });

  it("supera il tetto → butta via i meno usati di recente", () => {
    const c = createByteCache(10);
    c.set("a", "1234");
    c.set("b", "1234");
    c.get("a"); // a è stato usato di recente
    c.set("c", "1234"); // 12 > 10: via b (il meno recente)
    expect([c.get("a"), c.get("b"), c.get("c")]).toEqual(["1234", undefined, "1234"]);
    expect(c.size()).toBe(8);
  });

  it("un elemento più grande del tetto non si trattiene (e non svuota il resto)", () => {
    const c = createByteCache(5);
    c.set("a", "123");
    c.set("grande", "123456");
    expect(c.get("grande")).toBeUndefined();
    expect(c.get("a")).toBe("123");
  });

  it("riscrivere una chiave non raddoppia il conteggio; delete libera", () => {
    const c = createByteCache(100);
    c.set("a", "1234");
    c.set("a", "12");
    expect(c.size()).toBe(2);
    c.delete("a");
    expect(c.size()).toBe(0);
    c.delete("inesistente"); // non fa nulla
  });
});
