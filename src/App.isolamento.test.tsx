// Isolamento fra account, pazienti e sessioni (Fase 1 del piano, T1.1).
//
// SOLO TEST DI CARATTERIZZAZIONE: nessun comportamento dell'app è cambiato. I bug noti sono marcati
// `it.fails`: diventano rossi quando il difetto viene corretto e vanno allora convertiti in test normali.
//   F07  (CORRETTO da T1.2) logout → login di un altro account nello stesso tab: lo stato del workspace sopravviveva
//   F08  (CORRETTO da T1.3/T1.4) una analisi documentale in volo entrava nella sessione del paziente sbagliato (e veniva salvata)
//
// Ogni `it.fails` ha un test "di controllo" con lo stesso scenario SENZA il passo difettoso: dimostra
// che il banco di prova funziona, quindi che l'`it.fails` fallisce per il motivo giusto e non per un errore di setup.
import { MODEL_PDF_IMAGE_REANALYZE } from "./config/constants";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, act, within, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/components/documents/PdfPreview", () => ({ PdfPreview: () => <div data-testid="pdf-preview" /> }));
vi.mock("@/components/wiki/WikiForceGraph", () => ({ default: () => null }));

// L'hash del contenuto (SHA-256) può essere sospeso dai test per simulare la lettura lenta di un file grosso.
const hashGate = vi.hoisted(() => ({ wait: null as Promise<void> | null }));
vi.mock("@/lib/utils/hash", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/utils/hash")>();
  return {
    ...original,
    computeSHA256: async (file: File | Blob) => {
      if (hashGate.wait) await hashGate.wait;
      return original.computeSHA256(file);
    },
  };
});

// L'analisi PDF/OCR (AI a pagamento) è sempre finta: ogni test decide quando e cosa restituisce.
const analyze = vi.hoisted(() => ({ fn: vi.fn(), reread: vi.fn() }));
vi.mock("@/lib/pdf", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/pdf")>()),
  analyzeDocuments: (...args: unknown[]) => analyze.fn(...args),
  rereadPages: (...args: unknown[]) => analyze.reread(...args),
}));

// Timeout di attesa della coda di scrittura ridotto (30 s in produzione) per poter provare la riapertura con scrittura bloccata.
vi.mock("@/lib/utils/writeQueue", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/utils/writeQueue")>();
  return { ...original, createWriteQueue: (_ms?: number, onIdle?: (key: string) => void) => original.createWriteQueue(2500, onIdle) };
});

import JSZip from "jszip";
import { geminiResponse, ragChunks } from "./test/llmFixtures";
import App from "./App";
import { fake, mockFetch, type QueryCall } from "./test/fakeSupabase";

type Uid = "user-a" | "user-b";
const USERS: Record<Uid, { email: string; name: string }> = {
  "user-a": { email: "anna@test.it", name: "Anna Verdi" },
  "user-b": { email: "bruno@test.it", name: "Bruno Neri" },
};
const PATIENTS: Record<Uid, Array<Record<string, string>>> = {
  "user-a": [
    { id: "p1", patient_name: "Mario Rossi", anonymizer_patient_id: "PZ-001" },
    { id: "p2", patient_name: "Luisa Gialli", anonymizer_patient_id: "PZ-002" },
  ],
  "user-b": [],
};

const A_SESSION = {
  id: "sess-a-1",
  patient_id: "p1",
  patient_name: "Mario Rossi",
  session_name: null,
  messages: [
    { role: "user", text: "Domanda riservata di A" },
    { role: "model", text: "Risposta riservata per A" },
  ],
  documents_data: [{ fileId: "f-a", fileName: "ReportA.pdf", summary: "s", data: [], isValidated: true }],
  files: [{ id: "f-a", name: "ReportA.pdf", mimeType: "application/pdf", data: "", previewUrl: "", driveFileId: "drive-a", status: "success" }],
  feedback: null,
  anonymizer_patient_id: "PZ-001",
  anonymizer_first_name: "Mario",
  anonymizer_last_name: "Rossi",
};

function signInAs(uid: Uid) {
  fake.session = { access_token: `token-${uid}`, user: { id: uid, email: USERS[uid].email } };
}

/** Backend finto che risponde in base all'utente della sessione corrente. */
function backend() {
  fake.respond = (c: QueryCall) => {
    const uid = fake.session?.user.id as Uid | undefined;
    if (!uid) return undefined;
    if (c.table === "access_requests" && c.op === "select") return { data: { approved: true, rejected_at: null } };
    if (c.table === "rpc:access_status") return { data: { approved: true, rejected: false } };
    if (c.table === "profiles" && c.op === "select") {
      return {
        data: {
          id: uid,
          email: USERS[uid].email,
          display_name: USERS[uid].name,
          role: "fisioterapista",
          gemini_mode: null,
          gender: null,
          invite_code: "didi2026",
          created_at: "2025-01-01T00:00:00Z",
          updated_at: "2025-01-01T00:00:00Z",
        },
      };
    }
    if (c.table === "patients" && c.op === "select") return { data: PATIENTS[uid] };
    // A ha già una conversazione su Mario Rossi: riaprirlo la ripristina (messaggi, documenti, file).
    if (c.table === "sessions" && c.op === "select" && uid === "user-a") {
      if (c.single) return { data: A_SESSION };
      const wantPatient = c.filters.find((f) => f[0] === "eq" && f[1] === "patient_id")?.[2];
      return { data: !wantPatient || wantPatient === "p1" ? [{ id: A_SESSION.id, patient_id: "p1", updated_at: "2025-02-01T00:00:00Z" }] : [] };
    }
    return undefined;
  };
}

/** Apre il paziente dalla home: il pulsante «Chat» della sua card (cliccare il nome apre solo la scheda info). */
async function openPatient(user: ReturnType<typeof userEvent.setup>, name: string) {
  const card = (await screen.findByText(name)).closest('[title="Apri scheda paziente"]') as HTMLElement;
  await user.click(within(card).getByRole("button", { name: /Chat/ }));
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  analyze.fn.mockReset();
  backend();
});

describe("F07 — logout e cambio di account nello stesso tab", () => {
  async function openPatientAsA() {
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup();
    await openPatient(user, "Mario Rossi");
    // La conversazione di A è stata ripristinata (messaggi riservati visibili).
    expect(await screen.findByText("Risposta riservata per A")).toBeInTheDocument();
    return user;
  }

  async function logoutThenLoginAsB(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByTitle("Esci"));
    expect(await screen.findByRole("button", { name: "Continua con Google" })).toBeInTheDocument();
    // Come il client vero: nuova sessione ed evento SIGNED_IN ai listener.
    await act(async () => {
      signInAs("user-b");
      fake.authListeners.forEach((cb) => cb("SIGNED_IN", fake.session));
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Continua con Google" })).not.toBeInTheDocument());
  }

  // Il workspace viene smontato al logout: le modifiche non ancora persistite dal debounce (2 s) vanno salvate PRIMA.
  describe("logout con una sessione aperta", () => {
    const updatesOfA = () => fake.queries.filter((q) => q.table === "sessions" && q.op === "update");
    /** Una modifica reale non ancora persistita dal debounce: una domanda con la sua risposta. */
    async function editSession(user: ReturnType<typeof userEvent.setup>) {
      mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": () => geminiResponse("Risposta nuova") });
      await user.type(screen.getByPlaceholderText(/Scrivi un messaggio/), "Domanda non salvata{Enter}");
      expect(await screen.findByText("Risposta nuova")).toBeInTheDocument();
    }

    it("senza modifiche non scrive nulla (revisione di sporco) ed esce", async () => {
      const user = await openPatientAsA();
      const before = updatesOfA().length;
      await user.click(screen.getByTitle("Esci"));
      expect(await screen.findByRole("button", { name: "Continua con Google" })).toBeInTheDocument();
      expect(updatesOfA().length).toBe(before);
    });

    it("salva lo snapshot della sessione PRIMA di chiamare signOut", async () => {
      const user = await openPatientAsA();
      await editSession(user);
      const order: number[] = [];
      const realSignOut = fake.client.auth.signOut;
      fake.client.auth.signOut = vi.fn(async () => {
        order.push(updatesOfA().length); // quanti salvataggi c'erano nel momento di signOut
        return realSignOut();
      });
      const before = updatesOfA().length;
      await user.click(screen.getByTitle("Esci"));
      expect(await screen.findByRole("button", { name: "Continua con Google" })).toBeInTheDocument();
      expect(order).toHaveLength(1);
      expect(order[0]).toBeGreaterThan(before);
      const saved = updatesOfA().at(-1)!;
      expect(saved.filters).toContainEqual(["eq", "id", "sess-a-1"]);
      const texts = (saved.payload as { messages: Array<{ text: string }> }).messages.map((m) => m.text);
      expect(texts).toContain("Risposta riservata per A");
      expect(texts).toContain("Risposta nuova");
      expect(Object.keys(saved.payload as object)).toEqual(["messages"]); // solo la colonna cambiata (T2.5)
    });

    it("se il salvataggio fallisce chiede conferma: «Annulla» resta dentro, «Conferma» esce", async () => {
      const user = await openPatientAsA();
      await editSession(user);
      const respond = fake.respond;
      fake.respond = (c) => (c.table === "sessions" && c.op === "update" ? { error: { message: "rete" } } : respond(c));
      await user.click(screen.getByTitle("Esci"));
      expect(await screen.findByText("Modifiche non salvate")).toBeInTheDocument();
      expect(fake.client.auth.signOut).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Annulla" }));
      expect(fake.client.auth.signOut).not.toHaveBeenCalled();
      expect(screen.getByText("Risposta riservata per A")).toBeInTheDocument();

      await user.click(screen.getByTitle("Esci"));
      await user.click(await screen.findByRole("button", { name: "Conferma" }));
      expect(await screen.findByRole("button", { name: "Continua con Google" })).toBeInTheDocument();
      expect(fake.client.auth.signOut).toHaveBeenCalledTimes(1);
    });
  });

  it("controllo: un account B che entra a freddo vede la propria home, senza pazienti", async () => {
    signInAs("user-b");
    render(<App />);
    expect(await screen.findByText(/Ciao, Bruno Neri/)).toBeInTheDocument();
    expect(screen.queryByText("Mario Rossi")).not.toBeInTheDocument();
  });

  it("controllo: A riapre Mario Rossi e ritrova la propria conversazione", async () => {
    await openPatientAsA();
    expect(screen.getByText("Domanda riservata di A")).toBeInTheDocument();
  });

  it("cambio di account senza passare dal logout (es. login in un'altra scheda): nessuno stato di A resta", async () => {
    await openPatientAsA();
    await act(async () => {
      signInAs("user-b");
      fake.authListeners.forEach((cb) => cb("SIGNED_IN", fake.session));
    });
    expect(await screen.findByText(/Ciao, Bruno Neri/)).toBeInTheDocument();
    expect(screen.queryByText("Risposta riservata per A")).not.toBeInTheDocument();
    expect(screen.queryByText("Mario Rossi")).not.toBeInTheDocument();
  });

  // Preparazione e passi di setup in un hook ordinario: un errore qui NON può essere scambiato per il bug atteso.
  describe("dopo logout di A e login di B", () => {
    beforeEach(async () => {
      const user = await openPatientAsA();
      await logoutThenLoginAsB(user);
    });

    // F07 (corretto da T1.2): il workspace vive sotto `key={user.id}`, quindi dopo logout → login B non resta
    // nulla di A: né il paziente, né la sessione, né i messaggi, né i documenti.
    it("B non vede paziente, messaggi né documenti di A", async () => {
      expect(await screen.findByText(/Ciao, Bruno Neri/)).toBeInTheDocument();
      expect(screen.queryByText("Trascina qui i documenti")).not.toBeInTheDocument();
      expect(screen.queryByText("Mario Rossi")).not.toBeInTheDocument();
      expect(screen.queryByText("Domanda riservata di A")).not.toBeInTheDocument();
      expect(screen.queryByText("Risposta riservata per A")).not.toBeInTheDocument();
      expect(screen.queryByText("ReportA.pdf")).not.toBeInTheDocument();
    });
  });
});

/** Archivio finto delle sessioni: ciò che si crea/salva si rilegge, come fa il database. `failLoad` simula un errore di lettura. */
function installSessionStore(seed: Array<Record<string, unknown> & { id: string }> = []) {
  const respond = fake.respond;
  let tick = 0;
  const stamp = () => `2025-03-01T00:00:${String(++tick).padStart(2, "0")}Z`;
  // Ogni riga ha un `updated_at` (come nel database): le scritture sono condizionate a quello che la scheda ha letto.
  const store = new Map<string, Record<string, unknown>>(seed.map((row) => [row.id, { updated_at: stamp(), ...row }]));
  // failLoad: la riapertura (lettura completa) fallisce. failAppend: la lettura mirata di UNA colonna (quella con cui si
  // scrive un risultato tardivo nella sessione di origine) fallisce.
  // holdAppend: tiene SOSPESA la lettura mirata finché la promise non si risolve (scrittura tardiva ancora in corso).
  // holdFirstUpdate: tiene sospesa la PROSSIMA scrittura "piena" (autosave/salvataggio di transizione) finché la promise
  // non si risolve; holdLoad: come sopra per la PROSSIMA lettura completa, ma restituisce lo snapshot di quando è partita
  // (cioè vecchio se nel frattempo qualcuno ha scritto).
  const control = {
    failLoad: false,
    failAppend: false,
    holdAppend: null as Promise<void> | null,
    holdFirstUpdate: null as Promise<void> | null,
    holdLoad: null as Promise<void> | null,
    holdInsert: null as Promise<void> | null,
  };
  fake.respond = (c) => {
    if (c.table !== "sessions") return respond(c);
    const idFilter = c.filters.find((f) => f[0] === "eq" && f[1] === "id")?.[2] as string | undefined;
    if (c.op === "insert") {
      const row = c.payload as { id: string };
      const put = () => {
        const updated_at = stamp();
        store.set(row.id, { ...row, updated_at });
        return { data: { updated_at } };
      };
      if (control.holdInsert) {
        const gate = control.holdInsert;
        control.holdInsert = null;
        return gate.then(put);
      }
      return put();
    }
    if (c.op === "update" && idFilter) {
      const apply = () => {
        const casFilter = c.filters.find((f) => f[0] === "eq" && f[1] === "updated_at");
        // Concorrenza ottimistica vera: se la riga è cambiata dopo la lettura, la scrittura condizionata non trova righe.
        if (casFilter && store.get(idFilter)?.updated_at !== casFilter[2]) return { data: [] };
        const updated_at = stamp();
        store.set(idFilter, { ...store.get(idFilter), ...(c.payload as object), updated_at });
        return { data: [{ id: idFilter, updated_at }] };
      };
      const isAppendWrite = c.columns === "id"; // la scrittura mirata di UNA colonna chiede solo `id`; il salvataggio pieno chiede `updated_at`
      if (!isAppendWrite && control.holdFirstUpdate) {
        const gate = control.holdFirstUpdate;
        control.holdFirstUpdate = null;
        return gate.then(apply);
      }
      return apply();
    }
    if (c.op === "select") {
      const isAppendRead = !!c.columns && /^(documents_data|messages), updated_at$/.test(c.columns);
      if (c.single && isAppendRead && control.holdAppend) return control.holdAppend.then(() => ({ data: store.get(idFilter ?? "") ?? null }));
      if (c.single && !isAppendRead && control.holdLoad) {
        const gate = control.holdLoad;
        control.holdLoad = null;
        const snapshot = { ...store.get(idFilter ?? "") }; // snapshot di QUANDO la lettura è partita
        return gate.then(() => ({ data: snapshot }));
      }
      if (c.single && ((isAppendRead && control.failAppend) || (!isAppendRead && control.failLoad))) return { error: { message: "lettura fallita" } };
      if (c.single) return { data: store.get(idFilter ?? "") ?? null };
      // Lista: come il database, applica il filtro per paziente, l'ordine per recency e il limite.
      const wantPatient = c.filters.find((f) => f[0] === "eq" && f[1] === "patient_id")?.[2];
      const limit = c.filters.find((f) => f[0] === "limit")?.[1] as number | undefined;
      const rows = [...store.values()]
        .filter((r) => !wantPatient || r.patient_id === wantPatient)
        .sort((a, b) => String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? "")));
      return { data: limit ? rows.slice(0, limit) : rows };
    }
    return undefined;
  };
  return Object.assign(control, { store });
}

