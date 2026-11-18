import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthGate } from "./AuthGate";
import { useAuth } from "@/hooks/useAuth";
import { fake } from "@/test/fakeSupabase";

// Gli hook veri sul Supabase finto: si testa il componente come lo usa App.tsx.
function Harness() {
  const auth = useAuth();
  return <AuthGate auth={auth} />;
}

beforeEach(() => {
  fake.session = null;
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

const setup = async () => {
  const user = userEvent.setup();
  render(<Harness />);
  await waitFor(() => expect(fake.client.auth.getSession).toHaveBeenCalled());
  return user;
};

describe("AuthGate — solo Google (T7.10)", () => {
  it("l'unica azione è «Continua con Google»: nessun campo email/password/codice, nessun tab, nessun recupero", async () => {
    await setup();
    expect(screen.getByRole("button", { name: "Continua con Google" })).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(document.querySelectorAll("input")).toHaveLength(0);
    expect(screen.queryByText(/password/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/codice invito/i)).not.toBeInTheDocument();
  });

  it("il clic avvia l'OAuth Google, senza codice invito né localStorage", async () => {
    const user = await setup();
    await user.click(screen.getByRole("button", { name: "Continua con Google" }));
    expect(fake.client.auth.signInWithOAuth).toHaveBeenCalledWith(expect.objectContaining({ provider: "google" }));
    expect(localStorage.getItem("didi_pending_invite_code")).toBeNull();
    expect(fake.client.auth.signInWithPassword).not.toHaveBeenCalled();
    expect(fake.client.auth.signUp).not.toHaveBeenCalled();
  });

  it("OAuth fallito: messaggio d'errore mostrato", async () => {
    fake.client.auth.signInWithOAuth.mockResolvedValue({ data: {}, error: { message: "x" } } as never);
    const user = await setup();
    await user.click(screen.getByRole("button", { name: "Continua con Google" }));
    expect(await screen.findByText(/Accesso con Google annullato o non riuscito/)).toBeInTheDocument();
  });
});
