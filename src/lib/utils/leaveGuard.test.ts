import { describe, it, expect } from "vitest";
import { hasWorkInFlight } from "./leaveGuard";

const idle = () => ({ lateResults: new Map(), lateReplies: new Map(), sensing: new Map<string, { count: number }>(), reprocessing: new Set<string>() });

describe("hasWorkInFlight", () => {
  it("a riposo: nessun avviso", () => expect(hasWorkInFlight(idle())).toBe(false));
  it("risultati AI non ancora scritti (comportamento di prima)", () => {
    expect(hasWorkInFlight({ ...idle(), lateResults: new Map([["s", []]]) })).toBe(true);
    expect(hasWorkInFlight({ ...idle(), lateReplies: new Map([["s", []]]) })).toBe(true);
  });
  it("analisi in corso in una sessione qualunque", () => {
    expect(hasWorkInFlight({ ...idle(), sensing: new Map([["altra", { count: 1 }]]) })).toBe(true);
  });
  it("due analisi nella stessa sessione: finita la prima l'avviso resta; finita la seconda sparisce", () => {
    const sensing = new Map([["s", { count: 2 }]]);
    sensing.get("s")!.count--;
    expect(hasWorkInFlight({ ...idle(), sensing })).toBe(true);
    sensing.get("s")!.count--;
    expect(hasWorkInFlight({ ...idle(), sensing })).toBe(false);
  });
  it("una voce con contatore zero non conta", () => {
    expect(hasWorkInFlight({ ...idle(), sensing: new Map([["s", { count: 0 }]]) })).toBe(false);
  });
  it("ri-analisi o rilettura di pagine in corso", () => {
    expect(hasWorkInFlight({ ...idle(), reprocessing: new Set(["f1"]) })).toBe(true);
  });
});