const ANALYSIS = (fileId: string, fileName: string) => ({
  fileId,
  fileName,
  summary: "sintesi",
  data: [],
  isValidated: false,
  docType: { tipo: "fisioterapista", sottotipo: "referto", confidenza: 0.9 },
});
const sessionUpdates = () => fake.queries.filter((q) => q.table === "sessions" && q.op === "update");
const sessionIdOf = (q: QueryCall) => q.filters.find((f) => f[0] === "eq" && f[1] === "id")?.[2];
const docsOf = (q: QueryCall) => ((q.payload as { documents_data?: Array<{ fileName: string }> }).documents_data ?? []).map((d) => d.fileName);
const messagesOf = (q: QueryCall) => ((q.payload as { messages?: Array<{ text: string }> }).messages ?? []).map((m) => m.text);

/** Un'analisi finta per chiamata: resta in volo finché non si rilascia il suo cancello. */
function gatedAnalysis(summary = "sintesi") {
  const releases: Array<() => void> = [];
  type Opts = { onDocumentAnalyzed?: (r: unknown) => void; onFileStart?: (n: string, i: number, t: number) => void; onOcrProgress?: (n: string, d: number, t: number) => void };
  analyze.fn.mockImplementation(async (files: Array<{ id: string; name: string }>, _key: unknown, opts: Opts) => {
    const gate = new Promise<void>((resolve) => releases.push(resolve));
    await gate;
    opts.onFileStart?.(files[0].name, 1, 1); // l'avanzamento arriva DOPO il cambio di paziente, come nella realtà
    opts.onOcrProgress?.(files[0].name, 1, 3);
    const result = { ...ANALYSIS(files[0].id, files[0].name), summary };
    opts.onDocumentAnalyzed?.(result);
    return [result];
  });
  return {
    /** Fa terminare l'analisi numero `n` (0 = la prima avviata). */
    finish: (n = 0) => act(async () => releases[n]()),
    releaseAll: () => releases.forEach((release) => release()),
  };
}

function driveRoutes() {
  mockFetch({
    "drive-upload": () => ({ fileId: "drive-1", webViewLink: "https://drive.test/1" }),
    // Riaprendo una sessione l'anteprima riscarica l'originale da Drive: qui sono byte finti.
    "drive-download": () => new Response("%PDF-1.4 finto", { status: 200, headers: { "Content-Type": "application/pdf" } }),
  });
}

describe("F08 — analisi documentale in volo dopo il cambio di paziente", () => {
  // Gruppo senza conversazioni preesistenti: conta solo l'analisi in volo.
  let analysis: ReturnType<typeof gatedAnalysis>;
  let store: ReturnType<typeof installSessionStore>;
  beforeEach(() => {
    store = installSessionStore();
    driveRoutes();
    analysis = gatedAnalysis();
  });
  afterEach(() => {
    analysis.releaseAll(); // mai promise di analisi lasciate in sospeso, nemmeno se il setup fallisce
    vi.useRealTimers();
  });

  /** Apre Mario Rossi, carica "Referto.pdf" e avvia l'analisi: resta in volo finché non si chiama `finish()`. */
  async function startAnalysisForMario() {
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await screen.findByText("Trascina qui i documenti");
    const marioSessionId = (fake.queries.find((q) => q.table === "sessions" && q.op === "insert")!.payload as { id: string }).id;

    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["contenuto"], "Referto.pdf", { type: "application/pdf" }));
    await user.click(await screen.findByRole("button", { name: /Avvia analisi AI/ }));
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    return { user, marioSessionId };
  }

  it("controllo: senza cambiare paziente, l'analisi finita viene salvata nella sessione di Mario", async () => {
    const { marioSessionId } = await startAnalysisForMario();
    await analysis.finish();
    await waitFor(
      () => expect(sessionUpdates().some((u) => sessionIdOf(u) === marioSessionId && docsOf(u).includes("Referto.pdf"))).toBe(true),
      { timeout: 6000 },
    );
  }, 15000);

  // Preparazione in un hook ordinario: un errore di navigazione NON può essere scambiato per un comportamento errato.
  describe("con l'analisi di Mario in volo e Luisa già aperta", () => {
    let user: ReturnType<typeof userEvent.setup>;
    let marioSessionId: string;
    let luisaSessionId: string;
    const goHomeAndOpen = async (name: string) => {
      await user.click(screen.getByRole("button", { name: /Pazienti/ })); // home (flush della sessione corrente)
      await openPatient(user, name);
    };

    beforeEach(async () => {
      const started = await startAnalysisForMario();
      user = started.user;
      marioSessionId = started.marioSessionId;
      await goHomeAndOpen("Luisa Gialli");
      await screen.findByText("Trascina qui i documenti");
      const ids = fake.queries.filter((q) => q.table === "sessions" && q.op === "insert").map((q) => (q.payload as { id: string }).id);
      expect(ids).toHaveLength(2);
      luisaSessionId = ids.find((id) => id !== marioSessionId)!;
    }, 15000);

    // F08 (corretto da T1.4): `onDocumentAnalyzed` aggiungeva a `documentsData` corrente senza sapere a quale sessione
    // appartenesse: il documento di Mario finiva nello stato di Luisa e l'autosave lo scriveva nella SUA sessione.
    it("l'analisi di Mario finita dopo l'apertura di Luisa non viene salvata nella sessione di Luisa", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      await analysis.finish();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2500); // oltre il debounce dell'autosave (2 s), in modo deterministico
      });
      const leaked = sessionUpdates().filter((u) => sessionIdOf(u) === luisaSessionId && docsOf(u).includes("Referto.pdf"));
      expect(leaked).toEqual([]);
    }, 15000);

    it("l'analisi di Mario non blocca né sporca l'upload di Luisa", async () => {
      await user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["altro"], "Altro.pdf", { type: "application/pdf" }));
      expect(await screen.findByRole("button", { name: /Avvia analisi AI/ })).toBeEnabled();
    });

    it("con un'analisi di Luisa in corso, la fine di quella di Mario non ne spegne né ne sovrascrive l'avanzamento", async () => {
      await user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["altro"], "Altro.pdf", { type: "application/pdf" }));
      await user.click(await screen.findByRole("button", { name: /Avvia analisi AI/ }));
      await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(2));
      // Luisa è in fase di validazione con la propria analisi in corso (avanzamento suo, mostrato solo se isUploading).
      expect(await screen.findByText("Analisi documenti con AI...")).toBeInTheDocument();

      await analysis.finish(0); // finisce Mario: emette avanzamento OCR/«Analisi 1/1» e poi chiude il suo caricamento

      expect(screen.queryByText(/Analisi 1\/1|OCR Referto/)).not.toBeInTheDocument();
      expect(screen.getByText("Analisi documenti con AI...")).toBeInTheDocument(); // quella di Luisa è ancora in corso
    });

    it("riaprendo la sessione di Mario mentre la sua analisi gira ancora, l'indicatore di caricamento è acceso", async () => {
      await goHomeAndOpen("Mario Rossi");
      // L'analisi è ancora in volo: la sessione riaperta la mostra in corso (non spenta dal cambio sessione).
      expect(await screen.findByText("Analisi documenti con AI...")).toBeInTheDocument();
      await analysis.finish(); // e quando finisce arriva nella sessione, ora di nuovo quella aperta
      expect((await screen.findAllByText("Referto.pdf")).length).toBeGreaterThan(0);
    }, 15000);

    it("l'analisi finita mentre Luisa era aperta viene scritta SUBITO nella sessione di Mario, e solo lì", async () => {
      await analysis.finish();
      await waitFor(() => {
        const stored = store.store.get(marioSessionId) as { documents_data?: Array<{ fileName: string }> };
        expect(stored.documents_data?.map((d) => d.fileName)).toContain("Referto.pdf");
      });
      // Luisa è ancora aperta e nulla è stato scritto nella sua sessione.
      expect(sessionUpdates().filter((u) => sessionIdOf(u) === luisaSessionId && docsOf(u).includes("Referto.pdf"))).toEqual([]);
    }, 15000);

    it("riaprendo Mario dopo l'analisi in ritardo la trova (in validazione), senza altre scritture", async () => {
      await analysis.finish();
      await waitFor(() => expect((store.store.get(marioSessionId) as { documents_data?: unknown[] }).documents_data?.length).toBe(1));
      await goHomeAndOpen("Mario Rossi");
      expect((await screen.findAllByText("Referto.pdf")).length).toBeGreaterThan(0); // fase di validazione
    }, 15000);

    it("riaprendo Mario mentre la scrittura dell'analisi tardiva è ancora in corso, aspetta che finisca e mostra l'analisi", async () => {
      let releaseWrite!: () => void;
      store.holdAppend = new Promise<void>((resolve) => (releaseWrite = resolve));
      await analysis.finish(); // la scrittura nella sessione di Mario parte ma resta sospesa (rete lenta)
      await user.click(screen.getByRole("button", { name: /Pazienti/ }));
      await openPatient(user, "Mario Rossi"); // la riapertura deve aspettare quella scrittura, non leggere una sessione vecchia

      await act(async () => releaseWrite());
      expect(await screen.findByText(/0 \/ 1 validati/)).toBeInTheDocument(); // fase di validazione con l'analisi consegnata
    }, 15000);

    it("un'analisi che arriva MENTRE si riapre Mario (lettura in corso, snapshot vecchio) non va persa", async () => {
      let releaseLoad!: () => void;
      store.holdLoad = new Promise<void>((resolve) => (releaseLoad = resolve));
      await user.click(screen.getByRole("button", { name: /Pazienti/ }));
      await openPatient(user, "Mario Rossi"); // la lettura completa parte e resta sospesa (snapshot SENZA l'analisi)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });

      await analysis.finish(); // l'analisi arriva ora: la sessione è in riapertura → scrittura in coda
      await waitFor(() => expect((store.store.get(marioSessionId) as { documents_data?: unknown[] }).documents_data?.length).toBe(1));

      await act(async () => releaseLoad()); // la lettura vecchia termina: va rifatta, altrimenti ripristinerebbe lo stato senza l'analisi
      expect(await screen.findByText(/0 \/ 1 validati/)).toBeInTheDocument();
    }, 15000);

    it("un'analisi tardiva non sostituisce l'analisi già validata dall'utente nella sessione di origine", async () => {
      // Il fisioterapista aveva già validato (e corretto) questo documento nella sessione di Mario; la sua ri-analisi arriva in ritardo.
      const fileId = (analyze.fn.mock.calls[0][0] as Array<{ id: string }>)[0].id;
      store.store.set(marioSessionId, {
        ...store.store.get(marioSessionId),
        documents_data: [{ ...ANALYSIS(fileId, "Referto.pdf"), summary: "corretta dal fisioterapista", isValidated: true }],
      });
      await analysis.finish();
      await act(async () => {
        await new Promise((r) => setTimeout(r, 100));
      });
      await goHomeAndOpen("Mario Rossi");
      expect((await screen.findAllByText("Referto.pdf")).length).toBeGreaterThan(0);

      const saved = (store.store.get(marioSessionId) as { documents_data: Array<{ summary: string; isValidated: boolean }> }).documents_data;
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({ summary: "corretta dal fisioterapista", isValidated: true });
    }, 15000);

    it("se la scrittura nella sessione di origine fallisce l'analisi resta in memoria e viene riconsegnata (e salvata) alla riapertura", async () => {
      store.failAppend = true;
      await analysis.finish();
      await act(async () => {
        await new Promise((r) => setTimeout(r, 100));
      });
      const stored = store.store.get(marioSessionId) as { documents_data?: Array<{ fileName: string }> };
      expect((stored.documents_data ?? []).map((d) => d.fileName)).not.toContain("Referto.pdf"); // la scrittura è fallita

      store.failAppend = false;
      await goHomeAndOpen("Mario Rossi");
      expect((await screen.findAllByText("Referto.pdf")).length).toBeGreaterThan(0); // dal ripiego in memoria
      await waitFor(() => {
        const stored = store.store.get(marioSessionId) as { documents_data?: Array<{ fileName: string }> };
        expect(stored.documents_data?.map((d) => d.fileName)).toContain("Referto.pdf");
      });
    }, 15000);

    it("se la scrittura fallisce E la lettura alla riapertura fallisce, non si sovrascrive nulla e il ripiego resta per il prossimo tentativo", async () => {
      store.failAppend = true;
      await analysis.finish();
      await act(async () => {
        await new Promise((r) => setTimeout(r, 100));
      });
      await user.click(screen.getByRole("button", { name: /Pazienti/ }));
      const updatesBefore = sessionUpdates().length;

      store.failLoad = true;
      await openPatient(user, "Mario Rossi");
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });
      expect(sessionUpdates().slice(updatesBefore).filter((u) => sessionIdOf(u) === marioSessionId && docsOf(u).includes("Referto.pdf"))).toEqual([]);

      store.failLoad = false;
      store.failAppend = false;
      await user.click(screen.getByRole("button", { name: /Pazienti/ }));
      await openPatient(user, "Mario Rossi");
      expect((await screen.findAllByText("Referto.pdf")).length).toBeGreaterThan(0);
    }, 15000);
  });
});

describe("F08 — documenti aggiunti dalla chat", () => {
  afterEach(() => {
    hashGate.wait = null;
  });

  let analysis: ReturnType<typeof gatedAnalysis>;
  beforeEach(() => {
    installSessionStore([A_SESSION]); // Mario ha già una conversazione: riaprirlo porta in chat
    driveRoutes();
    analysis = gatedAnalysis();
  });
  afterEach(() => {
    analysis.releaseAll();
    vi.useRealTimers();
  });

  it("la nota «documento caricato» non finisce nella chat di un altro paziente se si cambia paziente durante l'analisi", async () => {
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    expect(await screen.findByText("Risposta riservata per A")).toBeInTheDocument(); // fase chat

    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"][multiple]')!, new File(["contenuto"], "Nuovo.pdf", { type: "application/pdf" }));
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    await openPatient(user, "Luisa Gialli");
    await screen.findByText("Trascina qui i documenti");
    const luisaSessionId = fake.queries.filter((q) => q.table === "sessions" && q.op === "insert").map((q) => (q.payload as { id: string }).id).at(-1)!;

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await analysis.finish();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    const leaked = sessionUpdates().filter((u) => sessionIdOf(u) === luisaSessionId && messagesOf(u).some((t) => t.includes("[SISTEMA]")));
    expect(leaked).toEqual([]);
  }, 15000);

  it("se si cambia paziente mentre il file viene letto, il file non entra nel nuovo paziente e l'analisi non parte", async () => {
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    expect(await screen.findByText("Risposta riservata per A")).toBeInTheDocument();

    let releaseHash!: () => void;
    hashGate.wait = new Promise<void>((resolve) => (releaseHash = resolve));
    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"][multiple]')!, new File(["grosso"], "Lento.pdf", { type: "application/pdf" }));

    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    await openPatient(user, "Luisa Gialli");
    await screen.findByText("Trascina qui i documenti");

    await act(async () => releaseHash()); // la lettura del file finisce ora, con Luisa aperta
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(analyze.fn).not.toHaveBeenCalled();
    expect(screen.queryByText("Lento.pdf")).not.toBeInTheDocument();
  }, 15000);
});

