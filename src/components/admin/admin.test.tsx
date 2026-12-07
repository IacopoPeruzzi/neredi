import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AdminPage from "./AdminPage";
import AdminConversations from "./AdminConversations";
import { fake, mockFetch, jsonResponse, FAKE_SUPABASE_URL } from "@/test/fakeSupabase";
import type { AdminUser } from "@/types/admin";

const users = [
  { uid: "u1", email: "anna@test.it", displayName: "Anna Verdi", createdAt: "2026-01-01", patientsCount: 3, chatsCount: 5, documentsCount: 7, geminiCallCount: 10, totalTokens: 1000, spentMoney: 0.12, geminiCalls: [] },
  { uid: "u2", email: "luca@test.it", displayName: "Luca Neri", createdAt: "2026-02-01", patientsCount: 1, chatsCount: 1, documentsCount: 1, geminiCallCount: 2, totalTokens: 100, spentMoney: 0.01, geminiCalls: [] },
];
const stats = {
  summary: { totalMoneySpent: 0.13, totalCalls: 12, successfulCalls: 9, failedCalls: 3, inputTokens: 800, outputTokens: 300, totalTokens: 1100, registeredUsersCount: 2 },
  modelStats: [{ model: "gemini-3.1-flash-lite", calls: 12, input: 800, output: 300, cost: 0.13 }],
  users,
};

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));

describe("AdminPage", () => {
  // Con le statistiche caricate si monta AdminAccess, che legge la sessione e POI chiama admin-access. Il test deve aspettare quella
  // chiamata: se finisce prima (CI lenta), cleanup e unstubAllGlobals tolgono il mock e la fetch in ritardo finisce sul blocco di rete.
  const accessCalled = (spy: ReturnType<typeof mockFetch>) =>
    waitFor(() => expect(spy.mock.calls.some(([u]) => String(u).includes("/functions/v1/admin-access"))).toBe(true));

  it("carica le statistiche col token di sessione e mostra il tasso di successo", async () => {
    const statsFn = vi.fn((_b?: unknown, _init?: RequestInit) => stats);
    const spy = mockFetch({ "admin-stats": statsFn, "admin-access": () => ({ requests: [], settings: null }) });
    render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} />);
    expect(screen.getByText("Caricamento statistiche…")).toBeInTheDocument();
    expect(await screen.findByText(/75\.0/)).toBeInTheDocument();
    expect((statsFn.mock.calls[0][1]!.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
    await accessCalled(spy);
  });

  it("errore del server (es. non admin): messaggio al posto dei dati", async () => {
    mockFetch({ "admin-stats": () => jsonResponse({ error: "Accesso negato" }, 403), "admin-access": () => ({ requests: [], settings: null }) });
    render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} />);
    expect(await screen.findByText(/Accesso negato/)).toBeInTheDocument();
  });

  it("scheda utenti: ricerca per nome o email", async () => {
    const spy = mockFetch({ "admin-stats": () => stats, "admin-access": () => ({ requests: [], settings: null }) });
    render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Utenti \(2\)/ }));
    await accessCalled(spy);
    expect(screen.getByText("Anna Verdi")).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText("Cerca utente per nome o email…"), "luca@");
    expect(screen.queryByText("Anna Verdi")).not.toBeInTheDocument();
    expect(screen.getByText("Luca Neri")).toBeInTheDocument();
  });

  it("scheda modelli e ritorno all'app", async () => {
    const spy = mockFetch({ "admin-stats": () => stats, "admin-access": () => ({ requests: [], settings: null }) });
    const onBack = vi.fn();
    render(<AdminPage onBack={onBack} supabaseUrl={FAKE_SUPABASE_URL} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Modelli/ }));
    await accessCalled(spy);
    expect(screen.getByText("gemini-3.1-flash-lite")).toBeInTheDocument();
    // Le due "indietro" (freccia e X) sono solo icone senza nome: la freccia è il primo pulsante.
    await user.click(screen.getAllByRole("button")[0]);
    expect(onBack).toHaveBeenCalled();
  });
});

