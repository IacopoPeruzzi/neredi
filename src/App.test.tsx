import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/components/documents/PdfPreview", () => ({ PdfPreview: () => <div data-testid="pdf-preview" /> }));
vi.mock("@/components/wiki/WikiForceGraph", () => ({ default: () => null }));

import App from "./App";
import { fake, mockFetch, type QueryCall } from "./test/fakeSupabase";
import { ADMIN_EMAIL } from "./config/constants";

const profile = (email: string) => ({
  id: "user-1",
  email,
  display_name: "Anna Verdi",
  role: "fisioterapista",
  gemini_mode: null,
  gender: null,
  invite_code: "didi2026",
  created_at: "2025-01-01T00:00:00Z",
  updated_at: "2025-01-01T00:00:00Z",
});

function backend(email = "anna@test.it") {
  fake.session = { access_token: "t", user: { id: "user-1", email } };
  fake.respond = (c: QueryCall) => {
    if (c.table === "access_requests" && c.op === "select") return { data: { approved: true, rejected_at: null } };
    if (c.table === "rpc:access_status") return { data: { approved: true, rejected: false } };
    if (c.table === "profiles" && c.op === "select") return { data: profile(email) };
    if (c.table === "patients" && c.op === "select") return { data: [{ id: "p1", patient_name: "Mario Rossi", anonymizer_patient_id: "PZ-001" }] };
    return undefined;
  };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("App — percorsi principali (smoke)", () => {
  it("senza sessione: schermata di accesso", async () => {
    fake.session = null;
    render(<App />);
    expect(await screen.findByRole("button", { name: "Continua con Google" })).toBeInTheDocument();
  });

  it("con sessione: home coi pazienti dell'utente, niente pulsante Admin per un fisioterapista qualunque", async () => {
    backend();
    render(<App />);
    expect(await screen.findByText("Mario Rossi")).toBeInTheDocument();
    expect(screen.getByText(/Ciao, Anna Verdi/)).toBeInTheDocument();
    expect(screen.queryByTitle("Dashboard Admin")).not.toBeInTheDocument();
    expect(fake.queries.find((q) => q.table === "patients")!.filters).toContainEqual(["eq", "user_id", "user-1"]);
  });

  it("l'admin vede il pulsante e la dashboard si apre caricando le statistiche", async () => {
    backend(ADMIN_EMAIL);
    const statsFn = vi.fn((_b?: unknown) => ({ summary: { totalMoneySpent: 0, totalCalls: 0, successfulCalls: 0, failedCalls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, registeredUsersCount: 1 }, modelStats: [], users: [] }));
    mockFetch({ "admin-stats": statsFn });
    render(<App />);
    await userEvent.setup().click(await screen.findByTitle("Dashboard Admin"));
    expect(await screen.findByText("Pannello Amministrazione")).toBeInTheDocument();
    expect(statsFn).toHaveBeenCalledTimes(1);
  });

  it("nuovo paziente → paziente creato → fase di caricamento; un .docx viene rifiutato con un messaggio", async () => {
    backend();
    render(<App />);
    const user = userEvent.setup();
    await screen.findByText("Mario Rossi");
    await user.click(screen.getAllByRole("button", { name: /Nuovo paziente/ })[0]);
    await user.type(screen.getByPlaceholderText("Mario Rossi"), "Anna Bianchi");
    await user.click(screen.getByRole("button", { name: /Continua/ }));

    expect(await screen.findByText("Trascina qui i documenti")).toBeInTheDocument();
    expect(fake.queries.find((q) => q.table === "patients" && q.op === "insert")!.payload).toMatchObject({ patient_name: "Anna Bianchi", user_id: "user-1" });

    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await userEvent.setup({ applyAccept: false }).upload(input, new File(["x"], "Lettera.docx"));
    expect(await screen.findByText(/I file Office non sono supportati/)).toBeInTheDocument();
    expect(screen.queryByText("Lettera.docx")).not.toBeInTheDocument();
  });

  it("logout: si torna alla schermata di accesso", async () => {
    backend();
    render(<App />);
    const user = userEvent.setup();
    await screen.findByText("Mario Rossi");
    await user.click(screen.getByTitle("Esci"));
    await waitFor(() => expect(fake.client.auth.signOut).toHaveBeenCalled());
    expect(await screen.findByRole("button", { name: "Continua con Google" })).toBeInTheDocument();
  });
});
