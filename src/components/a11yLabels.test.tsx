// T9.2: i controlli di testo devono avere un nome accessibile (etichetta associata o aria-label).
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { NewPatientForm } from "@/components/patients/NewPatientForm";

describe("etichette dei campi (T9.2)", () => {
  it("NewPatientForm: i campi si trovano per etichetta", () => {
    render(<NewPatientForm onSubmit={async () => true} onCancel={() => {}} />);
    expect(screen.getByLabelText("Nome e cognome")).toBeTruthy();
    expect(screen.getByLabelText("ID paziente")).toBeTruthy();
  });
});