describe("AdminConversations — navigazione utente → paziente → sessione", () => {
  function setup(fail: Partial<Record<"patients" | "sessions" | "session", boolean>> = {}) {
    const seen: string[] = [];
    const spy = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const scope = url.searchParams.get("scope")!;
      seen.push(`${scope}:${url.searchParams.get("userId") ?? url.searchParams.get("patientId") ?? url.searchParams.get("sessionId") ?? ""}`);
      if (fail[scope as keyof typeof fail]) return jsonResponse({ error: `Errore ${scope}` }, 500);
      if (scope === "patients") return jsonResponse({ patients: [{ id: "p1", patient_name: "Mario Rossi", sessionsCount: 1, updated_at: "2026-05-20T10:00:00Z" }] });
      if (scope === "sessions") return jsonResponse({ sessions: [{ id: "s1", session_name: "Prima visita", updated_at: "2026-05-20T10:00:00Z" }] });
      if (scope === "session") return jsonResponse({ session: { id: "s1", session_name: "Prima visita", messages: [{ text: "Domanda del fisioterapista" }, { text: "[[PERSONA: CASE COACH]]\nRisposta **clinica** ![t](https://evil.example/p.png)" }] } });
      return jsonResponse({ folder: null });
    });
    vi.stubGlobal("fetch", spy);
    render(<AdminConversations supabaseUrl={FAKE_SUPABASE_URL} users={users as AdminUser[]} />);
    return { user: userEvent.setup(), seen };
  }

  it("apre utente, paziente e sessione; la conversazione mostra persona e markdown", async () => {
    const { user, seen } = setup();
    await user.click(screen.getByText("Anna Verdi"));
    await user.click(await screen.findByText("Mario Rossi"));
    await user.click(await screen.findByText("Prima visita"));
    expect(await screen.findByText("Domanda del fisioterapista")).toBeInTheDocument();
    expect(screen.getByText("clinica").tagName).toBe("STRONG");
    expect(screen.queryByText(/\[\[PERSONA/)).not.toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull(); // T6.6: nessuna immagine remota nel pannello admin
    expect(seen).toEqual(["patients:u1", "sessions:p1", "session:s1"]);

    await user.click(screen.getByRole("button", { name: /Torna alle sessioni/ }));
    expect(screen.getByText("Prima visita")).toBeInTheDocument();
  });

  it.each(["patients", "sessions", "session"] as const)("errore sul livello %s: messaggio mostrato", async (level) => {
    const { user } = setup({ [level]: true });
    await user.click(screen.getByText("Anna Verdi"));
    if (level !== "patients") await user.click(await screen.findByText("Mario Rossi"));
    if (level === "session") await user.click(await screen.findByText("Prima visita"));
    expect(await screen.findByText(`Errore ${level}`)).toBeInTheDocument();
  });

  it("ricerca utenti", async () => {
    const { user } = setup();
    await user.type(screen.getByPlaceholderText("Cerca utente per nome o email…"), "zzz");
    expect(screen.getByText("Nessun utente trovato.")).toBeInTheDocument();
  });
});