describe("F08 — risposta della chat arrivata dopo il cambio di paziente", () => {
  let releaseAi: (() => void) | undefined;
  let store: ReturnType<typeof installSessionStore>;
  beforeEach(() => {
    store = installSessionStore([A_SESSION]); // Mario ha già una conversazione: riaprirlo porta in chat
    const gate = new Promise<void>((resolve) => (releaseAi = resolve));
    mockFetch({
      "rag-search": () => ragChunks(),
      "ai-proxy": async () => {
        await gate; // la risposta arriva solo quando il test lo decide
        return geminiResponse("Risposta tardiva dell'AI");
      },
    });
  });
  afterEach(() => releaseAi?.());

  /** Apre Mario (chat ripristinata), invia una domanda e la lascia in volo. */
  async function askMarioAndLeaveItPending() {
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    expect(await screen.findByText("Risposta riservata per A")).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText(/Scrivi un messaggio/), "Domanda in volo{Enter}");
    await waitFor(() => expect(screen.getByText("Domanda in volo")).toBeInTheDocument());
    return user;
  }
  const storedMessages = () => ((store.store.get("sess-a-1") as { messages: Array<{ text: string }> }).messages ?? []).map((m) => m.text);

  it("cambiando paziente la risposta arriva nella sessione di MARIO (non va persa, non entra nella chat di Luisa)", async () => {
    const user = await askMarioAndLeaveItPending();
    await user.click(screen.getByRole("button", { name: /Pazienti/ })); // flush: salva anche la domanda in volo
    await openPatient(user, "Luisa Gialli");
    await screen.findByText("Trascina qui i documenti");
    const luisaSession = fake.queries.filter((q) => q.table === "sessions" && q.op === "insert").map((q) => (q.payload as { id: string }).id).at(-1)!;

    await act(async () => releaseAi!());
    await waitFor(() => expect(storedMessages()).toContain("Risposta tardiva dell'AI"));
    // L'ordine nella sessione di origine è: conversazione precedente, domanda, risposta.
    expect(storedMessages().slice(-2)).toEqual(["Domanda in volo", "Risposta tardiva dell'AI"]);
    // Luisa non ha ricevuto nulla.
    expect(sessionUpdates().filter((u) => sessionIdOf(u) === luisaSession && messagesOf(u).some((t) => t.includes("Risposta tardiva")))).toEqual([]);
    expect(screen.queryByText("Risposta tardiva dell'AI")).not.toBeInTheDocument();
  }, 15000);

  it("un autosave di Mario ancora in volo non cancella la risposta scritta dopo: le scritture sono in ordine", async () => {
    let releaseAutosave!: () => void;
    store.holdFirstUpdate = new Promise<void>((resolve) => (releaseAutosave = resolve)); // la prima scrittura piena resta sospesa
    const user = await askMarioAndLeaveItPending();
    // L'autosave (debounce 2 s) parte con la domanda e resta in volo.
    await waitFor(() => expect(sessionUpdates().some((u) => sessionIdOf(u) === "sess-a-1" && messagesOf(u).includes("Domanda in volo"))).toBe(true), { timeout: 5000 });

    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    // Il salvataggio è sospeso: l'uscita aspetta, scade e chiede conferma (T2.6). Si esce comunque.
    await user.click(await screen.findByRole("button", { name: "Conferma" }, { timeout: 6000 }));
    await openPatient(user, "Luisa Gialli");
    await screen.findByText("Trascina qui i documenti");
    await act(async () => releaseAi!()); // la risposta è pronta: la sua scrittura aspetta quelle già in coda per Mario
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(storedMessages()).not.toContain("Risposta tardiva dell'AI"); // ancora in coda dietro all'autosave sospeso

    await act(async () => releaseAutosave()); // l'autosave vecchio atterra per primo, poi il resto in ordine
    await waitFor(() => expect(storedMessages()).toContain("Risposta tardiva dell'AI"));
    expect(storedMessages().slice(-2)).toEqual(["Domanda in volo", "Risposta tardiva dell'AI"]);
  }, 20000);

  it("riapertura con una scrittura bloccata oltre il timeout: si interrompe con avviso, niente dati di un paziente nell'altro, nessuna modifica durante l'attesa", async () => {
    let releaseAutosave!: () => void;
    store.holdFirstUpdate = new Promise<void>((resolve) => (releaseAutosave = resolve));
    const user = await askMarioAndLeaveItPending();
    await waitFor(() => expect(sessionUpdates().some((u) => sessionIdOf(u) === "sess-a-1" && messagesOf(u).includes("Domanda in volo"))).toBe(true), { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    // Il salvataggio è sospeso: l'uscita aspetta, scade e chiede conferma (T2.6). Si esce comunque.
    await user.click(await screen.findByRole("button", { name: "Conferma" }, { timeout: 6000 }));
    await openPatient(user, "Luisa Gialli");
    await screen.findByText("Trascina qui i documenti");
    const writesBefore = sessionUpdates().length;
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));

    // Mario: la sua scrittura è ancora sospesa → la riapertura aspetta e poi si interrompe.
    await openPatient(user, "Mario Rossi");
    await waitFor(() => expect(document.querySelector('[aria-busy="true"][inert]')).not.toBeNull()); // durante l'attesa il workspace è inerte
    expect(await screen.findByText(/Salvataggio della sessione ancora in corso/, undefined, { timeout: 8000 })).toBeInTheDocument();
    expect(document.querySelector("[inert]")).toBeNull(); // dopo l'interruzione il workspace è di nuovo utilizzabile...
    expect(screen.getByRole("button", { name: /Pazienti/ })).toBeEnabled();
    expect(screen.queryByText("Risposta riservata per A")).not.toBeInTheDocument(); // niente ripristino parziale
    // Nessun contenuto di Luisa è stato scritto nella sessione di Mario (né viceversa) dopo l'interruzione.
    expect(sessionUpdates().slice(writesBefore).filter((u) => sessionIdOf(u) === "sess-a-1" && messagesOf(u).length === 0)).toEqual([]);
    await act(async () => releaseAutosave());
  }, 30000);

  it("T1.5 — lettura della sessione fallita: avviso, nessuno svuotamento della sessione, e riprovando si riapre normalmente", async () => {
    const user = await askMarioAndLeaveItPending();
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    const before = sessionUpdates().length;
    store.failLoad = true;
    await openPatient(user, "Mario Rossi");
    expect(await screen.findByText(/Impossibile aprire la sessione/)).toBeInTheDocument();
    expect(document.querySelector("[inert]")).toBeNull();
    // Nessuna scrittura ha svuotato la sessione di Mario.
    expect(sessionUpdates().slice(before).filter((u) => sessionIdOf(u) === "sess-a-1" && messagesOf(u).length === 0)).toEqual([]);

    store.failLoad = false;
    await openPatient(user, "Mario Rossi");
    expect(await screen.findByText("Risposta riservata per A")).toBeInTheDocument();

    // Dopo il fallimento e una riapertura riuscita la domanda fatta ora viene salvata dal debounce.
    await user.type(screen.getByPlaceholderText(/Scrivi un messaggio/), "Domanda dopo il fallimento{Enter}");
    await act(async () => releaseAi!());
    await waitFor(() => expect(storedMessages()).toContain("Domanda dopo il fallimento"), { timeout: 6000 });
  }, 30000);

  it("T1.5 — ultimo clic vince: la creazione della sessione di Luisa, completata dopo l'apertura di Mario, non tocca la chat di Mario", async () => {
    const user = await askMarioAndLeaveItPending();
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    let releaseInsert!: () => void;
    store.holdInsert = new Promise<void>((resolve) => (releaseInsert = resolve));
    await openPatient(user, "Luisa Gialli"); // la creazione resta sospesa
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    await openPatient(user, "Mario Rossi");
    expect(await screen.findByText("Risposta riservata per A")).toBeInTheDocument();

    await act(async () => releaseInsert());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(screen.getByText("Risposta riservata per A")).toBeInTheDocument(); // Mario resta aperto, con la sua chat
    expect(screen.queryByText("Trascina qui i documenti")).not.toBeInTheDocument();
  }, 20000);

  it("se la scrittura nella sessione di origine fallisce, la risposta non si perde: avviso e riconsegna alla riapertura (senza duplicati)", async () => {
    const user = await askMarioAndLeaveItPending();
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    await openPatient(user, "Luisa Gialli");
    await screen.findByText("Trascina qui i documenti");

    store.failAppend = true;
    await act(async () => releaseAi!());
    expect(await screen.findByText(/verrà aggiunta alla riapertura/)).toBeInTheDocument();
    expect(storedMessages()).not.toContain("Risposta tardiva dell'AI");

    // Uscire ora perderebbe la risposta tenuta solo in memoria: il logout chiede conferma.
    await user.click(screen.getByTitle("Esci"));
    expect(await screen.findByText("Risultati non salvati")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Annulla/ }));

    store.failAppend = false;
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    await openPatient(user, "Mario Rossi");
    expect(await screen.findByText("Risposta tardiva dell'AI")).toBeInTheDocument();
    await waitFor(() => expect(storedMessages().filter((t) => t === "Risposta tardiva dell'AI")).toHaveLength(1));
  }, 20000);

  it("la conversazione sostituita sul posto (import ZIP nella stessa sessione) non riceve la risposta della vecchia domanda", async () => {
    const user = await askMarioAndLeaveItPending();
    const zip = new JSZip();
    zip.file("session_data.json", JSON.stringify({ chatHistory: [{ role: "user", text: "Conversazione importata" }], documents: [] }));
    const zipFile = new File([await zip.generateAsync({ type: "uint8array" })], "sessione.zip", { type: "application/zip" });
    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"][accept=".zip"]')!, zipFile);
    expect(await screen.findByText("Conversazione importata")).toBeInTheDocument();

    await act(async () => releaseAi!());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(screen.queryByText("Risposta tardiva dell'AI")).not.toBeInTheDocument(); // niente contaminazione dell'import
  }, 15000);

  it("T4.6: import ZIP con una domanda in volo → l'import va in una NUOVA sessione e la risposta torna nella sessione di origine", async () => {
    const user = await askMarioAndLeaveItPending();
    const before = [...store.store.keys()];
    await importZipInto(user, "Conversazione importata");
    const created = [...store.store.keys()].filter((k) => !before.includes(k));
    expect(created).toHaveLength(1); // una sessione nuova per lo stesso paziente
    const importedSid = created[0];
    expect((store.store.get(importedSid) as { patient_id: string }).patient_id).toBe("p1");

    await act(async () => releaseAi!());
    await waitFor(() => expect(storedMessages()).toContain("Risposta tardiva dell'AI"), { timeout: 6000 }); // sessione di origine
    expect(screen.queryByText("Risposta tardiva dell'AI")).not.toBeInTheDocument(); // non nella chat importata aperta
    await waitFor(() => expect(((store.store.get(importedSid) as { messages: Array<{ text: string }> }).messages ?? []).map((m) => m.text)).toContain("Conversazione importata"), { timeout: 6000 });
    const importedTexts = ((store.store.get(importedSid) as { messages: Array<{ text: string }> }).messages ?? []).map((m) => m.text);
    expect(importedTexts).not.toContain("Risposta tardiva dell'AI");
    // La sessione originale conserva la sua conversazione: nessuna sovrascrittura.
    expect(storedMessages()).toContain("Risposta riservata per A");
    expect(storedMessages()).not.toContain("Conversazione importata");
  }, 40000);

  const importZipInto = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
    const zip = new JSZip();
    zip.file("session_data.json", JSON.stringify({ chatHistory: [{ role: "user", text }], documents: [] }));
    const zipFile = new File([await zip.generateAsync({ type: "uint8array" })], "sessione.zip", { type: "application/zip" });
    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"][accept=".zip"]')!, zipFile);
    expect(await screen.findByText(text)).toBeInTheDocument();
  };

  it("tornando a Mario prima che la risposta arrivi, la risposta compare nella sua chat riaperta", async () => {
    const user = await askMarioAndLeaveItPending();
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    await openPatient(user, "Mario Rossi"); // riaperta dal database: contiene la domanda ma non ancora la risposta
    expect(await screen.findByText("Domanda in volo")).toBeInTheDocument();

    await act(async () => releaseAi!());
    expect(await screen.findByText("Risposta tardiva dell'AI")).toBeInTheDocument();
  }, 15000);
});

