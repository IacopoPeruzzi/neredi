import "@testing-library/jest-dom/vitest";
import { vi, beforeEach, afterEach } from "vitest";
import { cleanup } from "@testing-library/react";
import { resetFakeSupabase, supabaseProxy, FAKE_SUPABASE_URL } from "./fakeSupabase";
import { attempts } from "./net-guard";

// Nessun test tocca il Supabase vero: il client esterno è sempre il fake.
vi.mock("@/integrations/supabase/external", () => ({
  supabase: supabaseProxy,
  SUPABASE_URL: FAKE_SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
}));

// Fuso orario fisso: toLocaleDateString & co. dipendono da quello della macchina, e
// un runner CI in UTC e un portatile in Europe/Rome non devono dare risultati diversi.
process.env.TZ = "UTC";

// jsdom non implementa gli object URL: no-op di base, così i test possono usare
// vi.spyOn (ripristinato da restoreAllMocks) invece di sovrascrivere il globale.
URL.createObjectURL ??= () => "blob:test";
URL.revokeObjectURL ??= () => {};
// jsdom non implementa lo scroll: i componenti chat lo chiamano a ogni messaggio.
Element.prototype.scrollIntoView ??= () => {};
// jsdom non ha ResizeObserver (usato da react-resizable-panels): stub inerte.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

beforeEach(() => {
  // Niente rete vera: ogni fetch non stubbato con mockFetch fallisce E viene registrato
  // in `attempts` (AI Safe Kit, setup.safety.ts): anche se il codice sotto test cattura
  // l'errore, a fine test `attempts` non è vuoto e il test fallisce.
  vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
    attempts.push(String(input));
    throw new Error(`fetch non previsto nel test: ${String(input)}`);
  }));
  resetFakeSupabase();
  localStorage.clear();
});

afterEach(() => {
  // Senza `globals: true` Testing Library non registra il cleanup automatico: gli hook
  // dei test precedenti resterebbero montati (e i loro timer di polling attivi).
  cleanup();
  // Stato DOM globale scritto dagli hook (tema): non deve passare da un test all'altro.
  document.body.removeAttribute("data-dark");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