describe("AdminAccess — scheda Accessi (T7.9)", () => {
  type Row = { user_id: string; email: string; display_name: string | null; approved: boolean; requested_at: string; decided_at: string | null; rejected_at: string | null };
  const R = (over: Partial<Row>): Row => ({ user_id: "u", email: "x@test.it", display_name: null, approved: false, requested_at: "2026-10-01T10:00:00Z", decided_at: null, rejected_at: null, ...over });
  type Settings = { open: boolean; open_until: string | null; effective: boolean; revision: number };
  const CLOSED: Settings = { open: false, open_until: null, effective: false, revision: 0 };
  function setup(rows: Row[], settings: Settings | null = CLOSED, opts: { failSetOpen?: boolean } = {}) {
    const state = { rows, settings };
    const handler = vi.fn((body: unknown, _init?: RequestInit) => {
      const b = body as { action: string; userId?: string; open?: boolean; duration?: string };
      if (b.action === "list") return { requests: state.rows, settings: state.settings };
      if (b.action === "set_open") {
        if (opts.failSetOpen) return jsonResponse({ error: "Operazione non riuscita." }, 500);
        state.settings = b.open
          ? { open: true, open_until: b.duration === "24h" ? "2026-10-17T10:00:00.000Z" : null, effective: true, revision: state.settings ? state.settings.revision + 1 : 1 }
          : { open: false, open_until: null, effective: false, revision: state.settings ? state.settings.revision + 1 : 1 };
        return { ok: true, settings: state.settings };
      }
      const apply = {
        approve: { approved: true, rejected_at: null },
        reject: { approved: false, rejected_at: "2026-10-16T10:00:00Z" },
        revoke: { approved: false, rejected_at: null },
      }[b.action]!;
      state.rows = state.rows.map((r) => (r.user_id === b.userId ? { ...r, ...apply } : r));
      return { ok: true };
    });
    mockFetch({ "admin-stats": () => stats, "admin-access": handler });
    render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} />);
    return { handler, user: userEvent.setup(), state };
  }
  const open = async (user: ReturnType<typeof userEvent.setup>) => user.click(await screen.findByRole("button", { name: /Accessi/ }));

  it("tre elenchi; approva sposta la richiesta tra le approvate, con il token di sessione", async () => {
    const { handler, user } = setup([R({ user_id: "a", email: "nuova@test.it" }), R({ user_id: "b", email: "ok@test.it", approved: true }), R({ user_id: "c", email: "no@test.it", rejected_at: "2026-10-02T00:00:00Z" })]);
    await open(user);
    const pending = await screen.findByRole("region", { name: "In attesa" });
    expect(within(pending).getByText("nuova@test.it")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Approvate" })).getByText("ok@test.it")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Rifiutate" })).getByText("no@test.it")).toBeInTheDocument();
    await user.click(within(pending).getByRole("button", { name: "Approva" }));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Approvate" })).getByText("nuova@test.it")).toBeInTheDocument());
    expect(handler.mock.calls.some(([b]) => (b as { action: string; userId?: string }).action === "approve" && (b as { userId?: string }).userId === "a")).toBe(true);
    expect((handler.mock.calls[0][1]!.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
  });

  it("revoca: chiede conferma e riporta l'utente «in attesa» (non tra i rifiutati)", async () => {
    const { handler, user } = setup([R({ user_id: "b", email: "ok@test.it", approved: true })]);
    await open(user);
    await user.click(await screen.findByRole("button", { name: "Revoca" }));
    expect(handler.mock.calls.filter(([b]) => (b as { action: string }).action === "revoke")).toHaveLength(0); // prima la conferma
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Revoca" }));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "In attesa" })).getByText("ok@test.it")).toBeInTheDocument());
    expect(within(screen.getByRole("region", { name: "Rifiutate" })).queryByText("ok@test.it")).not.toBeInTheDocument();
  });

  it("rifiuta una nuova richiesta; una rifiutata si può approvare", async () => {
    const { user } = setup([R({ user_id: "a", email: "nuova@test.it" })]);
    await open(user);
    await user.click(await within(await screen.findByRole("region", { name: "In attesa" })).findByRole("button", { name: "Rifiuta" }));
    const rejected = screen.getByRole("region", { name: "Rifiutate" });
    await waitFor(() => expect(within(rejected).getByText("nuova@test.it")).toBeInTheDocument());
    await user.click(within(rejected).getByRole("button", { name: "Approva" }));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Approvate" })).getByText("nuova@test.it")).toBeInTheDocument());
  });

  it("errore del server (409): messaggio mostrato e elenco ricaricato", async () => {
    mockFetch({
      "admin-stats": () => stats,
      "admin-access": (b) => ((b as { action: string }).action === "list" ? { requests: [R({ user_id: "a", email: "nuova@test.it" })] } : jsonResponse({ error: "già in un altro stato" }, 409)),
    });
    render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} />);
    const user = userEvent.setup();
    await open(user);
    await user.click(await screen.findByRole("button", { name: "Approva" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("già in un altro stato");
    expect(screen.getByText("nuova@test.it")).toBeInTheDocument();
  });
});