// ─── T5.7 — «Rileggi pagine mancanti» ──────────────────────────────────────────────────────────────────────────────
describe("Rileggi pagine mancanti (T5.7)", () => {
  const REPORT = { pagesTotal: 4, textPages: 2, ocrPages: 1, failedPages: [2], skippedPages: [] as number[] };
  const DOC = { fileId: "f-old", fileName: "Vecchio.pdf", summary: "sintesi parziale", data: [], isValidated: false, docType: { tipo: "fisioterapista", sottotipo: "referto", confidenza: 0.9 }, extraction: REPORT };
  const SESSION = {
    id: "sess-m-1",
    patient_id: "p1",
    patient_name: "Mario Rossi",
    session_name: null,
    messages: [],
    documents_data: [DOC],
    files: [{ id: "f-old", name: "Vecchio.pdf", mimeType: "application/pdf", data: "", previewUrl: "", driveFileId: "drive-old", status: "success" }],
    feedback: null,
    anonymizer_patient_id: "PZ-001",
    anonymizer_first_name: "Mario",
    anonymizer_last_name: "Rossi",
  };
  const FULL_TEXT = "[Pagina 1]\nuno\n\n[Pagina 3]\ntre";
  let analysis: ReturnType<typeof gatedAnalysis>;
  let store: ReturnType<typeof installSessionStore>;

  beforeEach(() => {
    store = installSessionStore([SESSION]);
    analysis = gatedAnalysis("analisi dopo la rilettura");
    analyze.reread.mockReset();
    mockFetch({ "drive-download": () => new Response("%PDF-1.4 finto", { status: 200, headers: { "Content-Type": "application/pdf" } }) });
  });
  afterEach(() => analysis.releaseAll());

  function withCachedText(text: string | null) {
    const base = fake.respond;
    fake.respond = (c) => (c.table === "document_texts" && c.op === "select" ? { data: text === null ? null : { extracted_text: text } } : base(c));
  }
  async function open() {
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await user.click(await screen.findByRole("button", { name: /Validazione/ }));
    expect(await screen.findByText(/Pagine non lette: 2/)).toBeInTheDocument();
    return user;
  }

  it("rilegge solo le pagine mancanti, poi rifà l'analisi sul testo completato (senza altro OCR) e sostituisce il documento", async () => {
    withCachedText(FULL_TEXT);
    const merged = "[Pagina 1]\nuno\n\n[Pagina 2 (OCR)]\ndue\n\n[Pagina 3]\ntre";
    const extraction = { ...REPORT, ocrPages: 2, failedPages: [] as number[] };
    analyze.reread.mockResolvedValue({ text: merged, extraction });
    const user = await open();
    await user.click(screen.getByRole("button", { name: /Rileggi pagine mancanti/ }));
    await waitFor(() => expect(analyze.reread).toHaveBeenCalledTimes(1));
    expect(analyze.reread.mock.calls[0][1]).toEqual({ text: FULL_TEXT, extraction: REPORT });
    expect((analyze.reread.mock.calls[0][2] as { ocrModel?: string }).ocrModel).toBe(MODEL_PDF_IMAGE_REANALYZE); // «Rileggi pagine mancanti»: OCR col modello più capace
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    const opts = analyze.fn.mock.calls[0][2] as { getCachedText: () => Promise<string>; getCachedExtraction: () => unknown };
    expect(await opts.getCachedText()).toBe(merged); // l'analisi parte dal testo completato: nessun OCR del resto
    expect(opts.getCachedExtraction()).toEqual(extraction);
    await analysis.finish();
    expect(await screen.findByText("Pagine rilette: documento ri-analizzato.")).toBeInTheDocument();
    expect(fake.queries.some((q) => q.table === "document_texts" && q.op === "upsert")).toBe(true); // il testo completo è salvato in cache
  }, 15000);

  it("se nessuna pagina in più viene letta: avviso col motivo, niente nuova analisi", async () => {
    withCachedText(FULL_TEXT);
    analyze.reread.mockResolvedValue({ text: FULL_TEXT, extraction: REPORT, failure: "crediti AI esauriti" });
    const user = await open();
    await user.click(screen.getByRole("button", { name: /Rileggi pagine mancanti/ }));
    expect(await screen.findByText(/Nessuna pagina in più è stata letta \(crediti AI esauriti\)/)).toBeInTheDocument();
    expect(analyze.fn).not.toHaveBeenCalled();
  }, 15000);

  it("senza il testo completo in cache non si inventa nulla: invito a usare «Ri-analizza»", async () => {
    withCachedText(null);
    const user = await open();
    await user.click(screen.getByRole("button", { name: /Rileggi pagine mancanti/ }));
    expect(await screen.findByText(/Testo completo non disponibile/)).toBeInTheDocument();
    expect(analyze.reread).not.toHaveBeenCalled();
    expect(analyze.fn).not.toHaveBeenCalled();
  }, 15000);

  it("se si cambia paziente durante la rilettura, le pagine già lette non si perdono: testo salvato e analisi consegnata alla sessione di Mario", async () => {
    withCachedText(FULL_TEXT);
    let release!: () => void;
    const merged = "[Pagina 1]\nuno\n\n[Pagina 2 (OCR)]\ndue\n\n[Pagina 3]\ntre";
    analyze.reread.mockImplementation(() => new Promise((r) => (release = () => r({ text: merged, extraction: { ...REPORT, ocrPages: 2, failedPages: [] } }))));
    const user = await open();
    await user.click(screen.getByRole("button", { name: /Rileggi pagine mancanti/ }));
    await waitFor(() => expect(analyze.reread).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    await openPatient(user, "Luisa Gialli");
    await screen.findByText("Trascina qui i documenti");
    release(); // la rilettura finisce con Luisa aperta
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    await analysis.finish();
    await waitFor(() => expect((store.store.get("sess-m-1") as { documents_data: Array<{ summary: string }> }).documents_data[0].summary).toBe("analisi dopo la rilettura"));
    expect(fake.queries.some((q) => q.table === "document_texts" && q.op === "upsert")).toBe(true);
    expect(screen.queryByText("Pagine rilette: documento ri-analizzato.")).not.toBeInTheDocument(); // niente toast sulla schermata di Luisa
  }, 20000);

  it("immagine singola con trascrizione fallita: la rilettura parte anche senza testo in cache", async () => {
    store = installSessionStore([
      {
        ...SESSION,
        documents_data: [{ ...DOC, fileId: "f-img", fileName: "Foto.png", extraction: { pagesTotal: 1, textPages: 0, ocrPages: 0, failedPages: [1], skippedPages: [] } }],
        files: [{ id: "f-img", name: "Foto.png", mimeType: "image/png", data: "", previewUrl: "", driveFileId: "drive-img", status: "success" }],
      },
    ]);
    withCachedText(null);
    analyze.reread.mockResolvedValue({ text: "[Pagina 1 (OCR)]\ntrascritto", extraction: { pagesTotal: 1, textPages: 0, ocrPages: 1, failedPages: [], skippedPages: [] } });
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await user.click(await screen.findByRole("button", { name: /Validazione/ }));
    await user.click(await screen.findByRole("button", { name: /Rileggi pagine mancanti/ }));
    await waitFor(() => expect(analyze.reread).toHaveBeenCalledTimes(1));
    expect(analyze.reread.mock.calls[0][1].text).toBe("");
    expect(screen.queryByText(/Testo completo non disponibile/)).not.toBeInTheDocument();
  }, 20000);

  it("doppio clic: una sola rilettura", async () => {
    withCachedText(FULL_TEXT);
    let release!: () => void;
    analyze.reread.mockImplementation(() => new Promise((r) => (release = () => r({ text: FULL_TEXT, extraction: REPORT }))));
    const user = await open();
    const btn = screen.getByRole("button", { name: /Rileggi pagine mancanti/ });
    await user.click(btn);
    await user.click(btn);
    await waitFor(() => expect(analyze.reread).toHaveBeenCalledTimes(1));
    release();
  }, 15000);
});

// ─── T5.8 — finestra di conferma per i documenti lunghi ────────────────────────────────────────────────────────────
describe("Conferma per documenti lunghi (T5.8)", () => {
  const INFO = { fileName: "Cartella.pdf", totalPages: 60, ocrPages: 35, estimatedCalls: 44, firstPages: 20 };
  type Confirm = (i: typeof INFO) => Promise<boolean>;

  /** Carica un referto: la pipeline (finta) riceve la callback `confirmLongDocument` dell'app, che qui si invoca come farebbe il PDF. */
  async function startAndGetConfirm() {
    installSessionStore();
    driveRoutes();
    const analysis = gatedAnalysis("analisi");
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await screen.findByText("Trascina qui i documenti");
    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["contenuto"], "Referto.pdf", { type: "application/pdf" }));
    await user.click(await screen.findByRole("button", { name: /Avvia analisi AI/ }));
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    const opts = analyze.fn.mock.calls[0][2] as { confirmLongDocument: Confirm };
    return { user, analysis, ask: () => opts.confirmLongDocument(INFO) };
  }

  it("mostra i numeri e «Analizza tutto» risponde sì", async () => {
    const { user, analysis, ask } = await startAndGetConfirm();
    let answer: boolean | undefined;
    act(() => void ask().then((a) => (answer = a)));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("60 pagine");
    expect(dialog).toHaveTextContent("35 da leggere con OCR");
    expect(dialog).toHaveTextContent("circa 44 chiamate AI");
    await user.click(within(dialog).getByRole("button", { name: "Analizza tutto" }));
    await waitFor(() => expect(answer).toBe(true));
    analysis.releaseAll();
  }, 20000);

  it("due conferme insieme si accodano: una finestra alla volta, ognuna ha la sua risposta", async () => {
    const { user, analysis, ask } = await startAndGetConfirm();
    const answers: Array<boolean | undefined> = [undefined, undefined];
    act(() => {
      void ask().then((a) => (answers[0] = a));
      void ask().then((a) => (answers[1] = a));
    });
    const first = await screen.findByRole("alertdialog");
    await user.click(within(first).getByRole("button", { name: "Analizza tutto" }));
    await waitFor(() => expect(answers[0]).toBe(true));
    expect(answers[1]).toBeUndefined(); // la seconda non è stata sostituita né risolta per sbaglio
    const second = await screen.findByRole("alertdialog");
    await user.click(within(second).getByRole("button", { name: "Solo le prime 20 pagine" }));
    await waitFor(() => expect(answers[1]).toBe(false));
    analysis.releaseAll();
  }, 20000);

  it("se il workspace si chiude con la finestra aperta, l'attesa è annullata (non è una scelta dell'utente)", async () => {
    const { ask, analysis } = await startAndGetConfirm();
    let outcome = "";
    act(() => void ask().then(() => (outcome = "risolta"), (e: Error) => (outcome = e.message)));
    await screen.findByRole("alertdialog");
    cleanup(); // smonta l'app (logout / cambio account)
    await waitFor(() => expect(outcome).toMatch(/annullata/));
    analysis.releaseAll();
  }, 20000);

  it("«Solo le prime 20 pagine» e Esc rispondono no; il clic fuori non decide", async () => {
    const { user, analysis, ask } = await startAndGetConfirm();
    let answer: boolean | undefined;
    act(() => void ask().then((a) => (answer = a)));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(dialog.closest(".fixed")!); // fuori dalla finestra: non succede nulla
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(answer).toBeUndefined();
    await user.click(within(dialog).getByRole("button", { name: "Solo le prime 20 pagine" }));
    await waitFor(() => expect(answer).toBe(false));
    analysis.releaseAll();
  }, 20000);
});

// ─── «Ri-analizza» riusa il testo già letto ────────────────────────────────────────────────────────────────────────
/** Simula la chiusura/ricarica della scheda: vero se il browser verrebbe fermato con la richiesta di conferma (#12). */
function leavePrevented(): boolean {
  const e = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}

