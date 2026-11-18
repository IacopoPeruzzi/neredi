import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ClinicalRecordPage } from "./ClinicalRecordPage";
import { emptyClinicalRecord, setField, setRows } from "@/lib/clinicalRecord/schema";

function setup(over: Partial<React.ComponentProps<typeof ClinicalRecordPage>> = {}) {
  const props: React.ComponentProps<typeof ClinicalRecordPage> = {
    patientName: "Rossi", record: emptyClinicalRecord(), status: "idle", loaded: true,
    onField: vi.fn(), onAddRow: vi.fn(), onUpdateRow: vi.fn(), onRemoveRow: vi.fn(), ...over,
  };
  render(<ClinicalRecordPage {...props} />);
  return { user: userEvent.setup(), ...props };
}

describe("ClinicalRecordPage", () => {
  it("mostra le cinque sezioni e parte dall'anagrafica; i contatti sono marcati «non inviato all'AI»", () => {
    setup();
    const nav = screen.getByRole("navigation", { name: /Sezioni della cartella/ });
    for (const t of ["Anagrafica", "Anamnesi recente", "Anamnesi remota", "Esame fisico", "Diagnosi, prognosi e piano"]) {
      expect(within(nav).getByRole("button", { name: new RegExp(t) })).toBeInTheDocument();
    }
    expect(screen.getByLabelText(/Telefono/)).toBeInTheDocument();
    expect(screen.getAllByText(/non inviato all'AI/).length).toBe(3);
  });

  it("scrive nel campo giusto della sezione giusta", async () => {
    const { user, onField } = setup();
    await user.type(screen.getByLabelText("Occupazione"), "a");
    expect(onField).toHaveBeenCalledWith("anagrafica", "occupazione", "a");
  });

  it("intensità 0-10 e andamento: si seleziona e si deseleziona toccando di nuovo", async () => {
    const { user, onField } = setup({ record: setField(emptyClinicalRecord(), "anamnesiRecente", "intensita", "7") });
    await user.click(within(screen.getByRole("navigation")).getByRole("button", { name: /Anamnesi recente/ }));
    await user.click(screen.getByRole("button", { name: "7" }));
    expect(onField).toHaveBeenCalledWith("anamnesiRecente", "intensita", ""); // già 7 → deseleziona
    await user.click(screen.getByRole("button", { name: "Costante" }));
    expect(onField).toHaveBeenCalledWith("anamnesiRecente", "andamento", "Costante");
  });

  it("esame fisico: tabelle con aggiunta, modifica e rimozione di righe", async () => {
    const rec = setRows(emptyClinicalRecord(), "movimentiAttivi", [{ movimento: "abduzione" }]);
    const { user, onAddRow, onUpdateRow, onRemoveRow } = setup({ record: rec });
    await user.click(within(screen.getByRole("navigation")).getByRole("button", { name: /Esame fisico/ }));
    await user.click(screen.getAllByRole("button", { name: /Aggiungi riga/ })[0]);
    expect(onAddRow).toHaveBeenCalledWith("movimentiAttivi");
    await user.type(screen.getByLabelText(/movimenti attivi.*Dolore \(riga 1\)/), "7");
    expect(onUpdateRow).toHaveBeenCalledWith("movimentiAttivi", 0, "dolore", "7");
    await user.click(screen.getByRole("button", { name: /Rimuovi riga 1: .*movimenti attivi/ }));
    expect(onRemoveRow).toHaveBeenCalledWith("movimentiAttivi", 0);
  });

  it("finché la cartella non è caricata i campi sono disattivati; lo stato di salvataggio si annuncia", () => {
    setup({ loaded: false, status: "loading" });
    expect(screen.getByLabelText("Occupazione")).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(/Carico la cartella/);
  });

  it("indicatore di compilazione nella navigazione", () => {
    setup({ record: setField(emptyClinicalRecord(), "anagrafica", "occupazione", "idraulico") });
    expect(within(screen.getByRole("navigation")).getByRole("button", { name: /Anagrafica/ })).toHaveTextContent("1");
  });
});
