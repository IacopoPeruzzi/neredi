import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// La guida «Accesso aperto» contiene il SQL da incollare nel SQL Editor: deve essere IDENTICO a quello della migrazione (un SQL diverso
// da quello provato sarebbe peggio di nessuna guida).
describe("docs/ACCESSO_APERTO.md", () => {
  const mig = readFileSync("supabase/migrations/20261016000060_access_open_switch.sql", "utf8");
  const doc = readFileSync("docs/ACCESSO_APERTO.md", "utf8");
  const executable = mig.slice(mig.indexOf("BEGIN;"), mig.indexOf("COMMIT;") + "COMMIT;".length);

  it("il blocco SQL da applicare coincide con la migrazione, carattere per carattere", () => {
    expect(executable.length).toBeGreaterThan(1000);
    expect(doc).toContain("```sql\n" + executable + "\n```");
  });

  it("il rollback della guida coincide con quello commentato in fondo alla migrazione", () => {
    const rb = mig
      .slice(mig.indexOf("-- BEGIN;\n-- CREATE OR REPLACE FUNCTION public.is_approved()"))
      .trim()
      .split("\n")
      .map((l) => (l.startsWith("-- ") ? l.slice(3) : l.startsWith("--") ? l.slice(2) : l))
      .join("\n");
    expect(doc).toContain("```sql\n" + rb + "\n```");
  });

  it("i comandi manuali ammettono solo 24 o null (come la funzione)", () => {
    expect(doc).toContain("select public.set_access_open(true, 24);");
    expect(doc).toContain("select public.set_access_open(true, null);");
    expect(doc).toContain("select public.set_access_open(false);");
    expect(mig).toContain("p_hours <> 24");
  });
});