describe("Ri-analizza: riuso del testo già letto", () => {
  const TEXT = "[Pagina 1]\nuno\n\n[Pagina 2 (OCR)]\ndue";
  const base = { fileId: "f-old", fileName: "Vecchio.pdf", summary: "sintesi", data: [], isValidated: false, docType: { tipo: "fisioterapista", sottotipo: "referto", confidenza: 0.9 } };
  const session = (doc: Record<string, unknown>, file: Record<string, unknown> = { name: "Vecchio.pdf", mimeType: "application/pdf" }) => ({
    id: "sess-m-1", patient_id: "p1", patient_name: "Mario Rossi", session_name: null, messages: [], documents_data: [doc],
    files: [{ id: "f-old", data: "", previewUrl: "", driveFileId: "drive-old", status: "success", ...file }],
    feedback: null, anonymizer_patient_id: "PZ-001", anonymizer_first_name: "Mario", anonymizer_last_name: "Rossi",
  });
  let analysis: ReturnType<typeof gatedAnalysis>;
  const cache = (text: string | null) => {
    const prev = fake.respond;
    fake.respond = (c) => (c.table === "document_texts" && c.op === "select" ? { data: text === null ? null : { extracted_text: text } } : prev(c));
  };
  async function press(sessionRow: ReturnType<typeof session>, text: string | null, pick?: (user: ReturnType<typeof userEvent.setup>) => Promise<void>) {
    installSessionStore([sessionRow]);
    analysis = gatedAnalysis("nuova analisi");
    mockFetch({ "drive-download": () => new Response("%PDF-1.4 finto", { status: 200, headers: { "Content-Type": "application/pdf" } }) });
    cache(text);
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await user.click(await screen.findByRole("button", { name: /Validazione/ }));
    await user.click(await screen.findByTitle("Ri-analizza documento"));
    await pick?.(user);
    await user.click(await screen.findByRole("button", { name: "Conferma" })); // finestra «Ri-analizza»: scelta predefinita = dal testo
    return user;
  }
  afterEach(() => analysis?.releaseAll());
  const optsOf = () => analyze.fn.mock.calls[0][2] as { getCachedText?: () => Promise<string>; getCachedExtraction?: () => unknown; getImagePages?: (id: string) => "all" | number[] | undefined };
  const ocrDoc = { ...base, extraction: { pagesTotal: 2, textPages: 1, ocrPages: 1, failedPages: [], skippedPages: [] } };
  const pickAll = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("radio", { name: /tutte le pagine/ }));
  const pickSome = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole("radio", { name: /alcune pagine/ }));
    await user.click(screen.getByRole("checkbox", { name: "Pagina 2" }));
  };

  // T5.14 — «guardando le pagine»
  it("dal testo (predefinito): nessuna immagine richiesta", async () => {
    await press(session(ocrDoc), TEXT, async () => {});
    await screen.findByRole("alertdialog"); // le conferme sull'OCR restano quelle di oggi
    expect(analyze.fn).not.toHaveBeenCalled();
  }, 20000);

  it("«tutte le pagine» con testo in cache: riusa il testo (niente OCR, niente domande) e chiede le immagini di tutte", async () => {
    await press(session(ocrDoc), TEXT, pickAll);
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(await optsOf().getCachedText!()).toBe(TEXT);
    expect(optsOf().getImagePages!("f-old")).toBe("all");
  }, 20000);

  it("«alcune pagine»: arrivano solo le pagine scelte", async () => {
    await press(session(ocrDoc), TEXT, pickSome);
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    expect(optsOf().getImagePages!("f-old")).toEqual([2]);
  }, 20000);

  it("«tutte le pagine» senza testo in cache: prima la conferma «va riletto da capo», poi rilettura con le immagini", async () => {
    const user = await press(session(ocrDoc), null, pickAll);
    const dialog = await screen.findByRole("alertdialog");
    expect(analyze.fn).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Rileggi da capo" }));
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    expect(optsOf().getCachedText).toBeUndefined();
    expect(optsOf().getImagePages!("f-old")).toBe("all");
  }, 20000);

  it("annullando la finestra non parte nulla", async () => {
    installSessionStore([session(ocrDoc)]);
    analysis = gatedAnalysis("x");
    mockFetch({ "drive-download": () => new Response("%PDF-1.4 finto", { status: 200 }) });
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await user.click(await screen.findByRole("button", { name: /Validazione/ }));
    await user.click(await screen.findByTitle("Ri-analizza documento"));
    await user.click(await screen.findByRole("button", { name: "Annulla" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(analyze.fn).not.toHaveBeenCalled();
  }, 20000);

  it("testo in cache e nessuna pagina OCR: riparte subito dal testo già letto, senza chiedere nulla", async () => {
    await press(session({ ...base, extraction: { pagesTotal: 2, textPages: 2, ocrPages: 0, failedPages: [], skippedPages: [] } }), TEXT);
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(await optsOf().getCachedText!()).toBe(TEXT); // nessun OCR: l'analisi parte dal testo
    expect(optsOf().getCachedExtraction!()).toMatchObject({ pagesTotal: 2 });
  }, 20000);

  it("testo in cache con pagine OCR: «Riusa il testo» è la scelta consigliata e non rifà l'OCR", async () => {
    const user = await press(session({ ...base, extraction: { pagesTotal: 2, textPages: 1, ocrPages: 1, failedPages: [], skippedPages: [] } }), TEXT);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("rifà solo l'analisi");
    await user.click(within(dialog).getByRole("button", { name: "Riusa il testo" }));
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    expect(await optsOf().getCachedText!()).toBe(TEXT);
  }, 20000);

  it("«Ri-analizza» in corso: chiudere la scheda chiede conferma; a elaborazione finita non più (#12)", async () => {
    await press(session({ ...base, extraction: { pagesTotal: 2, textPages: 2, ocrPages: 0, failedPages: [], skippedPages: [] } }), TEXT);
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    expect(leavePrevented()).toBe(true);
    await act(async () => analysis.releaseAll());
    await waitFor(() => expect(leavePrevented()).toBe(false));
  }, 20000);

  // #32 — con una conversazione aperta e un documento non ancora validato: avviso in chat con scorciatoia, senza bloccare lo stepper.
  it("conversazione con un documento non validato: l'avviso compare e «Vai alla validazione» porta alla validazione (#32)", async () => {
    const row = { ...session({ ...base, extraction: { pagesTotal: 2, textPages: 2, ocrPages: 0, failedPages: [], skippedPages: [] } }), messages: [{ role: "user", text: "ciao" }, { role: "model", text: "salve" }] };
    installSessionStore([row]);
    mockFetch({ "drive-download": () => new Response("%PDF-1.4 finto", { status: 200 }) });
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    expect(await screen.findByText(/1 documento non ancora validato: per ora non viene usato nelle risposte/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Vai alla validazione" }));
    expect(await screen.findByText("Revisione parametri")).toBeInTheDocument();
  }, 20000);

  it("«Rileggi da capo (OCR)»: nuova lettura, senza cache", async () => {
    const user = await press(session({ ...base, extraction: { pagesTotal: 2, textPages: 1, ocrPages: 1, failedPages: [], skippedPages: [] } }), TEXT);
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Rileggi da capo (OCR)" }));
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    expect(optsOf().getCachedText).toBeUndefined();
    expect((optsOf() as { ocrModel?: string }).ocrModel).toBe(MODEL_PDF_IMAGE_REANALYZE); // riletture chieste dal fisioterapista: OCR col modello più capace
    expect((optsOf() as { nameMask?: { mask: (t: string) => string } | null }).nameMask?.mask("Mario Rossi")).toBe("[PAZIENTE_PZ-001]"); // anche la rilettura non invia il nome del paziente
  }, 20000);

  it("il clic fuori dalla finestra annulla (non decide al posto dell'utente e non lascia nulla in sospeso)", async () => {
    const user = await press(session({ ...base, extraction: { pagesTotal: 2, textPages: 1, ocrPages: 1, failedPages: [], skippedPages: [] } }), TEXT);
    const dialog = await screen.findByRole("alertdialog");
    await user.click(dialog.closest(".fixed")!);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(analyze.fn).not.toHaveBeenCalled();
    await user.click(screen.getByTitle("Ri-analizza documento")); // e si può riprovare subito: nessun blocco residuo
    await user.click(await screen.findByRole("button", { name: "Conferma" })); // finestra «Ri-analizza»: scelta predefinita = dal testo
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
  }, 20000);

  it("doppio clic mentre si legge la cache: una sola scelta, una sola finestra", async () => {
    installSessionStore([session({ ...base, extraction: { pagesTotal: 2, textPages: 1, ocrPages: 1, failedPages: [], skippedPages: [] } })]);
    analysis = gatedAnalysis("nuova analisi");
    mockFetch({ "drive-download": () => new Response("%PDF-1.4 finto", { status: 200 }) });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const prev = fake.respond;
    fake.respond = (c) => (c.table === "document_texts" && c.op === "select" ? gate.then(() => ({ data: { extracted_text: TEXT } })) : prev(c));
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await user.click(await screen.findByRole("button", { name: /Validazione/ }));
    await user.click(await screen.findByTitle("Ri-analizza documento"));
    await user.click(await screen.findByRole("button", { name: "Conferma" })); // finestra «Ri-analizza»: scelta predefinita = dal testo
    await user.click(screen.getByTitle("Ri-analizza documento"));
    await user.click(await screen.findByRole("button", { name: "Conferma" })); // finestra «Ri-analizza»: scelta predefinita = dal testo
    release();
    await screen.findByRole("alertdialog");
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Riusa il testo" }));
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(analyze.fn).toHaveBeenCalledTimes(1);
  }, 20000);

  it("se si cambia paziente mentre si legge la cache, la ri-analisi NON parte sotto un'altra sessione", async () => {
    installSessionStore([session({ ...base, extraction: { pagesTotal: 2, textPages: 2, ocrPages: 0, failedPages: [], skippedPages: [] } })]);
    analysis = gatedAnalysis("nuova analisi");
    mockFetch({ "drive-download": () => new Response("%PDF-1.4 finto", { status: 200 }) });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const prev = fake.respond;
    fake.respond = (c) => (c.table === "document_texts" && c.op === "select" ? gate.then(() => ({ data: { extracted_text: TEXT } })) : prev(c));
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await user.click(await screen.findByRole("button", { name: /Validazione/ }));
    await user.click(await screen.findByTitle("Ri-analizza documento"));
    await user.click(await screen.findByRole("button", { name: "Conferma" })); // finestra «Ri-analizza»: scelta predefinita = dal testo
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    await openPatient(user, "Luisa Gialli");
    await screen.findByText("Trascina qui i documenti");
    release(); // la cache arriva con Luisa aperta
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(analyze.fn).not.toHaveBeenCalled();
    expect(screen.queryByText("Ri-analisi in corso...")).not.toBeInTheDocument();
  }, 20000);

  it("Annulla o Esc: non parte nulla", async () => {
    const user = await press(session({ ...base, extraction: { pagesTotal: 2, textPages: 1, ocrPages: 1, failedPages: [], skippedPages: [] } }), TEXT);
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Annulla" }));
    await user.click(screen.getByTitle("Ri-analizza documento"));
    await user.click(await screen.findByRole("button", { name: "Conferma" })); // finestra «Ri-analizza»: scelta predefinita = dal testo
    await screen.findByRole("alertdialog");
    await user.keyboard("{Escape}");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(analyze.fn).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  }, 20000);

  it("senza testo in cache (PDF): conferma prima di rileggere da capo; Annulla non fa nulla", async () => {
    const user = await press(session({ ...base }), null);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("non è più disponibile");
    await user.click(within(dialog).getByRole("button", { name: "Annulla" }));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(analyze.fn).not.toHaveBeenCalled();
  }, 20000);

  it("file di testo senza cache: si rilegge senza chiedere (non costa nulla)", async () => {
    await press(session({ ...base, fileName: "Esami.csv" }, { name: "Esami.csv", mimeType: "text/csv" }), null);
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  }, 20000);
});

// ─── reanalyzeDocument ────────────────────────────────────────────────────────────────────────────────────────────
describe("reanalyzeDocument", () => {
  const OLD_DOC = { fileId: "f-old", fileName: "Vecchio.pdf", summary: "sintesi originale", data: [], isValidated: false, docType: { tipo: "fisioterapista", sottotipo: "referto", confidenza: 0.9 } };
  const MARIO_WITH_DOC = {
    id: "sess-m-1",
    patient_id: "p1",
    patient_name: "Mario Rossi",
    session_name: null,
    messages: [],
    documents_data: [OLD_DOC],
    // Byte non persistiti (il file è su Drive): la ri-analisi deve riscaricarli.
    files: [{ id: "f-old", name: "Vecchio.pdf", mimeType: "application/pdf", data: "", previewUrl: "", driveFileId: "drive-old", status: "success" }],
    feedback: null,
    anonymizer_patient_id: "PZ-001",
    anonymizer_first_name: "Mario",
    anonymizer_last_name: "Rossi",
  };

  let analysis: ReturnType<typeof gatedAnalysis>;
  let store: ReturnType<typeof installSessionStore>;
  let releaseDownload: (() => void) | undefined;
  beforeEach(() => {
    store = installSessionStore([MARIO_WITH_DOC]);
    analysis = gatedAnalysis("ri-analisi nuova");
    const downloadGate = new Promise<void>((resolve) => (releaseDownload = resolve));
    mockFetch({
      "drive-download": async () => {
        await downloadGate; // il download dell'originale da Drive può essere lento
        return new Response("%PDF-1.4 finto", { status: 200, headers: { "Content-Type": "application/pdf" } });
      },
    });
  });
  afterEach(() => {
    releaseDownload?.();
    analysis.releaseAll();
  });

  /** Apre Mario, va in validazione e preme «Ri-analizza»; il download da Drive resta sospeso finché non si rilascia. */
  async function startReanalysis() {
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await user.click(await screen.findByRole("button", { name: /Validazione/ }));
    await user.click(await screen.findByTitle("Ri-analizza documento"));
    await user.click(await screen.findByRole("button", { name: "Conferma" })); // finestra «Ri-analizza»: scelta predefinita = dal testo
    // Il testo già letto non è in cache: rileggere da capo richiede conferma.
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Rileggi da capo" }));
    expect(await screen.findByText("Recupero documento da Drive…")).toBeInTheDocument();
    return user;
  }
  const storedDocs = () => (store.store.get("sess-m-1") as { documents_data: Array<{ summary: string; isValidated: boolean }> }).documents_data;

  it("caso normale: scarica l'originale, ri-analizza e sostituisce l'analisi", async () => {
    await startReanalysis();
    await act(async () => releaseDownload!());
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    // La pipeline riceve i byte riscaricati da Drive (il file in sessione ne era privo).
    expect((analyze.fn.mock.calls[0][0] as Array<{ data: string }>)[0].data).not.toBe("");
    await analysis.finish();
    expect(await screen.findByText("Documento ri-analizzato.")).toBeInTheDocument();
  }, 15000);

  it("se si cambia paziente durante il download da Drive, la ri-analisi non parte e non tocca Luisa", async () => {
    const user = await startReanalysis();
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    await openPatient(user, "Luisa Gialli");
    await screen.findByText("Trascina qui i documenti");

    await act(async () => releaseDownload!()); // il download finisce ora, con Luisa aperta
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(analyze.fn).not.toHaveBeenCalled();
    expect(screen.queryByText("Ri-analisi in corso...")).not.toBeInTheDocument();
    expect(screen.queryByText("Vecchio.pdf")).not.toBeInTheDocument();
  }, 15000);

  it("se si cambia paziente durante l'analisi, il risultato va nella sessione di Mario e Luisa non lo vede", async () => {
    const user = await startReanalysis();
    await act(async () => releaseDownload!());
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    await openPatient(user, "Luisa Gialli");
    await screen.findByText("Trascina qui i documenti");

    await analysis.finish();
    await waitFor(() => expect(storedDocs()[0].summary).toBe("ri-analisi nuova")); // scritto nella sessione di Mario
    expect(screen.queryByText("Documento ri-analizzato.")).not.toBeInTheDocument(); // nessun toast sulla schermata di Luisa
    expect(screen.queryByText("Vecchio.pdf")).not.toBeInTheDocument();
  }, 15000);

  it("una ri-analisi tardiva non sostituisce un'analisi che nel frattempo è stata validata nella sessione di origine", async () => {
    const user = await startReanalysis();
    await act(async () => releaseDownload!());
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    await openPatient(user, "Luisa Gialli");
    await screen.findByText("Trascina qui i documenti");

    store.store.set("sess-m-1", { ...store.store.get("sess-m-1"), documents_data: [{ ...OLD_DOC, summary: "corretta dal fisioterapista", isValidated: true }] });
    await analysis.finish();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(storedDocs()[0]).toMatchObject({ summary: "corretta dal fisioterapista", isValidated: true });
  }, 15000);
});

// ─── T1.7 — ripristino di una sessione esistente: in che fase si riapre ───────────────────────────────────────────
describe("Ripristino sessione (T1.7)", () => {
  async function reopen(session: Record<string, unknown> & { id: string }) {
    installSessionStore([session]);
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup();
    await openPatient(user, "Mario Rossi");
    return user;
  }

  it("con messaggi → riprende la chat (fase reasoning), con la conversazione e i documenti ripristinati", async () => {
    await reopen(A_SESSION);
    expect(await screen.findByText("Risposta riservata per A")).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Scrivi un messaggio/)).toBeInTheDocument();
  });

  it("con soli documenti (nessun messaggio) → riparte dall'upload documenti, con i documenti già presenti", async () => {
    await reopen({ ...A_SESSION, messages: [] });
    expect(await screen.findByText("Trascina qui i documenti")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Scrivi un messaggio/)).not.toBeInTheDocument();
    expect((await screen.findAllByText("ReportA.pdf")).length).toBeGreaterThan(0);
  });

  it("C-1: il primo messaggio dopo il ripristino non segna come «aggiunti ora» i documenti già presenti", async () => {
    const bodies: Array<{ contents: Array<{ parts: Array<{ text: string }> }> }> = [];
    mockFetch({
      "rag-search": () => ragChunks(),
      "ai-proxy": (body: unknown) => {
        bodies.push(body as (typeof bodies)[number]);
        return geminiResponse("ok");
      },
    });
    const user = await reopen(A_SESSION);
    expect(await screen.findByText("Risposta riservata per A")).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText(/Scrivi un messaggio/), "Riprendo{Enter}");
    await waitFor(() => expect(bodies.length).toBeGreaterThan(0));
    const sent = bodies[0].contents.flatMap((c) => c.parts.map((p) => p.text)).join("\n");
    expect(sent).toContain("ReportA.pdf"); // il documento validato è nel contesto...
    expect(sent).not.toContain("aggiuntoInConversazione"); // ...ma non come aggiunta in corso
  });

  it("sessione vuota (né messaggi né documenti) → upload", async () => {
    await reopen({ ...A_SESSION, messages: [], documents_data: [], files: [] });
    expect(await screen.findByText("Trascina qui i documenti")).toBeInTheDocument();
    expect(screen.queryByText("ReportA.pdf")).not.toBeInTheDocument();
  });
});

