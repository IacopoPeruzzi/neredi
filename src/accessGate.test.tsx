// T7.1: il workspace NON si monta finché l'accesso non è approvato (nessuna query su dati clinici).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/components/documents/PdfPreview", () => ({ PdfPreview: () => <div data-testid="pdf-preview" /> }));
vi.mock("@/components/wiki/WikiForceGraph", () => ({ default: () => null }));

import App from "./App";
import { fake, type QueryCall } from "./test/fakeSupabase";

let access: { data?: unknown; error?: { message: string } };

function backend() {
  fake.session = { access_token: "t", user: { id: "user-1", email: "anna@test.it" } };
  fake.respond = (c: QueryCall) => {
    if (c.table === "rpc:access_status") return access;
    if (c.table === "profiles" && c.op === "select")
      return { data: { id: "user-1", email: "anna@test.it", display_name: "Anna Verdi", role: "fisioterapista", gemini_mode: null, gender: null, invite_code: "didi2026", created_at: "2025-01-01T00:00:00Z", updated_at: "2025-01-01T00:00:00Z" } };
    if (c.table === "patients" && c.op === "select") return { data: [{ id: "p1", patient_name: "Mario Rossi", anonymizer_patient_id: "PZ-001" }] };
    return undefined;
  };
}
const clinicalQueries = () => fake.queries.filter((q) => q.table !== "profiles" && q.table !== "access_requests" && q.table !== "rpc:access_status");

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  backend();
});

describe("App — accesso in attesa", () => {
  it.each([
    ["in attesa (accesso chiuso)", { data: { approved: false, rejected: false } }, "Richiesta di accesso in attesa"],
    ["rifiutata (anche con accesso aperto)", { data: { approved: false, rejected: true } }, "Richiesta di accesso non approvata"],
    ["errore di lettura", { error: { message: "rete" } }, "Non riesco a verificare l'accesso"],
    ["risposta vuota o inattesa", { data: null }, "Non riesco a verificare l'accesso"],
  ])("%s: schermata d'attesa e nessun dato clinico richiesto", async (_n, a, title) => {
    access = a;
    render(<App />);
    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.getByText("anna@test.it")).toBeInTheDocument();
    expect(screen.queryByText("Mario Rossi")).not.toBeInTheDocument();
    expect(clinicalQueries()).toEqual([]);
  });

  it("approvato: si apre l'app coi pazienti", async () => {
    access = { data: { approved: true, rejected: false } };
    render(<App />);
    expect(await screen.findByText("Mario Rossi")).toBeInTheDocument();
  });

  it("accesso APERTO dal server: l'utente in attesa risulta approvato e l'app si apre (la riga di richiesta non è cambiata)", async () => {
    access = { data: { approved: true, rejected: false } }; // è ciò che access_status() restituisce con l'interruttore acceso
    render(<App />);
    expect(await screen.findByText("Mario Rossi")).toBeInTheDocument();
    expect(fake.queries.some((q) => q.table === "access_requests")).toBe(false); // niente più lettura diretta della propria riga
  });

  it("«Ricontrolla» dopo l'approvazione apre l'app", async () => {
    access = { data: { approved: false, rejected: false } };
    render(<App />);
    await screen.findByRole("heading", { name: "Richiesta di accesso in attesa" });
    expect(clinicalQueries()).toEqual([]);
    access = { data: { approved: true, rejected: false } };
    await userEvent.setup().click(screen.getByRole("button", { name: "Ricontrolla" }));
    expect(await screen.findByText("Mario Rossi")).toBeInTheDocument();
  });

  it("«Esci» chiude la sessione e torna al login", async () => {
    access = { data: { approved: false, rejected: false } };
    render(<App />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Esci" }));
    expect(await screen.findByRole("button", { name: "Continua con Google" })).toBeInTheDocument();
    await waitFor(() => expect(fake.session).toBeNull());
  });
});
