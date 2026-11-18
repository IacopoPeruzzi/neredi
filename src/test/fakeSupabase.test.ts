import { describe, it, expect } from "vitest";
import { supabase } from "@/integrations/supabase/external";
import { fake, mockFetch, FAKE_SUPABASE_URL } from "./fakeSupabase";
import { attempts } from "./net-guard";

// Il fake è infrastruttura di tutti i test: se si rompe, i test degli hook mentono.
describe("fake Supabase", () => {
  it("registra la query con filtri e restituisce la risposta configurata", async () => {
    fake.respond = (c) => (c.table === "patients" ? { data: [{ id: "p1" }] } : undefined);
    const r = await supabase.from("patients").select("id").eq("user_id", "u").order("name");
    expect(r).toEqual({ data: [{ id: "p1" }], error: null, count: null });
    expect(fake.queries).toEqual([
      { table: "patients", op: "select", columns: "id", filters: [["eq", "user_id", "u"], ["order", "name"]], single: false },
    ]);
  });

  it("maybeSingle senza righe → null senza errore; single senza righe → errore PGRST116", async () => {
    expect(await supabase.from("profiles").select("id").eq("id", "x").maybeSingle()).toMatchObject({ data: null, error: null });
    const r = await supabase.from("profiles").select("id").eq("id", "x").single();
    expect(r.data).toBeNull();
    expect(r.error).toMatchObject({ code: "PGRST116" });
  });

  it("risposte configurate come array: cardinalità ridotta come PostgREST", async () => {
    const q = (rows: unknown[], mode: "single" | "maybeSingle") => {
      fake.respond = () => ({ data: rows });
      return supabase.from("profiles").select("id")[mode]();
    };
    expect(await q([], "maybeSingle")).toMatchObject({ data: null, error: null });
    expect(await q([{ id: 1 }], "maybeSingle")).toMatchObject({ data: { id: 1 }, error: null });
    expect((await q([{ id: 1 }, { id: 2 }], "maybeSingle")).error).toMatchObject({ code: "PGRST116" });
    expect((await q([], "single")).error).toMatchObject({ code: "PGRST116" });
    expect(await q([{ id: 1 }], "single")).toMatchObject({ data: { id: 1 }, error: null });
    expect((await q([{ id: 1 }, { id: 2 }], "single")).error).toMatchObject({ code: "PGRST116" });
  });

  it("insert/update registrano payload e opzioni; select dopo insert resta un insert", async () => {
    await supabase.from("sessions").insert({ id: "s" }).select("id").single();
    expect(fake.queries[0]).toMatchObject({ op: "insert", payload: { id: "s" }, columns: "id", single: true });
    await supabase.from("profiles").upsert({ id: "u" }, { onConflict: "id" });
    expect(fake.queries[1].options).toEqual({ onConflict: "id" });
  });

  it("scritture senza risposta configurata: data null, oppure le righe scritte con .select()", async () => {
    expect(await supabase.from("patients").insert({ id: "p" })).toMatchObject({ data: null, error: null });
    expect(await supabase.from("patients").update({ a: 1 }).eq("id", "p")).toMatchObject({ data: null, error: null });
    expect(await supabase.from("patients").insert({ id: "p" }).select("id").single()).toMatchObject({ data: { id: "p" }, error: null });
    expect((await supabase.from("patients").insert([{ id: "a" }, { id: "b" }]).select("id")).data).toEqual([{ id: "a" }, { id: "b" }]);
  });

  it("signOut azzera la sessione e notifica SIGNED_OUT", async () => {
    const events: string[] = [];
    supabase.auth.onAuthStateChange((e: string) => void events.push(e));
    await supabase.auth.signOut();
    expect((await supabase.auth.getSession()).data.session).toBeNull();
    expect(events).toEqual(["SIGNED_OUT"]);
  });

  it("SELECT * e select() senza colonne sono vietati", () => {
    expect(() => supabase.from("patients").select("*")).toThrow("SELECT * vietato");
    expect(() => supabase.from("patients").select()).toThrow("SELECT * vietato");
    expect(() => supabase.from("patients").select("id, autore:profiles(*)")).toThrow("SELECT * vietato");
  });

  it("mockFetch instrada per edge function e rifiuta le chiamate impreviste", async () => {
    mockFetch({ "rag-search": (body) => ({ echo: body }) });
    const r = await fetch(`${FAKE_SUPABASE_URL}/functions/v1/rag-search`, { method: "POST", body: JSON.stringify({ q: 1 }) });
    expect(await r.json()).toEqual({ echo: { q: 1 } });
    await expect(fetch("https://example.com")).rejects.toThrow("fetch non previsto");
    // Il tentativo non simulato è registrato (AI Safe Kit): lo si verifica e lo si consuma, è voluto.
    expect(attempts.splice(0)).toEqual(["https://example.com"]);
  });

  it("senza mockFetch ogni fetch fallisce (default di setup.ts)", async () => {
    await expect(fetch(`${FAKE_SUPABASE_URL}/functions/v1/ai-proxy`)).rejects.toThrow("fetch non previsto");
    expect(attempts.splice(0)).toEqual([`${FAKE_SUPABASE_URL}/functions/v1/ai-proxy`]);
  });
});
