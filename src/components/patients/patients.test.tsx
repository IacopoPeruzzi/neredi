import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { PatientsHome } from "./PatientsHome";
import { NewPatientForm } from "./NewPatientForm";
import { PatientInfoModal } from "./PatientInfoModal";
import type { Patient, Session, SessionListItem } from "@/hooks/usePatientsAndSessions";

const patients: Patient[] = [
  { id: "p1", patient_name: "Mario Rossi", anonymizer_patient_id: "PZ-001" },
  { id: "p2", patient_name: "Anna Verdi", anonymizer_patient_id: "PAZ-2026-0042" },
];
const sessions: Session[] = [
  { id: "s1", patient_id: "p1", updated_at: "2026-03-01T10:00:00Z" },
  { id: "s2", patient_id: "p1", updated_at: "2026-05-20T10:00:00Z" },
  { id: "s3", patient_id: null as unknown as string },
];

function home(overrides: Partial<ComponentProps<typeof PatientsHome>> = {}) {
  const props = {
    patients,
    sessions,
    userName: "Dr. Bianchi",
    onSelectPatient: vi.fn(),
    onAddDocuments: vi.fn(),
    onOpenInfo: vi.fn(),
    onDeletePatient: vi.fn(),
    onNewPatient: vi.fn(),
    ...overrides,
  };
  render(<PatientsHome {...props} />);
  return { user: userEvent.setup(), ...props };
}
const card = (name: string) => screen.getByText(name).closest('[title="Apri scheda paziente"]') as HTMLElement;

