import { describe, it, expect, vi } from "vitest";
import { fromFilter, isAdminUser, runAccessAction, SettingsMissing, type AccessDeps, type AccessSettings } from "./core";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const U = "22222222-2222-4222-8222-222222222222";
const NOW = "2026-10-16T10:00:00.000Z";

const CLOSED: AccessSettings = { open: false, open_until: null, effective: false, revision: 0 };

function deps(n = 1): AccessDeps & { transition: ReturnType<typeof vi.fn>; setOpen: ReturnType<typeof vi.fn>; getSettings: ReturnType<typeof vi.fn> } {
  return {
    getSettings: vi.fn(async () => CLOSED),
    setOpen: vi.fn(async (open: boolean, hours: 24 | null, _by: string, _rev: number) => ({ open, open_until: open && hours ? "2026-10-17T10:00:00.000Z" : null, effective: open, revision: 1, applied: true })),
    list: vi.fn(async () => [{ user_id: U, email: "a@b.it", approved: false, requested_at: NOW, decided_at: null, rejected_at: null, display_name: "Anna" }]),
    transition: vi.fn(async () => n),
    now: () => NOW,
  } as never;
}

describe("admin-access — decisioni", () => {
  it("elenco", async () => {
    const r = await runAccessAction(deps(), ADMIN, { action: "list" });
    expect(r.status).toBe(200);
    expect((r.body as { requests: unknown[] }).requests).toHaveLength(1);
  });

  it("approva: da non approvato (in attesa o rifiutato) → approvato, rifiuto azzerato", async () => {
    const d = deps();
    const r = await runAccessAction(d, ADMIN, { action: "approve", userId: U });
    expect(r.status).toBe(200);
    expect(d.transition).toHaveBeenCalledWith(U, "not_approved", { approved: true, rejected_at: null, decided_at: NOW });
  });

  it("rifiuta: solo da «in attesa»", async () => {
    const d = deps();
    await runAccessAction(d, ADMIN, { action: "reject", userId: U });
    expect(d.transition).toHaveBeenCalledWith(U, "pending", { approved: false, rejected_at: NOW, decided_at: NOW });
  });

  it("REVOCA: solo da approvato; l'utente torna «in attesa» (approved=false, rejected_at nullo), non rifiutato", async () => {
    const d = deps();
    const r = await runAccessAction(d, ADMIN, { action: "revoke", userId: U });
    expect(r.status).toBe(200);
    expect(d.transition).toHaveBeenCalledWith(U, "approved", { approved: false, rejected_at: null, decided_at: NOW });
  });

  it("nessuna riga aggiornata (inesistente o stato diverso) → 409", async () => {
    const r = await runAccessAction(deps(0), ADMIN, { action: "approve", userId: U });
    expect(r.status).toBe(409);
  });

  it("l'admin non può revocare sé stesso (anche con maiuscole)", async () => {
    const d = deps();
    const r = await runAccessAction(d, ADMIN, { action: "revoke", userId: ADMIN.toUpperCase() });
    expect(r.status).toBe(400);
    expect(d.transition).not.toHaveBeenCalled();
  });

  it.each([
    [{ action: "elimina", userId: U }],
    [{ action: "approve" }],
    [{ action: "approve", userId: "non-un-uuid" }],
    [{ action: "revoke", userId: 42 }],
    [null],
    ["x"],
  ])("input non valido %j → 400, nessuna scrittura", async (input) => {
    const d = deps();
    const r = await runAccessAction(d, ADMIN, input);
    expect(r.status).toBe(400);
    expect(d.transition).not.toHaveBeenCalled();
  });
});

