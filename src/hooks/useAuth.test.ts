import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useAuth } from "./useAuth";
import { fake, type QueryCall } from "../test/fakeSupabase";

const PROFILE_COLS = "id,email,display_name,role,gender,created_at,updated_at";
const OLD = "2025-01-01T00:00:00Z";

const profile = (extra: Record<string, unknown> = {}) => ({
  id: "user-1",
  email: "fisio@test.it",
  display_name: "Anna",
  role: "fisioterapista",
  gemini_mode: null,
  gender: null,
  created_at: OLD,
  updated_at: OLD,
  ...extra,
});

/** Risponde alle select su profiles in sequenza; le scritture riescono. */
function profileReads(...reads: Array<Record<string, unknown> | null>) {
  let i = 0;
  fake.respond = (c: QueryCall) => (c.op === "select" ? { data: reads[Math.min(i++, reads.length - 1)] } : undefined);
}

const writes = () => fake.queries.filter((q) => q.op !== "select");

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

async function mounted() {
  const hook = renderHook(() => useAuth());
  await waitFor(() => expect(hook.result.current.isAuthLoading).toBe(false));
  return hook;
}

describe("useAuth — ripristino della sessione", () => {
  it("senza sessione: nessun utente, nessuna query", async () => {
    fake.session = null;
    const { result } = await mounted();
    expect(result.current.user).toBeNull();
    expect(fake.queries).toEqual([]);
  });

  it("con sessione: carica il profilo con colonne esplicite", async () => {
    profileReads(profile());
    const { result } = await mounted();
    expect(result.current.user).toMatchObject({ id: "user-1", role: "fisioterapista", display_name: "Anna" });
    expect(result.current.user).not.toHaveProperty("gemini_mode"); // #14: la modalità Gemini non esiste più
    expect(fake.queries[0]).toMatchObject({ table: "profiles", columns: PROFILE_COLS, filters: [["eq", "id", "user-1"]] });
  });

  // #39: dopo un salvataggio riuscito il profilo si aggiorna in memoria, ma SOLO per l'utente a cui appartiene (un salvataggio tardivo di A non tocca B).
  it("patchUser aggiorna l'utente indicato e ignora un altro identificativo", async () => {
    profileReads(profile());
    const { result } = await mounted();
    act(() => result.current.patchUser("altro-utente", { display_name: "Intruso" }));
    expect(result.current.user?.display_name).toBe("Anna");
    act(() => result.current.patchUser("user-1", { display_name: "Anna Verdi", gender: "NB" }));
    expect(result.current.user).toMatchObject({ id: "user-1", display_name: "Anna Verdi", gender: "NB" });
  });

  it("profilo con un ruolo diverso da fisioterapista: non entra, accesso revocato subito e messaggio generico", async () => {
    profileReads(profile({ role: "altro" }));
    const { result } = await mounted();
    expect(result.current.user).toBeNull();
    expect(result.current.authError).toBe("Questo account non è abilitato all'accesso.");
    await waitFor(() => expect(fake.client.auth.signOut).toHaveBeenCalled());
  });

  it("se il logout fallisce l'account non entra comunque", async () => {
    fake.client.auth.signOut.mockRejectedValueOnce(new Error("rete"));
    profileReads(profile({ role: "altro" }));
    const { result } = await mounted();
    await waitFor(() => expect(fake.client.auth.signOut).toHaveBeenCalled());
    expect(result.current.user).toBeNull();
    expect(result.current.authError).toBe("Questo account non è abilitato all'accesso.");
  });

  it("errore reale sul profilo: nessun recovery, utente non impostato", async () => {
    fake.respond = () => ({ error: { message: "network" } });
    const { result } = await mounted();
    expect(result.current.user).toBeNull();
    expect(writes()).toEqual([]);
  });
});

