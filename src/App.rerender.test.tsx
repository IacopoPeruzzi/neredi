// T8.3 — misura dei re-render: digitare nella chat non deve ri-renderizzare il workspace (Header è montato una volta per render di
// Workspace). Prima di T8.3 `input` stava in useChat, dentro Workspace: ogni tasto ri-renderizzava tutto l'albero
// (misura: 20 render di Header per 20 tasti; dopo: 0).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const renders = vi.hoisted(() => ({ header: 0 }));
vi.mock("@/components/shell/Header", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/components/shell/Header")>();
  return {
    ...original,
    Header: (props: Parameters<typeof original.Header>[0]) => {
      renders.header++;
      return original.Header(props);
    },
  };
});
vi.mock("@/components/documents/PdfPreview", () => ({ PdfPreview: () => null }));
vi.mock("@/components/wiki/WikiForceGraph", () => ({ default: () => null }));

import App from "./App";
import { fake, type QueryCall } from "./test/fakeSupabase";

const SESSION = {
  id: "s1",
  patient_id: "p1",
  patient_name: "Mario Rossi",
  session_name: null,
  messages: [{ role: "user", text: "Domanda" }, { role: "model", text: "Risposta" }],
  documents_data: [],
  files: [],
  feedback: null,
  anonymizer_patient_id: "PZ-001",
  anonymizer_first_name: "Mario",
  anonymizer_last_name: "Rossi",
};

beforeEach(() => {
  renders.header = 0;
  fake.session = { access_token: "t", user: { id: "u1", email: "anna@test.it" } };
  fake.respond = (c: QueryCall) => {
    if (c.table === "access_requests" && c.op === "select") return { data: { approved: true, rejected_at: null } };
    if (c.table === "rpc:access_status") return { data: { approved: true, rejected: false } };
    if (c.table === "profiles" && c.op === "select") {
      return { data: { id: "u1", email: "anna@test.it", display_name: "Anna", role: "fisioterapista", gemini_mode: null, gender: null, created_at: "2025-01-01T00:00:00Z", updated_at: "2025-01-01T00:00:00Z" } };
    }
    if (c.table === "patients" && c.op === "select") return { data: [{ id: "p1", patient_name: "Mario Rossi", anonymizer_patient_id: "PZ-001" }] };
    if (c.table === "sessions" && c.op === "select") return c.single ? { data: SESSION } : { data: [{ id: "s1", patient_id: "p1", updated_at: "2025-02-01T00:00:00Z" }] };
    return undefined;
  };
});

describe("re-render durante la digitazione in chat", () => {
  it("20 caratteri nel campo messaggio non ri-renderizzano il workspace", async () => {
    render(<App />);
    const user = userEvent.setup();
    const card = (await screen.findByText("Mario Rossi")).closest('[title="Apri scheda paziente"]') as HTMLElement;
    await user.click(within(card).getByRole("button", { name: /Chat/ }));
    expect(await screen.findByText("Risposta")).toBeInTheDocument();
    const field = screen.getByPlaceholderText(/Scrivi un messaggio/);
    const before = renders.header;
    await user.type(field, "x".repeat(20));
    console.info(`[T8.3] render di Header durante 20 tasti: ${renders.header - before}`);
    expect(field).toHaveValue("x".repeat(20));
    expect(renders.header - before).toBe(0);
  });
});