// ─── T2.1 — autosave: scrivere solo quando c'è una modifica reale (F09) ───────────────────────────────────────────
describe("Autosave (F09)", () => {
  let store: ReturnType<typeof installSessionStore>;
  beforeEach(() => {
    store = installSessionStore([A_SESSION]);
    // Latenza di rete realistica sulle scritture: senza, React fonde `isSaving` true→false in un solo render e il difetto non si vede.
    const respond = fake.respond;
    fake.respond = (c) => {
      const out = respond(c);
      return c.table === "sessions" && c.op === "update" ? new Promise((r) => setTimeout(() => r(out), 60)) : out;
    };
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": () => geminiResponse("Risposta nuova") });
  });
  const fullWrites = () => sessionUpdates().filter((u) => sessionIdOf(u) === "sess-a-1" && messagesOf(u).length > 0);
  const sleep = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

  async function openAndAsk() {
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    expect(await screen.findByText("Risposta riservata per A")).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText(/Scrivi un messaggio/), "Una domanda{Enter}");
    expect(await screen.findByText("Risposta nuova")).toBeInTheDocument();
    return user;
  }

  it("controllo: una modifica reale produce un salvataggio dopo il debounce", async () => {
    await openAndAsk();
    await waitFor(() => expect(fullWrites().length).toBeGreaterThanOrEqual(1), { timeout: 5000 });
  }, 20000);

  // F09 (corretto da T2.2–T2.4): salvare cambiava `isSaving`, che ricreava `patientsAndSessions` → `saveCurrentSession` →
  // l'effetto dell'autosave ripartiva e risalvava lo stesso stato ogni 2 s, a vita.
  it("F09: sessione aperta e inattiva → dopo il primo salvataggio non ne seguono altri", async () => {
    await openAndAsk();
    await waitFor(() => expect(fullWrites().length).toBeGreaterThanOrEqual(1), { timeout: 5000 });
    const afterFirst = fullWrites().length;
    await sleep(6500); // più di tre intervalli di debounce, senza alcuna modifica
    expect(fullWrites().length).toBe(afterFirst);
  }, 30000);

  it("T2.3/T2.4: una modifica durante un salvataggio in volo non ne avvia un secondo in parallelo; dopo il primo parte uno con lo stato più recente", async () => {
    let releaseFirst!: () => void;
    store.holdFirstUpdate = new Promise<void>((resolve) => (releaseFirst = resolve));
    const user = await openAndAsk(); // «Una domanda» + risposta
    await waitFor(() => expect(fullWrites().length).toBe(1), { timeout: 5000 }); // il primo salvataggio è in volo (sospeso)
    await user.type(screen.getByPlaceholderText(/Scrivi un messaggio/), "Seconda domanda{Enter}");
    await waitFor(() => expect(screen.getAllByText("Risposta nuova")).toHaveLength(2));
    await sleep(2600); // il debounce scade: il secondo salvataggio si accoda, NON parte
    expect(fullWrites().length).toBe(1);

    await act(async () => releaseFirst());
    await waitFor(() => expect(fullWrites().length).toBe(2), { timeout: 5000 });
    const stored = ((store.store.get("sess-a-1") as { messages: Array<{ text: string }> }).messages ?? []).map((m) => m.text);
    expect(stored).toContain("Seconda domanda"); // vince lo stato più recente
    await sleep(2600);
    expect(fullWrites().length).toBe(2); // e poi tutto tace
  }, 40000);

  it("T4.6: l'import crea una nuova sessione, salvata dall'autosave; la sessione aperta resta intatta", async () => {
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    expect(await screen.findByText("Risposta riservata per A")).toBeInTheDocument();
    const before = [...store.store.keys()];
    const zip = new JSZip();
    zip.file("session_data.json", JSON.stringify({ chatHistory: [{ role: "user", text: "Conversazione importata" }], documents: [] }));
    const zipFile = new File([await zip.generateAsync({ type: "uint8array" })], "sessione.zip", { type: "application/zip" });
    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"][accept=".zip"]')!, zipFile);
    expect(await screen.findByText("Conversazione importata")).toBeInTheDocument();
    const created = () => [...store.store.keys()].filter((k) => !before.includes(k));
    await waitFor(() => expect(created()).toHaveLength(1), { timeout: 5000 });
    await waitFor(() => expect(storedTexts(created()[0])).toContain("Conversazione importata"), { timeout: 6000 });
    expect(storedTexts("sess-a-1")).toEqual(["Domanda riservata di A", "Risposta riservata per A"]); // intatta
  }, 30000);

  it("T4.6: ZIP non valido o troppo grande → avviso leggibile e nessuna sessione nuova", async () => {
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    expect(await screen.findByText("Risposta riservata per A")).toBeInTheDocument();
    const before = store.store.size;
    const zip = new JSZip();
    zip.file("altro.txt", "x"); // manca session_data.json
    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"][accept=".zip"]')!, new File([await zip.generateAsync({ type: "uint8array" })], "s.zip", { type: "application/zip" }));
    expect(await screen.findByText(/session_data\.json non trovato/)).toBeInTheDocument();
    expect(store.store.size).toBe(before);
    expect(screen.getByText("Risposta riservata per A")).toBeInTheDocument();
  }, 30000);

  it("una sessione nuova lasciata vuota non scrive nulla all'uscita (nessun flush inutile)", async () => {
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Luisa Gialli"); // nessuna sessione: ne viene creata una
    await screen.findByText("Trascina qui i documenti");
    const before = sessionUpdates().length;
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    await sleep(300);
    expect(sessionUpdates().length).toBe(before);
  }, 20000);

  // ─── T2.6 — stato di salvataggio visibile e uscita con conferma ─────────────────────────────────────────────────
  /** Fa fallire (o no) le scritture sulle sessioni. */
  function failSessionWrites() {
    const control = { fail: true };
    const respond = fake.respond;
    fake.respond = (c) => (control.fail && c.table === "sessions" && c.op === "update" ? { error: { message: "rete" } } : respond(c));
    return control;
  }

  it("T2.6: lo stato in header passa da «Salvataggio…» a «Salvato»", async () => {
    await openAndAsk();
    expect(await screen.findByText("Salvato", undefined, { timeout: 6000 })).toBeInTheDocument();
  }, 20000);

  it("T2.6: se il salvataggio fallisce l'header mostra l'errore, e «riprova» salva davvero", async () => {
    const control = failSessionWrites();
    await openAndAsk();
    const retry = await screen.findByRole("button", { name: /Errore nel salvataggio/ }, { timeout: 6000 });
    control.fail = false;
    const user = userEvent.setup({ applyAccept: false });
    await user.click(retry);
    expect(await screen.findByText("Salvato")).toBeInTheDocument();
    const stored = ((store.store.get("sess-a-1") as { messages: Array<{ text: string }> }).messages ?? []).map((m) => m.text);
    expect(stored).toContain("Risposta nuova");
  }, 30000);

  it("T2.6: tornando all'elenco con un salvataggio fallito si chiede conferma; «Annulla» resta, «Conferma» esce", async () => {
    const control = failSessionWrites();
    const user = await openAndAsk();
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    expect(await screen.findByText("Modifiche non salvate")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Annulla" }));
    expect(screen.getByText("Risposta nuova")).toBeInTheDocument(); // si resta nella sessione, nulla perso

    control.fail = true;
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    await user.click(await screen.findByRole("button", { name: "Conferma" }));
    expect(await screen.findByText("Luisa Gialli")).toBeInTheDocument(); // elenco pazienti
  }, 30000);

  it("T2.6: tornando all'elenco con tutto salvato non si chiede nulla", async () => {
    await openAndAsk();
    const user = userEvent.setup({ applyAccept: false });
    await screen.findByText("Salvato", undefined, { timeout: 6000 });
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    expect(await screen.findByText("Luisa Gialli")).toBeInTheDocument();
    expect(screen.queryByText("Modifiche non salvate")).not.toBeInTheDocument();
  }, 30000);

  it("T2.6: «Nuovo paziente» da una sessione aperta salva, esce e APRE il form (non viene richiuso dall'uscita)", async () => {
    await openAndAsk();
    const user = userEvent.setup({ applyAccept: false });
    await user.click(screen.getByRole("button", { name: /Nuovo paziente/ }));
    expect(await screen.findByText("Dati anagrafici")).toBeInTheDocument();
    await sleep(300);
    expect(screen.getByText("Dati anagrafici")).toBeInTheDocument();
    const stored = ((store.store.get("sess-a-1") as { messages: Array<{ text: string }> }).messages ?? []).map((m) => m.text);
    expect(stored).toContain("Risposta nuova"); // la sessione è stata salvata prima di uscire
  }, 30000);

  it("T2.6: una risposta AI arrivata MENTRE si salva per uscire viene salvata anch'essa (il flush si ripete finché lo stato è stabile)", async () => {
    let releaseAi!: () => void;
    const gate = new Promise<void>((resolve) => (releaseAi = resolve));
    mockFetch({
      "rag-search": () => ragChunks(),
      "ai-proxy": async () => {
        await gate;
        return geminiResponse("Risposta durante l'uscita");
      },
    });
    let releaseWrite!: () => void;
    store.holdFirstUpdate = new Promise<void>((resolve) => (releaseWrite = resolve));
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    expect(await screen.findByText("Risposta riservata per A")).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText(/Scrivi un messaggio/), "Domanda{Enter}");
    await waitFor(() => expect(fullWrites().length).toBe(1), { timeout: 5000 }); // autosave della domanda: sospeso
    await user.click(screen.getByRole("button", { name: /Pazienti/ })); // l'uscita aspetta quel salvataggio
    await act(async () => releaseAi()); // la risposta arriva durante l'attesa...
    await screen.findByText("Risposta durante l'uscita");
    await act(async () => releaseWrite()); // ...poi il primo salvataggio finisce
    expect(await screen.findByText("Luisa Gialli")).toBeInTheDocument(); // si esce
    const stored = ((store.store.get("sess-a-1") as { messages: Array<{ text: string }> }).messages ?? []).map((m) => m.text);
    expect(stored).toContain("Risposta durante l'uscita");
  }, 40000);

  // ─── T2.7 — conflitto fra schede: avviso, mai sovrascrittura ───────────────────────────────────────────────────
  const storedTexts = (sid: string) => ((store.store.get(sid) as { messages?: Array<{ text: string }> } | undefined)?.messages ?? []).map((m) => m.text);
  /** Un'altra scheda scrive nella stessa sessione: cambia il contenuto E la versione (`updated_at`). */
  const otherTabWrites = () =>
    store.store.set("sess-a-1", {
      ...(store.store.get("sess-a-1") as object),
      messages: [{ role: "user", text: "Scritto dall'altra scheda" }],
      updated_at: "2099-01-01T00:00:00Z",
    });

  async function conflictScenario() {
    const user = userEvent.setup({ applyAccept: false });
    signInAs("user-a");
    render(<App />);
    await openPatient(user, "Mario Rossi");
    expect(await screen.findByText("Risposta riservata per A")).toBeInTheDocument();
    otherTabWrites();
    await user.type(screen.getByPlaceholderText(/Scrivi un messaggio/), "La mia modifica{Enter}");
    expect(await screen.findByText("Risposta nuova")).toBeInTheDocument();
    expect(await screen.findByRole("alert", undefined, { timeout: 6000 })).toHaveTextContent("modificata in un'altra scheda");
    return user;
  }

  it("T2.7: scheda in conflitto → avviso, NESSUNA sovrascrittura della versione dell'altra scheda, e la conversazione resta visibile", async () => {
    await conflictScenario();
    expect(storedTexts("sess-a-1")).toEqual(["Scritto dall'altra scheda"]);
    expect(screen.getByText("La mia modifica")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Errore nel salvataggio/ })).toBeInTheDocument();
  }, 40000);

  it("T2.7: «Copia le mie modifiche» mette la conversazione negli appunti", async () => {
    const user = await conflictScenario();
    await user.click(screen.getByRole("button", { name: "Copia le mie modifiche" }));
    const clip = await navigator.clipboard.readText();
    expect(clip).toContain("La mia modifica");
    expect(clip).toContain("Risposta nuova");
    expect(storedTexts("sess-a-1")).toEqual(["Scritto dall'altra scheda"]);
  }, 40000);

  it("T2.7: «Salva come copia» crea una nuova sessione con il mio stato e lascia intatta l'altra", async () => {
    const user = await conflictScenario();
    const sessionsBefore = [...store.store.keys()];
    await user.click(screen.getByRole("button", { name: "Salva come copia" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    const created = [...store.store.keys()].filter((k) => !sessionsBefore.includes(k));
    expect(created).toHaveLength(1);
    expect(storedTexts(created[0])).toContain("La mia modifica");
    expect(storedTexts("sess-a-1")).toEqual(["Scritto dall'altra scheda"]);
    // Nome distinguibile: senza, le due sessioni si chiamerebbero entrambe come il paziente.
    expect(store.store.get(created[0])?.session_name).toMatch(/^Copia del \d{2}\/\d{2} \d{2}:\d{2}$/);
  }, 40000);

  it("T2.7: «Ricarica la versione aggiornata» mostra quella dell'altra scheda e riprende a salvare", async () => {
    const user = await conflictScenario();
    await user.click(screen.getByRole("button", { name: "Ricarica la versione aggiornata" }));
    expect(await screen.findByText("Scritto dall'altra scheda")).toBeInTheDocument();
    expect(screen.queryByText("La mia modifica")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.type(screen.getByPlaceholderText(/Scrivi un messaggio/), "Dopo il ricaricamento{Enter}");
    await waitFor(() => expect(storedTexts("sess-a-1")).toContain("Dopo il ricaricamento"), { timeout: 6000 });
    expect(storedTexts("sess-a-1")).toContain("Scritto dall'altra scheda");
  }, 40000);

  it("T2.7: «Chiudi e continua» chiude l'avviso, i salvataggi restano sospesi e l'errore in header lo riapre", async () => {
    const user = await conflictScenario();
    await user.click(screen.getByRole("button", { name: "Chiudi e continua" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const writes = sessionUpdates().length;
    await user.type(screen.getByPlaceholderText(/Scrivi un messaggio/), "Ancora una modifica{Enter}");
    await sleep(3000);
    expect(storedTexts("sess-a-1")).toEqual(["Scritto dall'altra scheda"]); // ancora nessuna sovrascrittura
    expect(sessionUpdates().length).toBe(writes); // e nemmeno richieste: sospeso, non rimbalzato
    await user.click(screen.getByRole("button", { name: /Errore nel salvataggio/ }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  }, 40000);

  it("T2.7: dopo un conflitto, uscendo (confermando) e riaprendo la sessione si vede la versione aggiornata e si salva di nuovo", async () => {
    const user = await conflictScenario();
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    await user.click(await screen.findByRole("button", { name: "Conferma" })); // esce perdendo le modifiche locali
    await openPatient(user, "Mario Rossi");
    expect(await screen.findByText("Scritto dall'altra scheda")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.type(screen.getByPlaceholderText(/Scrivi un messaggio/), "Dopo la riapertura{Enter}");
    await waitFor(() => expect(storedTexts("sess-a-1")).toContain("Dopo la riapertura"), { timeout: 6000 });
  }, 40000);
});

// ─── T2.8 — F10: la sessione da riaprire si cerca con una query mirata, non nella lista in memoria ──────────────────
describe("Riapertura con lista sessioni vecchia/incompleta (F10)", () => {
  it("il paziente ha una sessione nel database ma la lista in memoria non la contiene: viene comunque ripristinata (non ne nasce una nuova)", async () => {
    const store = installSessionStore([A_SESSION]);
    const respond = fake.respond;
    // La lista (polling della home) è vuota/vecchia: nessuna sessione. La query mirata per paziente risponde normalmente.
    fake.respond = (c) => (c.table === "sessions" && c.op === "select" && !c.single && !c.filters.some((f) => f[1] === "patient_id") ? { data: [] } : respond(c));
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup();
    await openPatient(user, "Mario Rossi");
    expect(await screen.findByText("Risposta riservata per A")).toBeInTheDocument();
    expect(fake.queries.filter((q) => q.table === "sessions" && q.op === "insert")).toEqual([]); // nessuna sessione nuova
    expect(store.store.size).toBe(1);
  });

  it("errore nella ricerca della sessione: avviso e nessuna sessione nuova creata", async () => {
    installSessionStore([A_SESSION]);
    const respond = fake.respond;
    fake.respond = (c) => (c.table === "sessions" && c.op === "select" && c.filters.some((f) => f[1] === "patient_id") ? { error: { message: "rete" } } : respond(c));
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup();
    await openPatient(user, "Mario Rossi");
    expect(await screen.findByText(/Impossibile aprire la sessione/)).toBeInTheDocument();
    expect(fake.queries.filter((q) => q.table === "sessions" && q.op === "insert")).toEqual([]);
  });

  it("durante la ricerca della sessione il workspace è inerte e al termine si apre la sessione trovata", async () => {
    installSessionStore([A_SESSION]);
    const respond = fake.respond;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    fake.respond = (c) =>
      c.table === "sessions" && c.op === "select" && c.filters.some((f) => f[1] === "patient_id") ? gate.then(() => respond(c)) : respond(c);
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup();
    await openPatient(user, "Mario Rossi");
    await waitFor(() => expect(document.querySelector('[aria-busy="true"][inert]')).not.toBeNull());
    await act(async () => release());
    expect(await screen.findByText("Risposta riservata per A")).toBeInTheDocument();
    expect(document.querySelector("[inert]")).toBeNull();
  });
});

// ─── T4.1/T4.2 — Drive riuscito ma record dei metadati non salvato: l'originale non si perde ──────────────────────────
describe("Upload su Drive e record dei metadati (F11)", () => {
  let analysis: ReturnType<typeof gatedAnalysis>;
  let store: ReturnType<typeof installSessionStore>;
  /** Fa fallire gli `insert` su patient_documents per le prime `times` volte (poi riescono). */
  function failRecordInserts(times: number) {
    const control = { left: times, attempts: 0 };
    const respond = fake.respond;
    fake.respond = (c) => {
      if (c.table === "patient_documents" && c.op === "insert") {
        control.attempts++;
        if (control.left > 0) {
          control.left--;
          return { error: { message: "rete" } };
        }
      }
      return respond(c);
    };
    return control;
  }
  beforeEach(() => {
    store = installSessionStore();
    driveRoutes();
    analysis = gatedAnalysis();
  });
  afterEach(() => analysis.releaseAll());

  async function uploadReferto() {
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await screen.findByText("Trascina qui i documenti");
    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["contenuto"], "Referto.pdf", { type: "application/pdf" }));
    await user.click(await screen.findByRole("button", { name: /Avvia analisi AI/ }));
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    return user;
  }
  const savedFiles = () => {
    const last = sessionUpdates().filter((u) => (u.payload as { files?: unknown[] }).files).at(-1);
    return ((last?.payload as { files?: Array<{ name: string; data: string; driveFileId?: string; pendingDrive?: unknown }> })?.files ?? []);
  };

  it("controllo: record salvato → il file è «su Drive» e i byte non vengono persistiti nella sessione", async () => {
    const attempts = failRecordInserts(0);
    await uploadReferto();
    await analysis.finish();
    await waitFor(() => expect(savedFiles().some((f) => f.name === "Referto.pdf")).toBe(true), { timeout: 6000 });
    const file = savedFiles().find((f) => f.name === "Referto.pdf")!;
    expect(file.driveFileId).toBe("drive-1");
    expect(file.data).toBe("");
    expect(attempts.attempts).toBe(1);
  }, 20000);

  it("un guasto momentaneo viene superato dal secondo tentativo (nessun avviso)", async () => {
    const attempts = failRecordInserts(1);
    await uploadReferto();
    await analysis.finish();
    await waitFor(() => expect(savedFiles().some((f) => f.name === "Referto.pdf")).toBe(true), { timeout: 6000 });
    expect(savedFiles().find((f) => f.name === "Referto.pdf")!.driveFileId).toBe("drive-1");
    expect(attempts.attempts).toBe(2);
    expect(screen.queryByText(/non è stato registrato nell'archivio/)).not.toBeInTheDocument();
  }, 20000);

  it("record NON salvato (due tentativi) → il file NON è marcato su Drive, i byte restano nella sessione e l'utente è avvisato", async () => {
    failRecordInserts(99);
    await uploadReferto();
    await analysis.finish();
    expect(await screen.findByText(/non è stato registrato nell'archivio/)).toBeInTheDocument();
    await waitFor(() => expect(savedFiles().some((f) => f.name === "Referto.pdf")).toBe(true), { timeout: 6000 });
    const file = savedFiles().find((f) => f.name === "Referto.pdf")!;
    expect(file.driveFileId).toBeUndefined();
    expect(file.data).not.toBe(""); // l'unica copia salvata nel database resta intera
    expect(file.pendingDrive).toEqual({ fileId: "drive-1", webViewLink: "https://drive.test/1" });
  }, 25000);

  it("alla validazione il record si riprova SENZA un nuovo upload e il file diventa «su Drive»", async () => {
    const attempts = failRecordInserts(2); // i due tentativi dell'upload falliscono, il terzo (validazione) riesce
    // Come nel database: document_texts referenzia patient_documents (FK), quindi il testo si salva solo a record esistente.
    let recordExists = false;
    const texts = new Map<string, string>(); // document_texts come nel database
    const withFk = fake.respond;
    fake.respond = (c) => {
      const out = withFk(c);
      if (c.table === "patient_documents" && c.op === "insert" && !(out as { error?: unknown } | undefined)?.error) recordExists = true;
      if (c.table === "document_texts") {
        if (c.op === "select") return { data: texts.size ? { extracted_text: [...texts.values()][0] } : null };
        if (!recordExists) return { error: { message: "violates foreign key" } };
        if (c.op === "upsert") texts.set("t", (c.payload as { extracted_text: string }).extracted_text);
      }
      return out;
    };
    // L'analisi consegna anche il testo integrale del documento (come la pipeline vera).
    const analysisImpl = analyze.fn.getMockImplementation()!;
    analyze.fn.mockImplementation(async (files: Array<{ id: string }>, key: unknown, opts: { onFullText?: (id: string, t: string) => void }) => {
      opts.onFullText?.(files[0].id, "TESTO INTEGRALE OLTRE IL PREVIEW");
      return analysisImpl(files, key, opts);
    });
    const uploadCalls = vi.fn(() => ({ fileId: "drive-1", webViewLink: "https://drive.test/1" }));
    const indexed: string[] = [];
    mockFetch({
      "drive-upload": uploadCalls,
      "drive-download": () => new Response("%PDF-1.4 finto", { status: 200, headers: { "Content-Type": "application/pdf" } }),
      "index-document": (body: unknown) => {
        indexed.push((body as { text: string }).text); // l'indicizzazione RAG alla validazione
        return { ok: true };
      },
    });
    const user = await uploadReferto();
    await analysis.finish();
    await screen.findByText(/non è stato registrato nell'archivio/);
    const uploadsBefore = uploadCalls.mock.calls.length;
    await user.click(await screen.findByRole("button", { name: /Conferma e valida/ }));
    await waitFor(() => expect(attempts.attempts).toBe(3), { timeout: 6000 });
    expect(uploadCalls.mock.calls.length).toBe(uploadsBefore); // nessun secondo upload
    await waitFor(() => expect(savedFiles().find((f) => f.name === "Referto.pdf")?.driveFileId).toBe("drive-1"), { timeout: 8000 });
    expect(savedFiles().find((f) => f.name === "Referto.pdf")!.pendingDrive).toBeUndefined();
    // Il testo integrale (rimasto in memoria perché la cache era fallita) viene salvato e indicizzato, non il solo preview.
    await waitFor(() => expect(indexed).toHaveLength(1));
    expect(indexed[0]).toContain("TESTO INTEGRALE OLTRE IL PREVIEW");
    expect(fake.queries.some((q) => q.table === "document_texts" && q.op === "upsert")).toBe(true);
  }, 30000);

  it("record non salvabile nemmeno alla validazione → avviso e NESSUNA indicizzazione", async () => {
    failRecordInserts(99);
    const indexed = vi.fn(() => ({ ok: true }));
    mockFetch({
      "drive-upload": () => ({ fileId: "drive-1", webViewLink: "https://drive.test/1" }),
      "drive-download": () => new Response("%PDF-1.4 finto", { status: 200 }),
      "index-document": indexed,
    });
    const user = await uploadReferto();
    await analysis.finish();
    await screen.findByText(/non è stato registrato nell'archivio/);
    await user.click(await screen.findByRole("button", { name: /Conferma e valida/ }));
    expect(await screen.findByText(/non è ancora registrato nell'archivio/)).toBeInTheDocument();
    expect(indexed).not.toHaveBeenCalled();
  }, 30000);
});

// ─── T6.3 — stato dell'indicizzazione visibile ────────────────────────────────────────────────────────────────────────
describe("Stato dell'indicizzazione (T6.3)", () => {
  let analysis: ReturnType<typeof gatedAnalysis>;
  beforeEach(() => {
    installSessionStore();
    analysis = gatedAnalysis();
  });
  afterEach(() => analysis.releaseAll());
  async function validateWith(indexReply: (body?: unknown) => unknown, fileName = "Referto.pdf") {
    mockFetch({
      "drive-upload": () => ({ fileId: "drive-1", webViewLink: "https://drive.test/1" }),
      "drive-download": () => new Response("%PDF-1.4 finto", { status: 200 }),
      "index-document": indexReply,
    });
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await screen.findByText("Trascina qui i documenti");
    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["contenuto"], fileName, { type: "application/pdf" }));
    await user.click(await screen.findByRole("button", { name: /Avvia analisi AI/ }));
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    await analysis.finish();
    await user.click(await screen.findByRole("button", { name: /Conferma e valida/ }));
  }

  it("indicizzazione fallita: avviso e nota permanente sul documento (non più silenzio)", async () => {
    await validateWith(() => new Response("giù", { status: 500 }));
    expect((await screen.findAllByText(/Indicizzazione non riuscita/)).length).toBeGreaterThanOrEqual(2); // avviso + nota sul documento
  }, 30000);

  it("indice parziale (il server dichiara fin dove arriva): avviso di documento troppo lungo", async () => {
    await validateWith(() => ({ ok: true, chunks: 1, indexedUntil: 40, totalChars: 5000 }));
    expect((await screen.findAllByText(/la ricerca nei documenti copre solo la prima parte/)).length).toBeGreaterThanOrEqual(2);
  }, 30000);

  it("rivalidazione ravvicinata: l'esito VECCHIO (arrivato dopo) non sovrascrive quello più recente", async () => {
    let n = 0;
    let failFirst!: () => void;
    const first = new Promise<Response>((resolve) => (failFirst = () => resolve(new Response("giù", { status: 500 }))));
    await validateWith(() => (++n === 1 ? first : { ok: true, chunks: 1 }));
    const user = userEvent.setup({ applyAccept: false });
    await user.click(await screen.findByRole("button", { name: "Annulla validazione" }));
    await user.click(await screen.findByRole("button", { name: /Conferma e valida/ }));
    await waitFor(() => expect(n).toBe(2));
    await act(async () => {
      failFirst(); // la prima indicizzazione fallisce solo ora, dopo che la seconda è andata a buon fine
      await first;
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/Indicizzazione non riuscita/)).toBeNull();
  }, 30000);

  it("nome del paziente: all'analisi parte la maschera di Mario Rossi e all'indicizzazione il testo va in archivio senza il suo nome", async () => {
    const analysisImpl = analyze.fn.getMockImplementation()!;
    analyze.fn.mockImplementation(async (files: Array<{ id: string }>, key: unknown, opts: { onDocumentAnalyzed?: (r: Record<string, unknown>) => void }) =>
      analysisImpl(files, key, {
        ...opts,
        onDocumentAnalyzed: (r: Record<string, unknown>) => opts.onDocumentAnalyzed?.({ ...r, extractedText: "Paziente: Mario Rossi. Globuli rossi 4,1. Mario lamenta astenia." }),
      }),
    );
    const indexed: Array<{ text: string; documentName: string }> = [];
    await validateWith((body?: unknown) => {
      indexed.push(body as { text: string; documentName: string });
      return { ok: true, chunks: 1 };
    }, "Rossi Mario referto.pdf");
    const opts = analyze.fn.mock.calls[0][2] as { nameMask: { mask: (t: string) => string } | null };
    expect(opts.nameMask?.mask("Mario Rossi, globuli rossi")).toBe("[PAZIENTE_PZ-001], globuli rossi"); // l'ID paziente (PZ-001) sta nel segnaposto
    await waitFor(() => expect(indexed).toHaveLength(1));
    expect(JSON.stringify(indexed[0])).not.toMatch(/Mario|Rossi/); // testo E nome del file (finisce nel prompt di contextualize)
    expect(indexed[0].text).toContain("Paziente: [PAZIENTE_PZ-001]. Globuli rossi 4,1. [PAZIENTE_PZ-001] lamenta astenia.");
    expect(indexed[0].documentName).toBe("[PAZIENTE_PZ-001] referto.pdf");
  }, 30000);

  it("indicizzazione completa: nessun avviso", async () => {
    await validateWith(() => ({ ok: true, chunks: 1 }));
    await screen.findByText("Documento validato");
    await waitFor(() => expect(screen.queryByText(/Indicizzazione non riuscita|copre solo la prima parte/)).toBeNull());
  }, 30000);
});

// ─── T4.3 — sostituzione di un duplicato: il vecchio documento non si tocca finché il nuovo non è salvato ───────────
describe("Sostituzione di un documento duplicato (T4.3)", () => {
  let analysis: ReturnType<typeof gatedAnalysis>;
  const OLD_HASH = "HASH-VECCHIO";
  /** patient_documents finto: il duplicato trovato per hash, il vincolo unique su (paziente, hash) e un `insert` che può fallire. */
  function duplicateSetup(opts: { insertFails: boolean }) {
    const rows = new Map<string, { hash: string | null }>([["old-doc", { hash: OLD_HASH }]]);
    const respond = fake.respond;
    fake.respond = (c) => {
      if (c.table !== "patient_documents") return respond(c);
      const idEq = c.filters.find((f) => f[0] === "eq" && f[1] === "id")?.[2] as string | undefined;
      if (c.op === "select" && c.filters.some((f) => f[1] === "content_hash")) {
        return rows.get("old-doc") ? { data: { id: "old-doc", file_name: "Referto vecchio.pdf", drive_file_id: "drive-old" } } : { data: null };
      }
      if (c.op === "insert") {
        const payload = c.payload as { id: string; content_hash: string | null };
        if (opts.insertFails) return { error: { message: "rete" } };
        if (payload.content_hash && [...rows.values()].some((r) => r.hash === payload.content_hash)) return { error: { code: "23505", message: "unique" } };
        rows.set(payload.id, { hash: payload.content_hash });
        return undefined;
      }
      if (c.op === "update" && idEq) {
        const hash = (c.payload as { content_hash?: string }).content_hash;
        const holder = [...rows.entries()].find(([id, r]) => id !== idEq && hash && r.hash === hash);
        if (holder) return { error: { code: "23505", message: "unique" } };
        if (rows.has(idEq) && hash !== undefined) rows.get(idEq)!.hash = hash;
        return undefined;
      }
      if (c.op === "delete" && idEq) {
        rows.delete(idEq);
        return undefined;
      }
      return respond(c);
    };
    return rows;
  }
  const pdOps = () => fake.queries.filter((q) => q.table === "patient_documents").map((q) => `${q.op}${q.op === "delete" ? `:${(q.filters.find((f) => f[1] === "id") ?? [])[2]}` : ""}`);
  beforeEach(() => {
    installSessionStore();
    driveRoutes();
    analysis = gatedAnalysis();
  });
  afterEach(() => analysis.releaseAll());

  async function uploadDuplicateAndOverwrite() {
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await screen.findByText("Trascina qui i documenti");
    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["contenuto"], "Referto.pdf", { type: "application/pdf" }));
    await user.click(await screen.findByRole("button", { name: /Avvia analisi AI/ }));
    await user.click(await screen.findByText("Sovrascrivi"));
    return user;
  }

  it("sostituzione riuscita: il nuovo si salva SENZA hash, poi si cancella il vecchio, poi il nuovo eredita l'hash", async () => {
    const rows = duplicateSetup({ insertFails: false });
    await uploadDuplicateAndOverwrite();
    await waitFor(() => expect(rows.has("old-doc")).toBe(false), { timeout: 8000 });
    // Un solo documento rimasto (il nuovo), che ha ereditato l'hash del contenuto (SHA-256 del file).
    await waitFor(() => expect([...rows.values()].map((r) => r.hash)).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/)]), { timeout: 8000 });
    const ops = pdOps();
    const insertAt = ops.indexOf("insert");
    expect(insertAt).toBeGreaterThanOrEqual(0);
    expect(ops.indexOf("delete:old-doc")).toBeGreaterThan(insertAt); // il vecchio sparisce DOPO il salvataggio del nuovo
    expect(ops.indexOf("update")).toBeGreaterThan(ops.indexOf("delete:old-doc")); // e solo dopo il nuovo prende l'hash
  }, 30000);

  it("hash non assegnabile dopo la sostituzione: avviso (nessun silenzio) e nuovo tentativo alla validazione", async () => {
    const rows = duplicateSetup({ insertFails: false });
    const respond = fake.respond;
    let failUpdates = 1;
    fake.respond = (c) => {
      if (c.table === "patient_documents" && c.op === "update" && failUpdates > 0) {
        failUpdates--;
        return { error: { message: "rete" } };
      }
      return respond(c);
    };
    mockFetch({
      "drive-upload": () => ({ fileId: "drive-1", webViewLink: "https://drive.test/1" }),
      "drive-download": () => new Response("%PDF-1.4 finto", { status: 200 }),
      "index-document": () => ({ ok: true }),
    });
    const user = await uploadDuplicateAndOverwrite();
    expect(await screen.findByText(/controllo dei duplicati per questo documento non è ancora attivo/, undefined, { timeout: 8000 })).toBeInTheDocument();
    expect([...rows.values()].map((r) => r.hash)).toEqual([null]); // il nuovo c'è, senza hash per ora
    await analysis.finish();
    await user.click(await screen.findByRole("button", { name: /Conferma e valida/ }));
    await waitFor(() => expect([...rows.values()].map((r) => r.hash)).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/)]), { timeout: 8000 });
  }, 40000);

  it("salvataggio del nuovo non riuscito: il vecchio NON viene toccato (resta con il suo hash) e l'utente è avvisato", async () => {
    const rows = duplicateSetup({ insertFails: true });
    await uploadDuplicateAndOverwrite();
    expect(await screen.findByText(/La sostituzione non è riuscita/, undefined, { timeout: 8000 })).toBeInTheDocument();
    expect(rows.get("old-doc")).toEqual({ hash: OLD_HASH });
    expect(pdOps().some((o) => o.startsWith("delete"))).toBe(false);
    expect(pdOps()).not.toContain("update"); // il vecchio non è mai stato modificato
  }, 30000);
});

// ─── T4.7 — click sulle citazioni: omonimi e richieste superate ──────────────────────────────────────────────────────
describe("Citazioni cliccabili (T4.7)", () => {
  const file = (id: string, name: string, driveFileId?: string) => ({ id, name, mimeType: "application/pdf", data: "", previewUrl: "", driveFileId, status: "success" });
  const SESSION = {
    ...A_SESSION,
    messages: [
      { role: "user", text: "Domanda" },
      { role: "model", text: "Vedi [Documento unico](citation:Altro.pdf) e [Referto omonimo](citation:Referto.pdf)." },
    ],
    documents_data: [],
    files: [file("f1", "Altro.pdf", "drive-altro"), file("f2", "Referto.pdf"), file("f3", "Referto.pdf")],
  };

  it("due documenti con lo stesso nome → messaggio di ambiguità, nessuna apertura; una richiesta lenta precedente non lo cancella", async () => {
    installSessionStore([SESSION]);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    mockFetch({
      "drive-download": async () => {
        await gate; // il download di Altro.pdf resta in sospeso
        return new Response("%PDF-1.4 finto", { status: 200, headers: { "Content-Type": "application/pdf" } });
      },
    });
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await user.click(await screen.findByText("Documento unico")); // click 1: download pendente
    await user.click(await screen.findByText("Referto omonimo")); // click 2: ambiguo
    const status = await screen.findByText(/Più documenti hanno il nome «Referto\.pdf»/);
    expect(status).toHaveAttribute("role", "status"); // annunciato dagli screen reader
    await act(async () => release()); // il primo download termina ORA
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(screen.getByText(/Più documenti hanno il nome «Referto\.pdf»/)).toBeInTheDocument(); // il messaggio resta
  }, 30000);
});

// ─── Documento non letto: «prosegui senza» (D2/T6.1) ───────────────────────────────────────────────────────────────────
describe("Documento non letto: esclusione dalla conversazione", () => {
  const failed = { fileId: "f-old", fileName: "Rotto.pdf", summary: "[Analisi non riuscita: x]", data: [], isValidated: false, hasError: true, failedAttempts: 2, docType: { tipo: "fisioterapista", sottotipo: "non classificato", confidenza: 0 } };
  const session = {
    id: "sess-m-1", patient_id: "p1", patient_name: "Mario Rossi", session_name: null, messages: [], documents_data: [failed],
    files: [{ id: "f-old", name: "Rotto.pdf", mimeType: "application/pdf", data: "", previewUrl: "", driveFileId: "drive-old", status: "success" }],
    feedback: null, anonymizer_patient_id: "PZ-001", anonymizer_first_name: "Mario", anonymizer_last_name: "Rossi",
  };
  async function openValidation() {
    installSessionStore([session]);
    mockFetch({ "drive-download": () => new Response("%PDF-1.4 finto", { status: 200, headers: { "Content-Type": "application/pdf" } }) });
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await user.click(await screen.findByRole("button", { name: /Validazione/ }));
    return user;
  }
  const lastSavedDoc = () => {
    const ups = sessionUpdates();
    return ((ups.at(-1)!.payload as { documents_data: Array<Record<string, unknown>> }).documents_data)[0];
  };

  it("escludere salva SUBITO la sessione con la nota; reinserire la toglie dall'esclusione ma conserva la nota", async () => {
    const user = await openValidation();
    await user.click(await screen.findByRole("button", { name: /Prosegui senza questo documento/ }));
    screen.getByLabelText(/Nota del professionista/).focus();
    await user.keyboard("Hb 9,8 letta sull'originale");
    await user.click(screen.getByRole("button", { name: "Escludi e prosegui" }));
    await waitFor(() => expect(lastSavedDoc()).toMatchObject({ excluded: true, professionalNote: "Hb 9,8 letta sull'originale", isValidated: false }));

    await user.click(await screen.findByRole("button", { name: "Reinserisci il documento" }));
    await waitFor(() => expect(lastSavedDoc()).toMatchObject({ excluded: false, professionalNote: "Hb 9,8 letta sull'originale" }));
  }, 20000);

  it("una nuova analisi fallita conta i tentativi di fila (2 → 3) e annulla l'esclusione", async () => {
    const user = await openValidation();
    analyze.fn.mockResolvedValue([{ ...failed, failedAttempts: 1 }]);
    await user.click(await screen.findByRole("button", { name: /Prosegui senza questo documento/ }));
    await user.click(screen.getByRole("button", { name: "Escludi e prosegui" }));
    await user.click(await screen.findByTitle("Ri-analizza documento"));
    await user.click(await screen.findByRole("button", { name: "Conferma" })); // finestra «Ri-analizza»: scelta predefinita = dal testo
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: /Rileggi da capo/ })); // senza testo in cache chiede conferma
    await waitFor(() => expect(analyze.fn).toHaveBeenCalled());
    // terzo fallimento: l'opzione è ora l'azione principale
    const btn = await screen.findByRole("button", { name: /Prosegui senza questo documento/ });
    expect(btn.className).toContain("bg-primary");
  }, 20000);
});

describe("Elenco delle sessioni nella scheda del paziente", () => {
  let store: ReturnType<typeof installSessionStore>;
  const sleep = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
  const storedTexts = (sid: string) => ((store.store.get(sid) as { messages?: Array<{ text: string }> } | undefined)?.messages ?? []).map((m) => m.text);
  const OLD = {
    ...A_SESSION,
    id: "sess-a-0",
    session_name: null,
    created_at: "2025-01-01T09:30:00Z",
    updated_at: "2025-01-01T09:30:00Z",
    messages: [
      { role: "user", text: "Domanda della sessione vecchia" },
      { role: "model", text: "Risposta della sessione vecchia" },
    ],
  };
  const NEW = { ...A_SESSION, session_name: "Copia del 15/10 11:42", updated_at: "2025-02-01T00:00:00Z", created_at: "2025-02-01T00:00:00Z" };

  async function openInfo(user: ReturnType<typeof userEvent.setup>) {
    signInAs("user-a");
    render(<App />);
    await user.click(await screen.findByText("Mario Rossi")); // il nome apre la scheda info; il pulsante «Chat» apre la sessione
    return await screen.findByRole("dialog");
  }

  it("la scheda elenca le sessioni (nome o data, «più recente», «aperta ora») con UNA lettura leggera, senza contenuti", async () => {
    store = installSessionStore([OLD, NEW]);
    const user = userEvent.setup();
    const dlg = await openInfo(user);
    expect(await within(dlg).findByText("Elenco sessioni")).toBeInTheDocument();
    expect(within(dlg).getByText("Copia del 15/10 11:42")).toBeInTheDocument();
    expect(within(dlg).getByText(/Sessione del .*2025/)).toBeInTheDocument(); // nessun nome → data di creazione
    expect(within(dlg).getByText("più recente")).toBeInTheDocument();
    const list = fake.queries.filter((q) => q.table === "sessions" && q.op === "select" && q.columns === "id, session_name, created_at, updated_at");
    expect(list).toHaveLength(1);
    expect(list[0].filters).toEqual([["eq", "user_id", "user-a"], ["eq", "patient_id", "p1"], ["order", "updated_at", { ascending: false }], ["limit", 50]]);
  });

  it("«Apri» su una sessione precedente apre PROPRIO quella (non la più recente) e riprende il salvataggio su di essa", async () => {
    store = installSessionStore([OLD, NEW]);
    const user = userEvent.setup();
    const dlg = await openInfo(user);
    await user.click(await within(dlg).findByRole("button", { name: /^Apri Sessione del/ }));
    expect(await screen.findByText("Risposta della sessione vecchia")).toBeInTheDocument();
    expect(screen.queryByText("Risposta riservata per A")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(); // la scheda si chiude
  }, 20000);

  it("dopo «Apri» su una sessione precedente il ripristino non scrive nulla e le modifiche successive vanno su QUELLA, lasciando l'altra invariata", async () => {
    store = installSessionStore([OLD, NEW]);
    mockFetch({ "rag-search": () => ragChunks(), "ai-proxy": () => geminiResponse("Risposta alla vecchia") });
    const user = userEvent.setup({ applyAccept: false });
    const dlg = await openInfo(user);
    await user.click(await within(dlg).findByRole("button", { name: /^Apri Sessione del/ }));
    expect(await screen.findByText("Risposta della sessione vecchia")).toBeInTheDocument();
    await sleep(3000); // oltre il debounce di salvataggio: il solo ripristino non deve produrre scritture
    expect(sessionUpdates()).toHaveLength(0);
    await user.type(screen.getByPlaceholderText(/Scrivi un messaggio/), "Aggiunta alla vecchia{Enter}");
    await waitFor(() => expect(storedTexts("sess-a-0")).toContain("Aggiunta alla vecchia"), { timeout: 8000 });
    expect(storedTexts("sess-a-0")).toContain("Risposta della sessione vecchia");
    expect(storedTexts("sess-a-1")).toEqual(["Domanda riservata di A", "Risposta riservata per A"]); // l'altra sessione è intatta
    expect(sessionUpdates().every((q) => sessionIdOf(q) === "sess-a-0")).toBe(true);
  }, 40000);

  it("una sessione che nel frattempo non è più di questo paziente non si apre: errore e niente cambia", async () => {
    store = installSessionStore([OLD, NEW]);
    const user = userEvent.setup();
    const dlg = await openInfo(user);
    const btn = await within(dlg).findByRole("button", { name: /^Apri Sessione del/ });
    store.store.get("sess-a-0")!.patient_id = "p2"; // scheda vecchia: l'elenco era di p1, ora la riga appartiene a un altro paziente
    await user.click(btn);
    expect(await screen.findByText(/Impossibile aprire la sessione del paziente/)).toBeInTheDocument();
    expect(screen.queryByText("Risposta della sessione vecchia")).not.toBeInTheDocument();
  }, 20000);

  it("con una sola sessione non compare l'elenco (non c'è nulla da scegliere)", async () => {
    store = installSessionStore([NEW]);
    const user = userEvent.setup();
    const dlg = await openInfo(user);
    await within(dlg).findByText("Sessioni");
    await waitFor(() => expect(fake.queries.some((q) => q.columns === "id, session_name, created_at, updated_at")).toBe(true));
    expect(within(dlg).queryByText("Elenco sessioni")).not.toBeInTheDocument();
  });
});

describe("#12 — chiusura della scheda durante un'analisi di documenti", () => {
  let analysis: ReturnType<typeof gatedAnalysis>;
  beforeEach(() => {
    installSessionStore();
    driveRoutes();
    analysis = gatedAnalysis();
  });
  afterEach(() => analysis.releaseAll());

  async function startAnalysis() {
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await screen.findByText("Trascina qui i documenti");
    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["contenuto"], "Referto.pdf", { type: "application/pdf" }));
    await user.click(await screen.findByRole("button", { name: /Avvia analisi AI/ }));
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    return user;
  }

  it("a riposo non avvisa", async () => {
    signInAs("user-a");
    render(<App />);
    await openPatient(userEvent.setup({ applyAccept: false }), "Mario Rossi");
    await screen.findByText("Trascina qui i documenti");
    expect(leavePrevented()).toBe(false);
  }, 15000);

  it("analisi in corso: avvisa; finita l'analisi non avvisa più", async () => {
    await startAnalysis();
    expect((analyze.fn.mock.calls[0][2] as { ocrModel?: string }).ocrModel).toBeUndefined(); // il caricamento normale NON usa il modello delle riletture
    expect(leavePrevented()).toBe(true);
    await analysis.finish();
    await waitFor(() => expect(leavePrevented()).toBe(false), { timeout: 6000 });
  }, 20000);

  it("due analisi reali nella stessa sessione (due caricamenti dalla chat): finita la prima l'avviso resta, finita la seconda sparisce", async () => {
    const row = { id: "sess-chat-1", patient_id: "p1", patient_name: "Mario Rossi", session_name: null, messages: [{ role: "user", text: "ciao" }, { role: "model", text: "salve" }], documents_data: [], files: [], feedback: null, anonymizer_patient_id: "PZ-001", anonymizer_first_name: "Mario", anonymizer_last_name: "Rossi" };
    installSessionStore([row]);
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await screen.findByPlaceholderText(/Scrivi un messaggio/); // siamo in chat
    const docInput = () => document.querySelector<HTMLInputElement>('input[type="file"][multiple]')!; // l'allegato della chat (l'altro importa lo ZIP)
    await user.upload(docInput(), new File(["uno"], "Uno.pdf", { type: "application/pdf" }));
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    await user.click(await screen.findByRole("button", { name: /^Chat/ })); // l'allegato porta alla validazione: si torna in chat mentre la prima analisi gira
    await screen.findByPlaceholderText(/Scrivi un messaggio/);
    await user.upload(docInput(), new File(["due"], "Due.pdf", { type: "application/pdf" }));
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(2));
    expect(leavePrevented()).toBe(true);
    await analysis.finish(0);
    expect(leavePrevented()).toBe(true); // la seconda è ancora in corso
    await analysis.finish(1);
    await waitFor(() => expect(leavePrevented()).toBe(false), { timeout: 6000 });
  }, 30000);

  it("analisi in corso e si passa a un altro paziente: l'avviso resta (riguarda tutte le sessioni)", async () => {
    const user = await startAnalysis();
    await user.click(screen.getByRole("button", { name: /Pazienti/ }));
    await openPatient(user, "Luisa Gialli");
    await screen.findByText("Trascina qui i documenti");
    expect(leavePrevented()).toBe(true);
  }, 20000);

  it("analisi fallita: l'avviso non resta acceso", async () => {
    analyze.fn.mockImplementation(async () => {
      throw new Error("boom");
    });
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await screen.findByText("Trascina qui i documenti");
    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["contenuto"], "Referto.pdf", { type: "application/pdf" }));
    await user.click(await screen.findByRole("button", { name: /Avvia analisi AI/ }));
    await waitFor(() => expect(analyze.fn).toHaveBeenCalled());
    await waitFor(() => expect(leavePrevented()).toBe(false), { timeout: 6000 });
  }, 20000);
});