describe("useAuth — auto-recovery del profilo mancante", () => {
  it("ricrea il profilo dai metadata della sessione e lo rilegge", async () => {
    fake.session = { access_token: "t", user: { id: "user-1", email: "anna@test.it", user_metadata: { full_name: "Anna R.", gender: "F" } } as never };
    profileReads(null, profile());
    const { result } = await mounted();
    expect(writes()[0]).toMatchObject({
      op: "upsert",
      payload: { id: "user-1", email: "anna@test.it", display_name: "Anna R.", role: "fisioterapista", gender: "F" },
      options: { onConflict: "id" },
    });
    expect(result.current.user?.role).toBe("fisioterapista");
  });

  it("senza metadata: nome dalla email, ruolo fisioterapista", async () => {
    fake.session = { access_token: "t", user: { id: "user-1", email: "mario@test.it" } as never };
    profileReads(null, profile());
    await mounted();
    expect(writes()[0].payload).toMatchObject({ display_name: "mario", role: "fisioterapista", gender: null });
  });
});

describe("useAuth — nessun flusso di codice invito (T7.6)", () => {
  it("profilo senza codice, nuovo o vecchio: accesso concesso, niente scritture né check-invite", async () => {
    localStorage.setItem("didi_pending_invite_code", "residuo");
    profileReads(profile({ created_at: new Date().toISOString() }));
    const { result } = await mounted();
    expect(fake.client.functions.invoke).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(0);
    expect(result.current.user).not.toBeNull();
  });
});

describe("useAuth — azioni", () => {
  it("Google: avvia l'OAuth; su errore mostra il messaggio e ripristina lo stato", async () => {
    fake.session = null;
    const { result } = await mounted();
    await act(async () => void (await result.current.signInWithGoogle()));
    expect(fake.client.auth.signInWithOAuth).toHaveBeenCalledWith(expect.objectContaining({ provider: "google" }));

    fake.client.auth.signInWithOAuth.mockResolvedValue({ data: {}, error: { message: "popup" } } as never);
    await act(async () => void (await result.current.signInWithGoogle()));
    expect(result.current.authError).toContain("Accesso con Google annullato");
    expect(result.current.authLoading).toBe(false);
  });

  it("logout e cambio di stato auth azzerano l'utente", async () => {
    profileReads(profile());
    const { result } = await mounted();
    expect(result.current.user).not.toBeNull();
    await act(() => result.current.logout());
    expect(fake.client.auth.signOut).toHaveBeenCalled();
    expect(result.current.user).toBeNull();

    fake.session = { access_token: "t", user: { id: "user-1", email: "fisio@test.it" } };
    await act(async () => fake.authListeners[0]("SIGNED_IN", fake.session));
    expect(result.current.user).not.toBeNull();
    await act(async () => fake.authListeners[0]("SIGNED_OUT", null));
    expect(result.current.user).toBeNull();
  });

  it("collegamento Google: redirect avviato; su errore o eccezione messaggio e stato ripristinato", async () => {
    const { result } = await mounted();
    let ok = false;
    await act(async () => void (ok = await result.current.linkGoogleIdentity()));
    expect(ok).toBe(true);
    expect(fake.client.auth.linkIdentity).toHaveBeenCalledWith({ provider: "google", options: { redirectTo: window.location.origin } });
    expect(result.current.isLinkingGoogle).toBe(true); // resta true: la pagina viene reindirizzata

    for (const failure of [
      () => fake.client.auth.linkIdentity.mockResolvedValue({ data: {}, error: { message: "manual linking disabled" } } as never),
      () => fake.client.auth.linkIdentity.mockRejectedValue(new Error("popup")),
    ]) {
      failure();
      await act(async () => void (ok = await result.current.linkGoogleIdentity()));
      expect(ok).toBe(false);
      expect(result.current.isLinkingGoogle).toBe(false);
      expect(result.current.authError).toBe("Collegamento dell'account Google non riuscito. Riprova.");
    }
  });
});
