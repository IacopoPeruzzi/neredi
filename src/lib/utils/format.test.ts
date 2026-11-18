import { describe, it, expect, vi, afterEach } from "vitest";
import {
  parseFlexibleDate,
  toSortableDate,
  formatItalianDateTime,
  formatSessionStamp,
  plural,
} from "./format";

afterEach(() => vi.useRealTimers());

describe("parseFlexibleDate / toSortableDate", () => {
  it.each([
    ["2026-07-03", "2026-07-03"],
    ["2026-07-03T14:00:00Z", "2026-07-03"],
    ["3/7/2026", "2026-07-03"],
    ["03-07-26", "2026-07-03"],
    ["03.07.2026", "2026-07-03"],
  ])("%s → %s", (raw, iso) => expect(toSortableDate(raw)).toBe(iso));

  it("date assenti o illeggibili vanno in coda", () => {
    expect(parseFlexibleDate(null)).toBeNull();
    expect(parseFlexibleDate("  ")).toBeNull();
    expect(parseFlexibleDate("ieri")).toBeNull();
    expect(toSortableDate("ieri")).toBe("9999-99-99");
  });
});

describe("formatItalianDateTime", () => {
  it("formatta in italiano nel fuso Europe/Rome", () => {
    const out = formatItalianDateTime(new Date("2026-07-02T12:32:00Z"));
    expect(out).toMatch(/giovedì 2 luglio 2026/);
    expect(out).toMatch(/14:32/);
  });
});

describe("formatSessionStamp", () => {
  it("giorno/mese e ora in fuso Europe/Rome, a 24 ore e con zeri", () => {
    expect(formatSessionStamp(new Date("2026-10-15T09:42:00Z"))).toBe("15/10 11:42"); // CEST = UTC+2
    expect(formatSessionStamp(new Date("2026-01-05T23:05:00Z"))).toBe("06/01 00:05"); // CET = UTC+1, mezzanotte = 00
  });
});

describe("plural", () => {
  it("singolare solo con 1; plurale con 0, 2 e oltre", () => {
    expect(plural(1, "sessione", "sessioni")).toBe("sessione");
    for (const n of [0, 2, 10]) expect(plural(n, "sessione", "sessioni")).toBe("sessioni");
  });
});