describe("PatientsHome", () => {
  it("saluto, conteggio, iniziali, sessioni e data dell'ultima sessione", () => {
    home();
    expect(screen.getByText(/Ciao, Dr. Bianchi/)).toBeInTheDocument();
    expect(screen.getByText(/2 pazienti/)).toBeInTheDocument();
    const rossi = within(card("Mario Rossi"));
    expect(rossi.getByText("MR")).toBeInTheDocument();
    expect(rossi.getByText("2")).toBeInTheDocument();
    expect(rossi.getByText(/20 mag 2026/)).toBeInTheDocument();
    expect(within(card("Anna Verdi")).getByText("0")).toBeInTheDocument();
  });

  it("singolare con 1 («1 sessione», «1 paziente»), plurale con 0 o più di 1", () => {
    home({ patients: [patients[0]], sessions: [{ id: "s1", patient_id: "p1", updated_at: "2026-03-01T10:00:00Z" }] });
    expect(screen.getByText(/1 paziente\b(?!i)/)).toBeInTheDocument();
    expect(within(card("Mario Rossi")).getByText(/sessione$/)).toBeInTheDocument();
    expect(within(card("Mario Rossi")).queryByText(/sessioni$/)).not.toBeInTheDocument();
  });

  it("ricerca per nome o per ID, case-insensitive; nessun risultato", async () => {
    const { user } = home();
    const search = screen.getByPlaceholderText("Cerca paziente…");
    await user.type(search, "verdi");
    expect(screen.queryByText("Mario Rossi")).not.toBeInTheDocument();
    await user.clear(search);
    await user.type(search, "pz-001");
    expect(screen.getByText("Mario Rossi")).toBeInTheDocument();
    expect(screen.queryByText("Anna Verdi")).not.toBeInTheDocument();
    await user.clear(search);
    await user.type(search, "zzz");
    expect(screen.getByText("Nessun risultato.")).toBeInTheDocument();
  });

  it("click sulla scheda apre le info; i pulsanti non la aprono", async () => {
    const { user, onOpenInfo, onSelectPatient, onAddDocuments } = home();
    const c = within(card("Mario Rossi"));
    await user.click(c.getByRole("button", { name: /Chat/ }));
    await user.click(c.getByTitle("Aggiungi documento per questo paziente"));
    expect(onSelectPatient).toHaveBeenCalledWith(patients[0]);
    expect(onAddDocuments).toHaveBeenCalledWith(patients[0]);
    expect(onOpenInfo).not.toHaveBeenCalled();
    await user.click(screen.getByText("Mario Rossi"));
    expect(onOpenInfo).toHaveBeenCalledWith(patients[0]);
  });

  it("eliminazione: solo dopo conferma esplicita nella finestra", async () => {
    const { user, onDeletePatient, onOpenInfo } = home();
    const del = within(card("Mario Rossi")).getByTitle("Elimina definitivamente");
    await user.click(del);
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent('"Mario Rossi"');
    await user.click(within(dialog).getByRole("button", { name: "Annulla" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onDeletePatient).not.toHaveBeenCalled();
    await user.click(del);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onDeletePatient).not.toHaveBeenCalled();
    await user.click(del);
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Elimina" }));
    expect(onDeletePatient).toHaveBeenCalledWith("p1");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onOpenInfo).not.toHaveBeenCalled();
  });

  it("lista vuota: invito a creare il primo paziente", async () => {
    const { user, onNewPatient } = home({ patients: [] });
    expect(screen.getByText("Nessun paziente.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Nuovo paziente/ }));
    expect(onNewPatient).toHaveBeenCalled();
  });
});

describe("NewPatientForm", () => {
  it("il nome è obbligatorio; invia nome e codice ripuliti dagli spazi", async () => {
    const onSubmit = vi.fn(async () => true);
    render(<NewPatientForm onSubmit={onSubmit} onCancel={vi.fn()} />);
    const user = userEvent.setup();
    const go = screen.getByRole("button", { name: /Continua/ });
    expect(go).toBeDisabled();
    await user.type(screen.getByPlaceholderText("Mario Rossi"), "  Anna Verdi ");
    await user.type(screen.getByPlaceholderText("es. PAZ-2026-0042"), " PZ-9 ");
    await user.click(go);
    expect(onSubmit).toHaveBeenCalledWith("Anna Verdi", "PZ-9", {});
    expect(screen.getByRole("button", { name: "Creazione…" })).toBeDisabled();
  });

  it("invio fallito: il pulsante torna utilizzabile; Invio nel campo invia il form", async () => {
    const onSubmit = vi.fn(async () => false);
    render(<NewPatientForm onSubmit={onSubmit} onCancel={vi.fn()} />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText("Mario Rossi"), "Anna{Enter}");
    expect(onSubmit).toHaveBeenCalledWith("Anna", "", {});
    expect(await screen.findByRole("button", { name: /Continua/ })).toBeEnabled();
  });

  it("anagrafica: i dati facoltativi arrivano a onSubmit; i contatti sono marcati «non inviato all'AI»", async () => {
    const onSubmit = vi.fn(async () => true);
    render(<NewPatientForm onSubmit={onSubmit} onCancel={vi.fn()} />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText("Mario Rossi"), "Anna Verdi");
    await user.type(screen.getByLabelText("Occupazione"), "idraulica");
    await user.type(screen.getByLabelText(/Telefono/), "333");
    expect(screen.getAllByText(/non inviato all'AI/).length).toBe(3);
    await user.click(screen.getByRole("button", { name: /Continua/ }));
    expect(onSubmit).toHaveBeenCalledWith("Anna Verdi", "", { occupazione: "idraulica", telefono: "333" });
  });

  it("annulla", async () => {
    const onCancel = vi.fn();
    render(<NewPatientForm onSubmit={vi.fn()} onCancel={onCancel} />);
    expect(screen.getByPlaceholderText("es. PAZ-2026-0042")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByTitle("Annulla"));
    expect(onCancel).toHaveBeenCalled();
  });
});

describe("PatientInfoModal", () => {
  const setup = () => {
    const props = { onClose: vi.fn(), onOpenChat: vi.fn(), onAddDocuments: vi.fn(), onUpdateId: vi.fn(async () => {}) };
    render(<PatientInfoModal patient={{ ...patients[0], first_name: "Mario", last_name: "Rossi" }} sessionCount={2} {...props} />);
    return { user: userEvent.setup(), ...props };
  };

  it("modifica dell'ID: Invio salva il valore ripulito", async () => {
    const { user, onUpdateId } = setup();
    await user.click(screen.getByTitle("Modifica ID"));
    const input = screen.getByDisplayValue("PZ-001");
    await user.clear(input);
    await user.type(input, " PZ-777 {Enter}");
    expect(onUpdateId).toHaveBeenCalledWith("p1", "PZ-777");
    expect(await screen.findByTitle("Modifica ID")).toBeInTheDocument();
  });

  it("Esc annulla; valore vuoto o invariato non salva", async () => {
    const { user, onUpdateId } = setup();
    await user.click(screen.getByTitle("Modifica ID"));
    await user.type(screen.getByDisplayValue("PZ-001"), "X{Escape}");
    expect(screen.getByText("PZ-001")).toBeInTheDocument();
    await user.click(screen.getByTitle("Modifica ID"));
    await user.clear(screen.getByDisplayValue("PZ-001"));
    await user.click(screen.getByTitle("Salva"));
    expect(onUpdateId).not.toHaveBeenCalled();
  });

  it("azioni e chiusura (sfondo sì, riquadro no)", async () => {
    const { user, onOpenChat, onAddDocuments, onClose } = setup();
    await user.click(screen.getByRole("button", { name: /Apri chat/ }));
    await user.click(screen.getByRole("button", { name: /Aggiungi documenti/ }));
    expect(onOpenChat).toHaveBeenCalled();
    expect(onAddDocuments).toHaveBeenCalled();
    await user.click(screen.getByText("Sessioni"));
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByText("Mario Rossi", { selector: "h2" }).closest(".fixed")!);
    expect(onClose).toHaveBeenCalled();
  });
});

describe("PatientInfoModal — elenco delle sessioni", () => {
  const patient: Patient = { id: "p1", patient_name: "Mario Rossi", anonymizer_patient_id: "PZ-001" };
  const list: SessionListItem[] = [
    { id: "s2", session_name: "Copia del 15/10 11:42", created_at: "2026-10-15T09:42:00Z", updated_at: "2026-10-15T09:50:00Z" },
    { id: "s1", session_name: null, created_at: "2026-03-01T10:00:00Z", updated_at: "2026-03-02T10:00:00Z" },
  ];
  function modal(over: Partial<ComponentProps<typeof PatientInfoModal>> = {}) {
    const props = { patient, sessionCount: 2, onClose: vi.fn(), onOpenChat: vi.fn(), onAddDocuments: vi.fn(), onUpdateId: vi.fn(), onOpenSession: vi.fn(), sessions: list, currentSessionId: "s2", ...over };
    render(<PatientInfoModal {...props} />);
    return { user: userEvent.setup(), ...props };
  }

  it("mostra nome o data, «più recente» sulla prima riga e «aperta ora» sulla sessione corrente (il cui «Apri» è disattivato)", () => {
    modal();
    expect(screen.getByText("Elenco sessioni")).toBeInTheDocument();
    expect(screen.getByText("Copia del 15/10 11:42")).toBeInTheDocument();
    expect(screen.getByText(/Sessione del .*mar.*2026/)).toBeInTheDocument(); // senza nome: data di creazione
    expect(screen.getByText("più recente")).toBeInTheDocument();
    expect(screen.getByText("aperta ora")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apri Copia del 15/10 11:42" })).toBeDisabled();
  });

  it("«Apri» chiama onOpenSession con l'id di QUELLA sessione", async () => {
    const { user, onOpenSession } = modal();
    await user.click(screen.getByRole("button", { name: /^Apri Sessione del/ }));
    expect(onOpenSession).toHaveBeenCalledWith("s1");
  });

  it("una sola sessione: nessun elenco; in lettura e in errore lo dice; senza onOpenSession il componente è quello di prima", () => {
    modal({ sessions: [list[0]] });
    expect(screen.queryByText("Elenco sessioni")).not.toBeInTheDocument();
  });
  it("in lettura: «Carico le sessioni…»; lettura non riuscita: messaggio; senza onOpenSession nessun elenco", () => {
    const { unmount } = render(<PatientInfoModal patient={patient} sessionCount={2} sessions={null} onOpenSession={vi.fn()} onClose={vi.fn()} onOpenChat={vi.fn()} onAddDocuments={vi.fn()} onUpdateId={vi.fn()} />);
    expect(screen.getByText("Carico le sessioni…")).toBeInTheDocument();
    unmount();
    const r2 = render(<PatientInfoModal patient={patient} sessionCount={2} sessions={undefined} onOpenSession={vi.fn()} onClose={vi.fn()} onOpenChat={vi.fn()} onAddDocuments={vi.fn()} onUpdateId={vi.fn()} />);
    expect(screen.getByText(/Impossibile leggere l'elenco/)).toBeInTheDocument();
    r2.unmount();
    render(<PatientInfoModal patient={patient} sessionCount={2} onClose={vi.fn()} onOpenChat={vi.fn()} onAddDocuments={vi.fn()} onUpdateId={vi.fn()} />);
    expect(screen.queryByText("Elenco sessioni")).not.toBeInTheDocument();
    expect(screen.queryByText("Carico le sessioni…")).not.toBeInTheDocument();
  });

  it("oltre il tetto di 50 sessioni lo dice (conteggio «50+» e nota), senza fingere che l'elenco sia completo", () => {
    const many: SessionListItem[] = Array.from({ length: 50 }, (_, i) => ({ id: `s${i}`, session_name: `Sessione ${i}`, updated_at: "2026-03-02T10:00:00Z" }));
    modal({ sessions: many });
    expect(screen.getByText("50+")).toBeInTheDocument();
    expect(screen.getByText(/Sono mostrate le 50 più recenti/)).toBeInTheDocument();
  });
});
