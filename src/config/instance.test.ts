import { describe, it, expect } from "vitest";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./instance";
import { readFileSync } from "node:fs";

describe("istanza (src/config/instance.ts)", () => {
  it("URL https di un progetto Supabase e chiave pubblica non vuota (mai una chiave segreta)", () => {
    expect(SUPABASE_URL).toMatch(/^https:\/\/[a-z0-9]+\.supabase\.co$/);
    expect(SUPABASE_PUBLISHABLE_KEY).toMatch(/^sb_publishable_/);
    expect(SUPABASE_PUBLISHABLE_KEY).not.toMatch(/service_role|sb_secret_/);
  });
  it("external.ts prende URL e chiave SOLO da qui (nessun indirizzo scritto altrove): per un'altra installazione si cambia un file", () => {
    // Nei test external.ts è sostituito da un finto: si controlla il sorgente.
    const src = readFileSync("src/integrations/supabase/external.ts", "utf8");
    expect(src).toContain("from '@/config/instance'");
    expect(src).not.toMatch(/https:\/\/[a-z0-9]+\.supabase\.co/);
    expect(src).not.toMatch(/sb_publishable_[A-Za-z0-9_-]{10,}/); // il prefisso compare nel controllo del tipo di chiave: solo una chiave intera è vietata
  });
});