describe("admin-access — chi è admin e filtri di stato", () => {
  const ADMINS = ["gaia@x.it"];
  it("serve email in lista E confermata (anche con maiuscole/spazi)", () => {
    expect(isAdminUser({ email: " Gaia@X.it ", email_confirmed_at: "2026-01-01" }, ADMINS)).toBe(true);
    expect(isAdminUser({ email: "gaia@x.it", email_confirmed_at: null }, ADMINS)).toBe(false);
    expect(isAdminUser({ email: "altro@x.it", email_confirmed_at: "2026-01-01" }, ADMINS)).toBe(false);
    expect(isAdminUser({ email_confirmed_at: "2026-01-01" }, ADMINS)).toBe(false);
    expect(isAdminUser(null, ADMINS)).toBe(false);
  });
  it("lo stato di partenza: approvato solo per la revoca; «in attesa» chiede rejected_at nullo", () => {
    expect(fromFilter("approved")).toEqual({ approved: true, rejectedNull: false });
    expect(fromFilter("pending")).toEqual({ approved: false, rejectedNull: true });
    expect(fromFilter("not_approved")).toEqual({ approved: false, rejectedNull: false });
  });
});

describe("admin-access — interruttore «accesso aperto» (T7.12)", () => {
  it("l'elenco include lo stato dell'interruttore (nessuna richiesta in più)", async () => {
    const r = await runAccessAction(deps(), ADMIN, { action: "list" });
    expect((r.body as { settings: AccessSettings }).settings).toEqual(CLOSED);
  });

  it("migrazione NON applicata (SettingsMissing): l'elenco funziona, settings nullo e stato «missing»", async () => {
    const d = deps();
    d.getSettings.mockRejectedValue(new SettingsMissing("relation does not exist"));
    const r = await runAccessAction(d, ADMIN, { action: "list" });
    expect(r.status).toBe(200);
    expect((r.body as { requests: unknown[] }).requests).toHaveLength(1);
    expect(r.body).toMatchObject({ settings: null, settings_status: "missing" });
  });

  it("errore TEMPORANEO nella lettura delle impostazioni: l'elenco funziona ma lo stato è «error» (il chiamante conserva l'ultimo stato confermato, non lo azzera)", async () => {
    const d = deps();
    d.getSettings.mockRejectedValue(new Error("timeout"));
    const r = await runAccessAction(d, ADMIN, { action: "list" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ settings: null, settings_status: "error" });
    expect((r.body as { requests: unknown[] }).requests).toHaveLength(1);
  });

  it("lettura riuscita: stato «ok»", async () => {
    const r = await runAccessAction(deps(), ADMIN, { action: "list" });
    expect(r.body).toMatchObject({ settings: CLOSED, settings_status: "ok" });
  });

  it("apri per 24 ore → setOpen(true, 24, admin)", async () => {
    const d = deps();
    const r = await runAccessAction(d, ADMIN, { action: "set_open", open: true, duration: "24h", expected_revision: 0 });
    expect(r.status).toBe(200);
    expect(d.setOpen).toHaveBeenCalledWith(true, 24, ADMIN, 0);
    expect((r.body as { settings: AccessSettings; applied: boolean }).settings.effective).toBe(true);
    expect((r.body as { applied: boolean }).applied).toBe(true);
    expect((r.body as { settings: Record<string, unknown> }).settings).not.toHaveProperty("applied"); // applied sta accanto alle impostazioni, non dentro
  });

  it("apri a tempo indeterminato → setOpen(true, null, admin)", async () => {
    const d = deps();
    await runAccessAction(d, ADMIN, { action: "set_open", open: true, duration: "indefinite", expected_revision: 0 });
    expect(d.setOpen).toHaveBeenCalledWith(true, null, ADMIN, 0);
  });

  it("chiudi → setOpen(false, null, admin), anche senza durata o con una durata qualunque (ignorata)", async () => {
    const d = deps();
    await runAccessAction(d, ADMIN, { action: "set_open", open: false, expected_revision: 0 });
    await runAccessAction(d, ADMIN, { action: "set_open", open: false, duration: "boh", expected_revision: 0 });
    expect(d.setOpen).toHaveBeenNthCalledWith(1, false, null, ADMIN, 0);
    expect(d.setOpen).toHaveBeenNthCalledWith(2, false, null, ADMIN, 0);
  });

  // Ogni caso porta una revisione VALIDA, così a decidere il 400 è proprio la validazione di `open`/`duration` e non la revisione mancante.
  it.each([
    [{ action: "set_open", expected_revision: 0 }],
    [{ action: "set_open", open: "true", duration: "24h", expected_revision: 0 }],
    [{ action: "set_open", open: 1, duration: "24h", expected_revision: 0 }],
    [{ action: "set_open", open: true, expected_revision: 0 }], // nessun valore predefinito: un clic distratto non apre a tempo indeterminato
    [{ action: "set_open", open: true, duration: "48h", expected_revision: 0 }],
    [{ action: "set_open", open: true, duration: 24, expected_revision: 0 }],
    [{ action: "set_open", open: true, duration: "", expected_revision: 0 }],
    [{ action: "set_open", open: true, duration: null, expected_revision: 0 }],
  ])("open/duration non validi %j → 400 e NESSUNA scrittura", async (input) => {
    const d = deps();
    const r = await runAccessAction(d, ADMIN, input);
    expect(r.status).toBe(400);
    expect(d.setOpen).not.toHaveBeenCalled();
  });

  // …e, separatamente, la revisione mancante: la scrittura senza revisione è incondizionata e via HTTP è vietata.
  it.each([
    [{ action: "set_open", open: true, duration: "24h" }],
    [{ action: "set_open", open: true, duration: "indefinite" }],
    [{ action: "set_open", open: false }],
  ])("senza revisione %j → 400 e NESSUNA scrittura", async (input) => {
    const d = deps();
    const r = await runAccessAction(d, ADMIN, input);
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ error: expect.stringContaining("Revisione") });
    expect(d.setOpen).not.toHaveBeenCalled();
  });

  it("un errore del database nella scrittura si propaga (index.ts risponde 500, nessun falso «ok»)", async () => {
    const d = deps();
    d.setOpen.mockRejectedValue(new Error("boom"));
    await expect(runAccessAction(d, ADMIN, { action: "set_open", open: true, duration: "24h", expected_revision: 0 })).rejects.toThrow("boom");
  });

  it("la revisione vista dal chiamante (expected_revision) è OBBLIGATORIA e viene inoltrata al database (0 è valida)", async () => {
    const d = deps();
    await runAccessAction(d, ADMIN, { action: "set_open", open: true, duration: "24h", expected_revision: 7 });
    await runAccessAction(d, ADMIN, { action: "set_open", open: false, expected_revision: 0 });
    expect(d.setOpen).toHaveBeenNthCalledWith(1, true, 24, ADMIN, 7);
    expect(d.setOpen).toHaveBeenNthCalledWith(2, false, null, ADMIN, 0); // 0 è una revisione valida
  });

  it("un'operazione RIFIUTATA dal database perché lo stato è cambiato (applied=false) si riporta al chiamante con lo stato attuale, senza errore", async () => {
    const d = deps();
    d.setOpen.mockResolvedValue({ open: true, open_until: null, effective: true, revision: 9, applied: false });
    const r = await runAccessAction(d, ADMIN, { action: "set_open", open: false, expected_revision: 8 });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, applied: false, settings: { open: true, effective: true, revision: 9 } });
  });

  it.each([
    [{ action: "set_open", open: false, expected_revision: undefined }],
    [{ action: "set_open", open: false, expected_revision: -1 }],
    [{ action: "set_open", open: false, expected_revision: 1.5 }],
    [{ action: "set_open", open: false, expected_revision: "3" }],
    [{ action: "set_open", open: false, expected_revision: null }],
    [{ action: "set_open", open: false, expected_revision: Number.MAX_SAFE_INTEGER + 2 }],
  ])("expected_revision non valido %j → 400 e nessuna scrittura", async (input) => {
    const d = deps();
    const r = await runAccessAction(d, ADMIN, input);
    expect(r.status).toBe(400);
    expect(d.setOpen).not.toHaveBeenCalled();
  });
});