describe("AdminAccess — interruttore «accesso aperto» (T7.12)", () => {
  const CLOSED = { open: false, open_until: null, effective: false, revision: 3 };
  const OPEN_24 = { open: true, open_until: "2026-10-17T10:00:00.000Z", effective: true, revision: 4 };
  const OPEN_INF = { open: true, open_until: null, effective: true, revision: 4 };
  const calls = (h: ReturnType<typeof vi.fn>) => h.mock.calls.map(([b]) => b as { action: string; open?: boolean; duration?: string; expected_revision?: number });
  function setup(settings: unknown, opts: { failSetOpen?: boolean; failSetOpenNetwork?: boolean; failListAfterWrite?: boolean } = {}) {
    const state = { settings, wrote: false };
    const handler = vi.fn((body: unknown, _init?: RequestInit) => {
      const b = body as { action: string; open?: boolean; duration?: string };
      if (b.action === "list" && (opts.failListAfterWrite && state.wrote || opts.failSetOpenNetwork && state.wrote)) return jsonResponse({ error: "rete" }, 500);
      if (b.action === "set_open" && opts.failSetOpenNetwork) { state.wrote = true; return jsonResponse({ error: "rete caduta" }, 502); }
      if (b.action === "list") return { requests: [{ user_id: "a", email: "nuova@test.it", display_name: null, approved: false, requested_at: "2026-10-01T10:00:00Z", decided_at: null, rejected_at: null }], settings: state.settings };
      if (opts.failSetOpen) return jsonResponse({ error: "Operazione non riuscita." }, 500);
      state.settings = b.open ? (b.duration === "24h" ? OPEN_24 : OPEN_INF) : CLOSED;
      state.wrote = true;
      return { ok: true, settings: state.settings };
    });
    mockFetch({ "admin-stats": () => stats, "admin-access": handler });
    render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} />);
    return { handler, user: userEvent.setup() };
  }
  const tab = (name: RegExp) => screen.findByRole("button", { name });
  const openTab = async (user: ReturnType<typeof userEvent.setup>) => user.click(await tab(/Accessi/));

  it("spento: spiegazione e due pulsanti; nessuna scrittura finché non si conferma", async () => {
    const { handler, user } = setup(CLOSED);
    await openTab(user);
    const card = await screen.findByRole("region", { name: "Accesso aperto" });
    expect(within(card).getByText("Accesso aperto a tutti: spento")).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Apri per 24 ore" }));
    const dlg = screen.getByRole("alertdialog");
    expect(dlg).toHaveTextContent("Chiunque abbia un account Google");
    expect(dlg).toHaveTextContent("Gli utenti rifiutati restano fuori");
    expect(dlg).toHaveTextContent("Si chiude da solo dopo 24 ore");
    expect(calls(handler).some((c) => c.action === "set_open")).toBe(false);
    await user.click(within(dlg).getByRole("button", { name: "Annulla" }));
    expect(calls(handler).some((c) => c.action === "set_open")).toBe(false); // annullare non scrive
  });

  it("«Apri per 24 ore» → set_open {open:true, duration:'24h'} con il token, poi banner con la scadenza e «Chiudi ora»", async () => {
    const { handler, user } = setup(CLOSED);
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Apri per 24 ore" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri per 24 ore" }));
    const banner = await screen.findByRole("status");
    expect(banner).toHaveTextContent("ACCESSO APERTO A TUTTI");
    expect(banner).toHaveTextContent("Si chiude da solo il");
    const call = handler.mock.calls.find(([b]) => (b as { action: string }).action === "set_open")!;
    expect(call[0]).toEqual({ action: "set_open", open: true, duration: "24h", expected_revision: 3 });
    expect((call[1]!.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
    expect(within(banner).getByRole("button", { name: "Chiudi ora" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apri per 24 ore" })).not.toBeInTheDocument();
  });

  it("«Apri a tempo indeterminato» → duration 'indefinite'; il banner dice che resta aperto finché non lo chiudi", async () => {
    const { handler, user } = setup(CLOSED);
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Apri a tempo indeterminato" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Resta aperto finché non lo chiudi tu");
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri a tempo indeterminato" }));
    expect(await screen.findByRole("status")).toHaveTextContent("a tempo indeterminato");
    expect(calls(handler).find((c) => c.action === "set_open")).toEqual({ action: "set_open", open: true, duration: "indefinite", expected_revision: 3 });
  });

  it("«Chiudi ora» chiude subito (senza conferma) e rimette i pulsanti di apertura", async () => {
    const { handler, user } = setup(OPEN_INF);
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Chiudi ora" }));
    expect(await screen.findByText("Accesso aperto a tutti: spento")).toBeInTheDocument();
    expect(calls(handler).find((c) => c.action === "set_open")).toEqual({ action: "set_open", open: false, expected_revision: 4 });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("l'etichetta sulla linguetta mostra «APERTO» subito all'apertura del pannello (senza visitare la scheda) e sparisce alla chiusura", async () => {
    const { user } = setup(OPEN_24);
    expect(await tab(/Accessi.*APERTO/)).toBeInTheDocument();
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Chiudi ora" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /APERTO/ })).not.toBeInTheDocument());
  });

  it("scaduto (open ancora vero ma non effettivo): risulta chiuso, lo dice e non mostra il banner rosso", async () => {
    const { user } = setup({ open: true, open_until: "2026-10-01T10:00:00.000Z", effective: false });
    await openTab(user);
    expect(await screen.findByText(/L'ultima apertura è scaduta il/)).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apri per 24 ore" })).toBeInTheDocument();
  });

  it("aperto: nell'elenco degli in attesa si avvisa che possono già entrare e che alla chiusura tornano fuori", async () => {
    const { user } = setup(OPEN_24);
    await openTab(user);
    expect(await screen.findByText(/Finché l'accesso è aperto gli utenti in attesa possono già entrare/)).toBeInTheDocument();
  });

  it("impostazioni non disponibili (migrazione non applicata): nessun pulsante, solo la spiegazione; le richieste funzionano", async () => {
    const { user } = setup(null);
    await openTab(user);
    expect(await screen.findByText(/non è disponibile su questo server/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Apri per 24 ore/ })).not.toBeInTheDocument();
    expect(screen.getByText("nuova@test.it")).toBeInTheDocument();
  });

  it("errore del server nell'apertura: messaggio visibile e lo stato mostrato resta quello letto dal server (spento)", async () => {
    const { user } = setup(CLOSED, { failSetOpen: true });
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Apri per 24 ore" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri per 24 ore" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Operazione non riuscita");
    expect(screen.getByText("Accesso aperto a tutti: spento")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("scrittura RIUSCITA ma rilettura fallita: lo stato confermato dal server si mostra comunque (banner, «Chiudi ora», linguetta) con l'errore", async () => {
    const { user } = setup(CLOSED, { failListAfterWrite: true });
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Apri a tempo indeterminato" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri a tempo indeterminato" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("rete");
    expect(screen.getByRole("status")).toHaveTextContent("ACCESSO APERTO A TUTTI");
    expect(screen.getByRole("button", { name: "Chiudi ora" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Accessi.*APERTO/ })).toBeInTheDocument();
    expect(screen.queryByText("Accesso aperto a tutti: spento")).not.toBeInTheDocument();
  });

  it("esito INCERTO (scrittura fallita e rilettura fallita): niente «spento» presunto, avviso di stato non verificato e nessun pulsante di apertura", async () => {
    const { user } = setup(CLOSED, { failSetOpenNetwork: true });
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Apri per 24 ore" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri per 24 ore" }));
    expect(await screen.findByText(/potrebbe completarsi in ritardo/)).toBeInTheDocument();
    expect(screen.queryByText("Accesso aperto a tutti: spento")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apri per 24 ore" })).not.toBeInTheDocument();
  });

  it("errore TEMPORANEO nelle impostazioni dopo un'apertura riuscita: si conserva lo stato aperto confermato (banner, «Chiudi ora», linguetta) con una nota", async () => {
    let wrote = false;
    const handler = vi.fn((body: unknown) => {
      const b = body as { action: string; open?: boolean };
      if (b.action === "set_open") { wrote = true; return { ok: true, settings: OPEN_INF }; }
      return wrote ? { requests: [], settings: null, settings_status: "error" } : { requests: [], settings: CLOSED, settings_status: "ok" };
    });
    mockFetch({ "admin-stats": () => stats, "admin-access": handler });
    render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} />);
    const user = userEvent.setup();
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Apri a tempo indeterminato" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri a tempo indeterminato" }));
    expect(await screen.findByRole("note")).toHaveTextContent("ultimo confermato");
    expect(screen.getByRole("status")).toHaveTextContent("ACCESSO APERTO A TUTTI");
    expect(screen.getByRole("button", { name: "Chiudi ora" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Accessi.*APERTO/ })).toBeInTheDocument();
    expect(screen.queryByText(/non è disponibile su questo server/)).not.toBeInTheDocument(); // errore temporaneo ≠ migrazione assente
  });

  it("migrazione assente (settings_status «missing») o funzione vecchia (campo assente): «non disponibile», nessun pulsante", async () => {
    mockFetch({ "admin-stats": () => stats, "admin-access": () => ({ requests: [], settings: null, settings_status: "missing" }) });
    render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} />);
    await openTab(userEvent.setup());
    expect(await screen.findByText(/non è disponibile su questo server/)).toBeInTheDocument();
  });

  it("una lettura LENTA partita prima non sovrascrive un'apertura appena confermata (risposte in ordine inverso)", async () => {
    let releaseSlow!: () => void;
    const slow = new Promise<void>((r) => (releaseSlow = r));
    let listCalls = 0;
    let wrote = false;
    const handler = vi.fn(async (body: unknown) => {
      const b = body as { action: string; open?: boolean };
      if (b.action === "set_open") { wrote = true; return { ok: true, settings: OPEN_INF }; }
      listCalls++;
      if (listCalls === 2) { await slow; return { requests: [], settings: CLOSED, settings_status: "ok" }; } // «Aggiorna»: risposta vecchia (spento), in ritardo
      return { requests: [], settings: wrote ? OPEN_INF : CLOSED, settings_status: "ok" };
    });
    mockFetch({ "admin-stats": () => stats, "admin-access": handler });
    render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} />);
    const user = userEvent.setup();
    await openTab(user);
    await screen.findByText("Accesso aperto a tutti: spento");
    await user.click(screen.getByRole("button", { name: "Aggiorna elenco" })); // lettura A (lenta) in volo
    await user.click(screen.getByRole("button", { name: "Apri a tempo indeterminato" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri a tempo indeterminato" }));
    expect(await screen.findByRole("status")).toHaveTextContent("ACCESSO APERTO A TUTTI");
    releaseSlow(); // ora arriva la risposta vecchia («spento»)
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole("status")).toHaveTextContent("ACCESSO APERTO A TUTTI"); // non è stata applicata
    expect(screen.queryByText("Accesso aperto a tutti: spento")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Accessi.*APERTO/ })).toBeInTheDocument();
  });

  it("scrittura COMMITTATA ma risposta persa, poi elenco 200 con impostazioni illeggibili: stato «non verificato», non «spento»", async () => {
    let wrote = false;
    const handler = vi.fn((body: unknown) => {
      const b = body as { action: string };
      if (b.action === "set_open") { wrote = true; return jsonResponse({ error: "risposta persa" }, 502); }
      return wrote ? { requests: [], settings: null, settings_status: "error" } : { requests: [], settings: CLOSED, settings_status: "ok" };
    });
    mockFetch({ "admin-stats": () => stats, "admin-access": handler });
    render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} />);
    const user = userEvent.setup();
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Apri per 24 ore" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri per 24 ore" }));
    expect(await screen.findByText(/potrebbe completarsi in ritardo/)).toBeInTheDocument();
    expect(screen.queryByText("Accesso aperto a tutti: spento")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apri per 24 ore" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Chiudi ora" })).not.toBeInTheDocument();
  });

  it("durante la rilettura dopo una scrittura l'interfaccia è occupata: «Aggiorna» e gli altri pulsanti sono disattivati (nessuna operazione si sovrappone)", async () => {
    let releaseReread!: () => void;
    const gate = new Promise<void>((r) => (releaseReread = r));
    let wrote = false;
    const handler = vi.fn(async (body: unknown) => {
      const b = body as { action: string };
      if (b.action === "set_open") { wrote = true; return jsonResponse({ error: "risposta persa" }, 502); }
      if (wrote) { await gate; return { requests: [], settings: null, settings_status: "error" }; }
      return { requests: [], settings: CLOSED, settings_status: "ok" };
    });
    mockFetch({ "admin-stats": () => stats, "admin-access": handler });
    render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} />);
    const user = userEvent.setup();
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Apri per 24 ore" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri per 24 ore" }));
    await waitFor(() => expect(handler.mock.calls.filter(([b]) => (b as { action: string }).action === "list").length).toBeGreaterThanOrEqual(2)); // rilettura in volo
    expect(screen.getByRole("button", { name: "Aggiorna elenco" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Apri a tempo indeterminato" })).toBeDisabled();
    releaseReread();
    expect(await screen.findByText(/potrebbe completarsi in ritardo/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aggiorna elenco" })).toBeEnabled();
  });

  it("una rilettura che NON TERMINA non blocca l'interfaccia: dopo il limite di tempo i pulsanti si riattivano, lo stato confermato resta e compare l'errore", async () => {
    let wrote = false;
    const handler = vi.fn((body: unknown, init?: RequestInit) => {
      const b = body as { action: string };
      if (b.action === "set_open") { wrote = true; return { ok: true, settings: OPEN_INF }; }
      if (wrote) return new Promise((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new DOMException("Aborted", "AbortError")))); // non risponde mai
      return { requests: [], settings: CLOSED, settings_status: "ok" };
    });
    mockFetch({ "admin-stats": () => stats, "admin-access": handler });
    render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} accessTimeoutMs={60} />);
    const user = userEvent.setup();
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Apri a tempo indeterminato" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri a tempo indeterminato" }));
    expect(await screen.findByRole("status")).toHaveTextContent("ACCESSO APERTO A TUTTI"); // confermato dalla scrittura
    expect(await screen.findByRole("alert")).toHaveTextContent("non ha risposto in tempo");
    await waitFor(() => expect(screen.getByRole("button", { name: "Chiudi ora" })).toBeEnabled()); // sbloccata
    expect(screen.getByRole("button", { name: "Aggiorna elenco" })).toBeEnabled();
  });

  it("una lettura della sessione di Auth che finisce DOPO la scadenza non fa partire alcuna richiesta tardiva (rilettura dopo una scrittura)", async () => {
    let wrote = false;
    const handler = vi.fn((body: unknown) => {
      const b = body as { action: string };
      if (b.action === "set_open") { wrote = true; return { ok: true, settings: OPEN_INF }; }
      return { requests: [], settings: wrote ? OPEN_INF : CLOSED, settings_status: "ok" };
    });
    mockFetch({ "admin-stats": () => stats, "admin-access": handler });
    render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} accessTimeoutMs={60} />);
    const user = userEvent.setup();
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Apri a tempo indeterminato" }));
    const original = fake.client.auth.getSession.getMockImplementation()!;
    let releaseAuth!: () => void;
    const authGate = new Promise<void>((r) => (releaseAuth = r));
    let n = 0;
    // 1ª chiamata dopo il clic = scrittura (normale); 2ª = rilettura: Auth resta in attesa finché non la rilasciamo noi
    fake.client.auth.getSession.mockImplementation((...a: []) => (++n === 2 ? authGate.then(() => original(...a)) : original(...a)));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri a tempo indeterminato" }));
    expect(await screen.findByRole("status")).toHaveTextContent("ACCESSO APERTO A TUTTI");
    expect(await screen.findByRole("alert")).toHaveTextContent("non ha risposto in tempo");
    await waitFor(() => expect(screen.getByRole("button", { name: "Chiudi ora" })).toBeEnabled());
    const listCalls = () => handler.mock.calls.filter(([b]) => (b as { action: string }).action === "list").length;
    const before = listCalls();
    releaseAuth(); // Auth risponde in ritardo: la richiesta è ormai scaduta e NON deve partire
    await new Promise((r) => setTimeout(r, 120));
    expect(listCalls()).toBe(before);
    fake.client.auth.getSession.mockImplementation(original);
  });

  it("una scrittura (set_open) scaduta mentre si aspetta Auth non viene mai inviata, nemmeno se Auth risponde dopo", async () => {
    const handler = vi.fn((_body?: unknown) => ({ requests: [], settings: CLOSED, settings_status: "ok" }));
    mockFetch({ "admin-stats": () => stats, "admin-access": handler });
    render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} accessTimeoutMs={60} />);
    const user = userEvent.setup();
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Apri per 24 ore" }));
    const original = fake.client.auth.getSession.getMockImplementation()!;
    let releaseAuth!: () => void;
    const authGate = new Promise<void>((r) => (releaseAuth = r));
    let n = 0;
    fake.client.auth.getSession.mockImplementation((...a: []) => (++n === 1 ? authGate.then(() => original(...a)) : original(...a))); // la scrittura aspetta Auth
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri per 24 ore" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("non ha risposto in tempo");
    releaseAuth();
    await new Promise((r) => setTimeout(r, 120));
    expect(handler.mock.calls.some(([b]) => (b as { action: string }).action === "set_open")).toBe(false); // nessuna scrittura tardiva
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Apri per 24 ore" })).toBeEnabled());
    fake.client.auth.getSession.mockImplementation(original);
  });

  it("scrittura INVIATA, timeout, rilettura «spento», poi commit TARDIVO sul server: lo stato è dichiarato incerto e dopo l'assestamento diventa quello vero", async () => {
    let committed = false;
    const handler = vi.fn((body: unknown) => {
      const b = body as { action: string };
      if (b.action === "set_open") return new Promise((res) => setTimeout(() => { committed = true; res({ ok: true, settings: OPEN_INF }); }, 200)); // il server ci mette di più del limite del client
      return { requests: [], settings: committed ? OPEN_INF : CLOSED, settings_status: "ok" };
    });
    mockFetch({ "admin-stats": () => stats, "admin-access": handler });
    render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} accessTimeoutMs={60} accessSettleMs={400} />);
    const user = userEvent.setup();
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Apri a tempo indeterminato" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri a tempo indeterminato" }));
    // dopo il timeout la rilettura dice «spento», ma NON si mostra come verità
    expect(await screen.findByText(/potrebbe completarsi in ritardo/)).toBeInTheDocument();
    expect(committed).toBe(false);
    expect(screen.queryByText("Accesso aperto a tutti: spento")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apri per 24 ore" })).not.toBeInTheDocument();
    // il commit tardivo arriva; la riverifica automatica lo mostra
    expect(await screen.findByRole("status", undefined, { timeout: 3000 })).toHaveTextContent("ACCESSO APERTO A TUTTI");
    expect(screen.queryByText(/potrebbe completarsi in ritardo/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Accessi.*APERTO/ })).toBeInTheDocument();
  });

  it("scrittura inviata, timeout e il commit NON arriva: dopo l'assestamento si torna allo stato verificato «spento»", async () => {
    const handler = vi.fn((body: unknown, init?: RequestInit) => {
      const b = body as { action: string };
      if (b.action === "set_open") return new Promise((_r, rej) => init?.signal?.addEventListener("abort", () => rej(new DOMException("Aborted", "AbortError"))));
      return { requests: [], settings: CLOSED, settings_status: "ok" };
    });
    mockFetch({ "admin-stats": () => stats, "admin-access": handler });
    render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} accessTimeoutMs={60} accessSettleMs={150} />);
    const user = userEvent.setup();
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Apri per 24 ore" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri per 24 ore" }));
    expect(await screen.findByText(/potrebbe completarsi in ritardo/)).toBeInTheDocument();
    expect(await screen.findByText("Accesso aperto a tutti: spento", undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.queryByText(/potrebbe completarsi in ritardo/)).not.toBeInTheDocument();
  });

  it("un errore RISPOSTO dal server (es. 500) non è incerto: nessun assestamento, stato riletto subito", async () => {
    const { user } = setup(CLOSED, { failSetOpen: true });
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Apri per 24 ore" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri per 24 ore" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Operazione non riuscita");
    expect(screen.queryByText(/potrebbe completarsi in ritardo/)).not.toBeInTheDocument();
    expect(screen.getByText("Accesso aperto a tutti: spento")).toBeInTheDocument();
  });

  it("ogni operazione porta la REVISIONE che l'admin ha visto; dopo una scrittura riuscita la successiva usa quella nuova", async () => {
    const { handler, user } = setup(CLOSED); // revisione 3
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Apri per 24 ore" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri per 24 ore" }));
    await user.click(await screen.findByRole("button", { name: "Chiudi ora" })); // la prima ha portato la revisione a 4
    await screen.findByText("Accesso aperto a tutti: spento");
    const revs = calls(handler).filter((c) => c.action === "set_open").map((c) => c.expected_revision);
    expect(revs).toEqual([3, 4]);
  });

  it("senza uno stato verificato (nessuna revisione) l'interfaccia non permette di scrivere", async () => {
    const { handler, user } = setup(null); // migrazione assente: niente pulsanti
    await openTab(user);
    await screen.findByText(/non è disponibile su questo server/);
    expect(screen.queryByRole("button", { name: /Apri per 24 ore|Chiudi ora/ })).not.toBeInTheDocument();
    expect(calls(handler).some((c) => c.action === "set_open")).toBe(false);
  });

  it("operazione RIFIUTATA dal database perché lo stato è cambiato (applied=false): lo dice, non cambia nulla e mostra lo stato attuale", async () => {
    let otherAdminOpened = false;
    const handler = vi.fn((body: unknown) => {
      const b = body as { action: string };
      if (b.action === "set_open") { otherAdminOpened = true; return { ok: true, applied: false, settings: { ...OPEN_INF, revision: 9 } }; } // un altro admin ha riaperto dopo che avevamo letto «spento»
      return { requests: [], settings: otherAdminOpened ? { ...OPEN_INF, revision: 9 } : CLOSED, settings_status: "ok" };
    });
    mockFetch({ "admin-stats": () => stats, "admin-access": handler });
    render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} />);
    const user = userEvent.setup();
    await openTab(user);
    await user.click(await screen.findByRole("button", { name: "Apri per 24 ore" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri per 24 ore" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("è cambiato nel frattempo");
    expect(screen.getByRole("status")).toHaveTextContent("ACCESSO APERTO A TUTTI"); // lo stato mostrato è quello attuale
    expect(screen.queryByText(/potrebbe completarsi in ritardo/)).not.toBeInTheDocument(); // un conflitto non è incertezza
  });

  it("errori 502/503/504 (gateway) sono INCERTI come un timeout; un 403/409 del server NO", async () => {
    for (const [status, uncertain] of [[502, true], [503, true], [504, true], [403, false], [409, false]] as const) {
      const handler = vi.fn((body: unknown) => ((body as { action: string }).action === "set_open" ? jsonResponse({ error: "x" }, status) : { requests: [], settings: CLOSED, settings_status: "ok" }));
      mockFetch({ "admin-stats": () => stats, "admin-access": handler });
      const { unmount } = render(<AdminPage onBack={vi.fn()} supabaseUrl={FAKE_SUPABASE_URL} accessSettleMs={60_000} />);
      const user = userEvent.setup();
      await openTab(user);
      await user.click(await screen.findByRole("button", { name: "Apri per 24 ore" }));
      await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Apri per 24 ore" }));
      await screen.findByRole("alert");
      expect(!!screen.queryByText(/potrebbe completarsi in ritardo/)).toBe(uncertain);
      unmount();
    }
  });
});