describe("Attesa dell'analisi con un documento già presente (segnalazione del 18/10/2026)", () => {
  let analysis: ReturnType<typeof gatedAnalysis>;
  beforeEach(() => {
    driveRoutes();
    analysis = gatedAnalysis("sintesi nuova");
  });
  afterEach(() => analysis.releaseAll());

  it("il paziente ha già un documento e se ne carica uno nuovo: durante l'analisi NON si vedono i dati del vecchio; al risultato si vedono quelli del nuovo", async () => {
    const old = { fileId: "f-old", fileName: "Vecchio.pdf", summary: "SINTESI-VECCHIO", data: [{ id: "o1", category: "Esami", value: "VALORE-VECCHIO", source: "" }], isValidated: false, docType: { tipo: "fisioterapista", sottotipo: "referto", confidenza: 0.9 } };
    installSessionStore([{
      id: "sess-m-1", patient_id: "p1", patient_name: "Mario Rossi", session_name: null, messages: [], documents_data: [old],
      files: [{ id: "f-old", name: "Vecchio.pdf", mimeType: "application/pdf", data: "", previewUrl: "", driveFileId: "drive-old", status: "success" }],
      feedback: null, anonymizer_patient_id: "PZ-001", anonymizer_first_name: "Mario", anonymizer_last_name: "Rossi",
    }]);
    signInAs("user-a");
    render(<App />);
    const user = userEvent.setup({ applyAccept: false });
    await openPatient(user, "Mario Rossi");
    await user.upload(await waitFor(() => document.querySelector<HTMLInputElement>('input[type="file"]')!), new File(["nuovo"], "Nuovo.pdf", { type: "application/pdf" }));
    await user.click(await screen.findByRole("button", { name: /Avvia analisi AI/ }));
    await waitFor(() => expect(analyze.fn).toHaveBeenCalledTimes(1));
    // il tab del nuovo documento è in primo piano e mostra il SUO segnaposto, non i dati di «Vecchio.pdf»
    expect(await screen.findByText(/Elaborazione di “Nuovo\.pdf” in corso/)).toBeInTheDocument();
    expect(screen.queryByDisplayValue("VALORE-VECCHIO")).toBeNull();
    await analysis.finish();
    expect(await screen.findByDisplayValue("sintesi nuova", {}, { timeout: 6000 })).toBeInTheDocument(); // la sintesi del nuovo documento
    expect(screen.queryByText(/Elaborazione di “Nuovo\.pdf” in corso/)).toBeNull();
    expect(screen.queryByDisplayValue("VALORE-VECCHIO")).toBeNull(); // resta sul nuovo, ora con i suoi dati
  }, 30000);
});
