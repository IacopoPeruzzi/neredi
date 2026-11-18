import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { usePatientsAndSessions, stripPersistedFileBytes } from "./usePatientsAndSessions";
import { fake, mockFetch } from "../test/fakeSupabase";
import type { FileData } from "../types";

const HEAVY_JSONB = ["messages", "documents_data", "files", "feedback"];

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.useRealTimers());

const listQueries = () => fake.queries.filter((q) => q.op === "select");
const writes = () => fake.queries.filter((q) => q.op !== "select");

async function mounted(userId: string | null = "user-1") {
  const hook = renderHook(() => usePatientsAndSessions(userId));
  if (userId) await waitFor(() => expect(listQueries().length).toBeGreaterThanOrEqual(2));
  return hook;
}

describe("liste pazienti e sessioni", () => {
  it("al mount carica pazienti attivi e la lista leggera delle sessioni (3 colonne, T2.9)", async () => {
    fake.respond = (c) =>
      c.table === "patients" ? { data: [{ id: "p1", patient_name: "Rossi" }] } : { data: [{ id: "s1", patient_id: "p1" }] };
    const { result } = await mounted();
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));
    expect(result.current.patients).toEqual([{ id: "p1", patient_name: "Rossi" }]);

    const [patients, sessions] = listQueries();
    expect(patients.filters).toEqual([["eq", "user_id", "user-1"], ["is", "archived_at", null], ["order", "updated_at", { ascending: false }]]);
    expect(sessions.columns).toBe("id, patient_id, updated_at");
    expect(sessions.filters).toContainEqual(["limit", 100]);
  });

  it("le query delle liste (quelle in polling) non leggono MAI i jsonb pesanti", async () => {
    await mounted();
    for (const q of listQueries()) {
      const cols = q.columns!.split(",").map((c) => c.trim());
      for (const heavy of HEAVY_JSONB) expect(cols).not.toContain(heavy);
    }
  });

  it("senza utente: nessuna query", async () => {
    await mounted(null);
    expect(fake.queries).toEqual([]);
  });

  it("polling ogni 5 minuti (non più 30 s) solo sulla home e con la tab visibile", async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => usePatientsAndSessions("user-1"));
    await act(async () => {});
    const base = fake.queries.length;
    await act(async () => vi.advanceTimersByTime(299_000));
    expect(fake.queries.length).toBe(base); // nessuna richiesta periodica prima dei 5 minuti
    await act(async () => vi.advanceTimersByTime(1_000));
    expect(fake.queries.length).toBe(base + 2);

    // Dentro un paziente: niente polling.
    act(() => result.current.setCurrentPatientDbId("p1"));
    await act(async () => {});
    const inPatient = fake.queries.length;
    await act(async () => vi.advanceTimersByTime(900_000));
    expect(fake.queries.length).toBe(inPatient);
  });

  it("tab nascosta: stop al polling; al ritorno un refresh immediato", async () => {
    vi.useFakeTimers();
    renderHook(() => usePatientsAndSessions("user-1"));
    await act(async () => {});
    let hidden = true;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    try {
      act(() => void document.dispatchEvent(new Event("visibilitychange")));
      const before = fake.queries.length;
      await act(async () => vi.advanceTimersByTime(120_000));
      expect(fake.queries.length).toBe(before);

      hidden = false;
      await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
      expect(fake.queries.length).toBe(before + 2);

      // Avanti e indietro fra schede: un solo refresh ogni 30 s, non uno per ogni ritorno.
      hidden = true;
      act(() => void document.dispatchEvent(new Event("visibilitychange")));
      hidden = false;
      await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
      expect(fake.queries.length).toBe(before + 2);
      await act(async () => vi.advanceTimersByTime(30_000));
      hidden = true;
      act(() => void document.dispatchEvent(new Event("visibilitychange")));
      hidden = false;
      await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
      expect(fake.queries.length).toBe(before + 4);
    } finally {
      delete (document as { hidden?: boolean }).hidden;
    }
  });
});

describe("CRUD", () => {
  it("createPatient: codice PZ generato, nome spezzato in nome/cognome", async () => {
    const { result } = await mounted();
    let id: string | null = null;
    await act(async () => void (id = await result.current.createPatient("Mario Rossi Bianchi")));
    expect(id).toEqual(expect.any(String));
    expect(writes()[0]).toMatchObject({
      table: "patients",
      op: "insert",
      payload: { id, user_id: "user-1", patient_name: "Mario Rossi Bianchi", first_name: "Mario", last_name: "Rossi Bianchi" },
    });
    expect((writes()[0].payload as { anonymizer_patient_id: string }).anonymizer_patient_id).toMatch(/^PZ-[0-9A-Z_]{8}$/);
  });

  it("createPatient: codice esplicito rispettato; errore DB → null", async () => {
    const { result } = await mounted();
    await act(async () => void (await result.current.createPatient("X", "  CODICE-1 ", "Anna", "Verdi")));
    expect(writes()[0].payload).toMatchObject({ anonymizer_patient_id: "CODICE-1", first_name: "Anna", last_name: "Verdi" });

    fake.respond = (c) => (c.op === "insert" ? { error: { message: "rls" } } : undefined);
    let id: string | null = "x";
    await act(async () => void (id = await result.current.createPatient("Y")));
    expect(id).toBeNull();
  });

  it("createPatient: con dati anagrafici salva la cartella clinica (data di compilazione automatica); senza dati la colonna non c'è", async () => {
    const { result } = await mounted();
    await act(async () => void (await result.current.createPatient("Anna Verdi", undefined, undefined, undefined, { occupazione: "idraulica", telefono: " " })));
    const rec = (writes()[0].payload as { clinical_record: { version: number; fields: { anagrafica: Record<string, string> } } }).clinical_record;
    expect(rec.version).toBe(1);
    expect(rec.fields.anagrafica).toMatchObject({ occupazione: "idraulica" });
    expect(rec.fields.anagrafica.dataCompilazione).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    await act(async () => void (await result.current.createPatient("Solo Nome", undefined, undefined, undefined, { occupazione: "  " })));
    expect(writes()[1].payload).not.toHaveProperty("clinical_record");
  });

  it("createSession apre la sessione e il paziente", async () => {
    const { result } = await mounted();
    let id: string | null = null;
    await act(async () => void (id = await result.current.createSession("paziente-123456789", "Rossi")));
    expect(result.current).toMatchObject({ currentSessionId: id, currentPatientDbId: "paziente-123456789", patientName: "Rossi" });
    expect(writes()[0].payload).toMatchObject({ user_id: "user-1", anonymizer_first_name: "Paziente", anonymizer_last_name: "paziente" });
  });

  it("createSession con un nome lo salva in session_name; senza, la colonna non si tocca", async () => {
    const { result } = await mounted();
    await act(async () => void (await result.current.createSession("paziente-123456789", "Rossi", undefined, undefined, undefined, { apply: false, sessionName: "Copia del 15/10 11:42" })));
    expect(writes().at(-1)!.payload).toMatchObject({ session_name: "Copia del 15/10 11:42" });
    await act(async () => void (await result.current.createSession("paziente-123456789", "Rossi")));
    expect(writes().at(-1)!.payload).not.toHaveProperty("session_name");
  });

  it("listSessionsForPatient: richiesta leggera (4 colonne, user_id + patient_id, recency, max 50); errore di lettura → undefined", async () => {
    fake.respond = (c) => (c.table === "sessions" && c.op === "select" && c.filters.some((f) => f[1] === "patient_id") ? { data: [{ id: "s2", session_name: "Copia", created_at: "c", updated_at: "u" }] } : { data: [] });
    const { result } = await mounted();
    let list: unknown;
    await act(async () => void (list = await result.current.listSessionsForPatient("p1")));
    expect(list).toEqual([{ id: "s2", session_name: "Copia", created_at: "c", updated_at: "u" }]);
    const q = fake.queries.filter((x) => x.table === "sessions" && x.columns === "id, session_name, created_at, updated_at").at(-1)!;
    expect(q.filters).toEqual([["eq", "user_id", "user-1"], ["eq", "patient_id", "p1"], ["order", "updated_at", { ascending: false }], ["limit", 50]]);
    expect(q.columns).not.toMatch(/messages|documents_data|files|feedback|\*/);
    fake.respond = (c) => (c.table === "sessions" && c.filters.some((f) => f[1] === "patient_id") ? { error: { message: "rete" } } : { data: [] });
    await act(async () => void (list = await result.current.listSessionsForPatient("p1")));
    expect(list).toBeUndefined();
  });

  // DIFESA IN PROFONDITÀ mancante: è l'unica lettura/scrittura del file senza filtro
  // user_id (la protezione resta affidata alle RLS). `it.fails` diventa rosso col fix.
  it.fails("loadSessionFull dovrebbe filtrare anche per user_id", async () => {
    const { result } = await mounted();
    await act(async () => void (await result.current.loadSessionFull("s1")));
    expect(fake.queries.find((q) => q.single)!.filters).toContainEqual(["eq", "user_id", "user-1"]);
  });

  it("loadSessionFull legge i jsonb solo qui e imposta la sessione corrente", async () => {
    const { result } = await mounted();
    fake.respond = (c) => (c.single ? { data: { id: "s1", patient_id: "p1", patient_name: "Rossi", messages: [] } } : undefined);
    let s: unknown = null;
    await act(async () => void (s = await result.current.loadSessionFull("s1")));
    expect(s).toMatchObject({ id: "s1" });
    expect(result.current).toMatchObject({ currentSessionId: "s1", currentPatientDbId: "p1", patientName: "Rossi" });
    const full = fake.queries.find((q) => q.single)!;
    expect(full.columns).toContain("messages");
    expect(full.filters).toEqual([["eq", "id", "s1"]]);
  });

  it("saveSession: toglie il base64 dei file già su Drive, tiene l'unica copia degli altri", async () => {
    const { result } = await mounted();
    const onDrive: FileData = { id: "a", name: "a.pdf", mimeType: "application/pdf", data: "BASE64", previewUrl: "blob:x", driveFileId: "d1" };
    const local: FileData = { id: "b", name: "b.pdf", mimeType: "application/pdf", data: "BASE64", previewUrl: "blob:y" };
    let ok = false;
    await act(async () => void (ok = await result.current.saveSession("s1", { files: [onDrive, local], session_name: "n" })));
    expect(ok).toBe(true);
    const w = writes()[0];
    expect(w.payload).toEqual({ session_name: "n", files: [{ ...onDrive, data: "", previewUrl: "" }, local] });
    expect(onDrive.data).toBe("BASE64"); // l'oggetto in memoria non viene mutato
  });

  it("tutte le scritture sono limitate all'utente corrente (difesa oltre la RLS)", async () => {
    mockFetch({ "delete-patient-data": () => ({ success: true, documents: 0, driveDeleted: 0, driveAlreadyGone: 0, failed: [] }) });
    const { result } = await mounted();
    await act(async () => {
      await result.current.saveSession("s1", { session_name: "n" });
      await result.current.archivePatient("p1");
      await result.current.deletePatient("p1");
      await result.current.renameSession("s1", "nuovo");
      await result.current.updatePatient("p1", { first_name: "A" });
    });
    const scoped = writes().filter((w) => w.op !== "insert");
    expect(scoped.map((w) => w.op)).toEqual(["update", "update", "delete", "update", "update"]);
    for (const w of scoped) expect(w.filters).toContainEqual(["eq", "user_id", "user-1"]);
  });

  it("archivePatient è soft-delete con timestamp; deletePatient chiude il paziente aperto", async () => {
    mockFetch({ "delete-patient-data": () => ({ success: true, documents: 0, driveDeleted: 0, driveAlreadyGone: 0, failed: [] }) });
    const { result } = await mounted();
    act(() => {
      result.current.setCurrentPatientDbId("p1");
      result.current.setCurrentSessionId("s1");
    });
    await act(() => result.current.archivePatient("p1"));
    expect((writes()[0].payload as { archived_at: string }).archived_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    await act(() => result.current.deletePatient("p1"));
    expect(result.current.currentPatientDbId).toBeNull();
    expect(result.current.currentSessionId).toBeNull();
  });
});

describe("deletePatient — cancellazione reale (T4.9)", () => {
  const patientDeletes = () => fake.queries.filter((q) => q.table === "patients" && q.op === "delete");

  it("prima la Edge Function (Drive + indice + testi), poi — solo a esito riuscito — il paziente", async () => {
    const del = vi.fn((_body?: unknown) => ({ success: true, documents: 2, driveDeleted: 2, driveAlreadyGone: 0, failed: [] }));
    mockFetch({ "delete-patient-data": del });
    const { result } = await mounted();
    let r: Awaited<ReturnType<typeof result.current.deletePatient>> | null = null;
    await act(async () => void (r = await result.current.deletePatient("p1")));
    expect(r).toEqual({ ok: true });
    expect(del.mock.calls[0][0]).toEqual({ patientId: "p1" });
    expect(patientDeletes()).toHaveLength(1);
  });

  it("cancellazione parziale (alcuni file su Drive non cancellati): il paziente NON viene eliminato e l'esito è onesto", async () => {
    mockFetch({ "delete-patient-data": () => ({ success: false, documents: 2, driveDeleted: 1, driveAlreadyGone: 0, failed: [{ documentId: "d2", fileName: "b.pdf", error: "Drive: HTTP 500" }] }) });
    const { result } = await mounted();
    let r: Awaited<ReturnType<typeof result.current.deletePatient>> | null = null;
    await act(async () => void (r = await result.current.deletePatient("p1")));
    expect(r).toEqual({ ok: false, reason: "partial", failed: 1 });
    expect(patientDeletes()).toHaveLength(0);
  });

  it("funzione non raggiungibile o in errore (es. non ancora deployata): il paziente NON viene eliminato", async () => {
    mockFetch({ "delete-patient-data": () => new Response("{}", { status: 404 }) });
    const { result } = await mounted();
    let r: Awaited<ReturnType<typeof result.current.deletePatient>> | null = null;
    await act(async () => void (r = await result.current.deletePatient("p1")));
    expect(r).toEqual({ ok: false, reason: "service" });
    expect(patientDeletes()).toHaveLength(0);
  });

  it("senza sessione di accesso: nessuna chiamata e nessuna cancellazione", async () => {
    mockFetch({});
    const { result } = await mounted();
    fake.session = null;
    let r: Awaited<ReturnType<typeof result.current.deletePatient>> | null = null;
    await act(async () => void (r = await result.current.deletePatient("p1")));
    expect(r).toEqual({ ok: false, reason: "service" });
    expect(patientDeletes()).toHaveLength(0);
  });

  it("errore del database sul paziente dopo la cancellazione dei dati esterni → reason database (ritentabile: la funzione è idempotente)", async () => {
    mockFetch({ "delete-patient-data": () => ({ success: true, documents: 0, driveDeleted: 0, driveAlreadyGone: 0, failed: [] }) });
    const { result } = await mounted();
    const respond = fake.respond;
    fake.respond = (c) => (c.table === "patients" && c.op === "delete" ? { error: { message: "rls" } } : respond(c));
    let r: Awaited<ReturnType<typeof result.current.deletePatient>> | null = null;
    await act(async () => void (r = await result.current.deletePatient("p1")));
    expect(r).toEqual({ ok: false, reason: "database" });
  });
});

// Risultati tardivi (analisi, risposte AI) scritti nella sessione di ORIGINE, che può non essere quella aperta.
describe("updateSessionColumn", () => {
  const sessionReads = () => fake.queries.filter((q) => q.table === "sessions" && q.op === "select" && q.single);
  const sessionWrites = () => fake.queries.filter((q) => q.table === "sessions" && q.op === "update");

  /** Backend finto: riga di sessione con `messages` e `updated_at`; `conflicts` scritture condizionate falliscono (0 righe). */
  function row(messages: unknown[], { conflicts = 0 }: { conflicts?: number } = {}) {
    let left = conflicts;
    fake.respond = (c) => {
      if (c.table === "sessions" && c.single && c.op === "select") return { data: { messages, updated_at: "2025-01-01T00:00:00Z" } };
      if (c.table === "sessions" && c.op === "update") return left-- > 0 ? { data: [] } : undefined;
      return undefined;
    };
  }

  it("legge SOLO la colonna e updated_at, riscrive SOLO quella colonna con controllo su updated_at", async () => {
    row([{ role: "user", text: "q" }]);
    const { result } = await mounted();
    let ok = false;
    await act(async () => void (ok = await result.current.updateSessionColumn("s9", "messages", (cur) => [...cur, { role: "model", text: "r" }])));
    expect(ok).toBe(true);
    expect(sessionReads()[0].columns).toBe("messages, updated_at"); // niente altri jsonb pesanti
    const write = sessionWrites()[0];
    expect(write.payload).toEqual({ messages: [{ role: "user", text: "q" }, { role: "model", text: "r" }] });
    expect(write.filters).toEqual(expect.arrayContaining([["eq", "id", "s9"], ["eq", "user_id", "user-1"], ["eq", "updated_at", "2025-01-01T00:00:00Z"]]));
  });

  it("se la riga cambia fra lettura e scrittura (0 righe) rilegge e riapplica, senza perdere il risultato", async () => {
    row([{ role: "user", text: "q" }], { conflicts: 1 });
    const { result } = await mounted();
    let ok = false;
    await act(async () => void (ok = await result.current.updateSessionColumn("s9", "messages", (cur) => [...cur, { role: "model", text: "r" }])));
    expect(ok).toBe(true);
    expect(sessionReads()).toHaveLength(2);
    expect(sessionWrites()).toHaveLength(2);
  });

  /** Riga versionata come nel database: la scrittura condizionata trova la riga solo se `updated_at` è ancora quello letto. */
  function versionedRow(initial: { messages: unknown[]; updated_at: string | null }, onFirstRead?: (row: { messages: unknown[]; updated_at: string | null }) => void) {
    const row = { ...initial };
    let first = true;
    fake.respond = (c) => {
      if (c.table !== "sessions") return undefined;
      if (c.op === "select" && c.single) {
        const snapshot = { ...row }; // quello che il chiamante legge
        if (first) {
          first = false;
          onFirstRead?.(row); // un altro scrittore modifica la riga DOPO questa lettura
        }
        return { data: snapshot };
      }
      if (c.op === "update") {
        const eq = c.filters.find((f) => f[0] === "eq" && f[1] === "updated_at");
        const isNull = c.filters.find((f) => f[0] === "is" && f[1] === "updated_at");
        const matches = eq ? row.updated_at === eq[2] : isNull ? row.updated_at === null : true;
        if (!matches) return { data: [] };
        Object.assign(row, c.payload, { updated_at: `v${Math.random()}` });
        return undefined;
      }
      return undefined;
    };
    return row;
  }

  it("concorrenza vera: se un altro scrittore modifica la riga fra lettura e scrittura, la sua modifica NON viene persa", async () => {
    const row = versionedRow({ messages: [{ role: "user", text: "q" }], updated_at: "v1" }, (r) => {
      r.messages = [{ role: "user", text: "q" }, { role: "model", text: "scritto da un altro" }];
      r.updated_at = "v2";
    });
    const { result } = await mounted();
    let ok = false;
    await act(async () => void (ok = await result.current.updateSessionColumn("s9", "messages", (cur) => [...cur, { role: "model", text: "r" }])));
    expect(ok).toBe(true);
    expect((row.messages as Array<{ text: string }>).map((m) => m.text)).toEqual(["q", "scritto da un altro", "r"]); // entrambe presenti
    expect(sessionWrites()).toHaveLength(2); // la prima scrittura (su v1) è stata rifiutata e rifatta su v2
  });

  it("updated_at nullo: la concorrenza ottimistica vale comunque (.is(null)) e la scrittura riesce se la riga è ancora senza timestamp", async () => {
    const row = versionedRow({ messages: [], updated_at: null });
    const { result } = await mounted();
    let ok = false;
    await act(async () => void (ok = await result.current.updateSessionColumn("s9", "messages", () => [{ role: "model", text: "r" }])));
    expect(ok).toBe(true);
    expect(sessionWrites()[0].filters).toContainEqual(["is", "updated_at", null]);
    expect(row.messages).toEqual([{ role: "model", text: "r" }]);
  });

  it("updated_at nullo e riga modificata da un altro nel frattempo: non sovrascrive, rilegge", async () => {
    const row = versionedRow({ messages: [], updated_at: null }, (r) => {
      r.messages = [{ role: "model", text: "altro" }];
      r.updated_at = "v2";
    });
    const { result } = await mounted();
    await act(async () => void (await result.current.updateSessionColumn("s9", "messages", (cur) => [...cur, { role: "model", text: "r" }])));
    expect((row.messages as Array<{ text: string }>).map((m) => m.text)).toEqual(["altro", "r"]);
  });

  it("dopo 3 conflitti rinuncia e restituisce false (il chiamante ha un ripiego)", async () => {
    row([], { conflicts: 99 });
    const { result } = await mounted();
    let ok = true;
    await act(async () => void (ok = await result.current.updateSessionColumn("s9", "messages", (cur) => cur)));
    expect(ok).toBe(false);
    expect(sessionWrites()).toHaveLength(3);
  });

  it("sessione illeggibile o inesistente, errore di scrittura, nessun utente: false e nessuna scrittura distruttiva", async () => {
    const { result } = await mounted();
    fake.respond = (c) => (c.table === "sessions" && c.single ? { error: { message: "x" } } : undefined);
    let ok = true;
    await act(async () => void (ok = await result.current.updateSessionColumn("s9", "messages", (cur) => cur)));
    expect(ok).toBe(false);
    fake.respond = (c) => (c.table === "sessions" && c.single ? { data: null } : undefined);
    await act(async () => void (ok = await result.current.updateSessionColumn("s9", "messages", (cur) => cur)));
    expect(ok).toBe(false);
    expect(sessionWrites()).toHaveLength(0);

    row([]);
    fake.respond = ((prev) => (c) => (c.table === "sessions" && c.op === "update" ? { error: { message: "rete" } } : prev(c)))(fake.respond);
    await act(async () => void (ok = await result.current.updateSessionColumn("s9", "messages", (cur) => cur)));
    expect(ok).toBe(false);

    const anon = await mounted(null);
    await act(async () => void (ok = await anon.result.current.updateSessionColumn("s9", "messages", (cur) => cur)));
    expect(ok).toBe(false);
  });
});

describe("saveSession — versione della riga e conflitti fra schede (T2.7)", () => {
  /** Riga versionata: il database fa trovare la riga alla scrittura condizionata solo se `updated_at` è ancora quello letto. */
  function versioned(initial: { messages: unknown[]; updated_at: string | null }) {
    const row = { ...initial, id: "s1", patient_id: "p1" };
    let n = 0;
    fake.respond = (c) => {
      if (c.table !== "sessions") return c.op === "select" && !c.single ? { data: [] } : undefined;
      if (c.op === "select" && c.single) return { data: { ...row } };
      if (c.op === "update") {
        const eq = c.filters.find((f) => f[0] === "eq" && f[1] === "updated_at");
        const isNull = c.filters.find((f) => f[0] === "is" && f[1] === "updated_at");
        if (eq && row.updated_at !== eq[2]) return { data: [] };
        if (isNull && row.updated_at !== null) return { data: [] };
        Object.assign(row, c.payload, { updated_at: `v${++n + 1}` });
        return { data: [{ id: "s1", updated_at: row.updated_at }] };
      }
      return undefined;
    };
    return row;
  }
  const sessionUpdates = () => fake.queries.filter((q) => q.table === "sessions" && q.op === "update");

  it("la scrittura è condizionata alla versione letta; riuscita, la versione avanza (nessun falso conflitto con sé stessi)", async () => {
    versioned({ messages: [], updated_at: "v1" });
    const { result } = await mounted();
    await act(async () => void (await result.current.loadSessionFull("s1", { apply: false })));
    let ok = false;
    await act(async () => void (ok = await result.current.saveSession("s1", { messages: [{ role: "user", text: "a" }] })));
    await act(async () => void (ok = ok && (await result.current.saveSession("s1", { messages: [{ role: "user", text: "b" }] }))));
    expect(ok).toBe(true);
    expect(sessionUpdates()[0].filters).toContainEqual(["eq", "updated_at", "v1"]);
    expect(sessionUpdates()[1].filters).toContainEqual(["eq", "updated_at", "v2"]);
    expect(result.current.conflictSid).toBeNull();
  });

  it("un'altra scheda ha scritto: nessuna sovrascrittura, conflitto segnalato, ulteriori salvataggi sospesi (nessuna richiesta)", async () => {
    const row = versioned({ messages: [], updated_at: "v1" });
    const { result } = await mounted();
    await act(async () => void (await result.current.loadSessionFull("s1", { apply: false })));
    row.messages = [{ role: "user", text: "altra scheda" }];
    row.updated_at = "v9";
    let ok = true;
    await act(async () => void (ok = await result.current.saveSession("s1", { messages: [{ role: "user", text: "mia" }] })));
    expect(ok).toBe(false);
    expect(row.messages).toEqual([{ role: "user", text: "altra scheda" }]);
    expect(result.current.conflictSid).toBe("s1");
    const requests = sessionUpdates().length;
    await act(async () => void (await result.current.saveSession("s1", { messages: [{ role: "user", text: "ancora" }] })));
    expect(sessionUpdates().length).toBe(requests); // sospeso: nemmeno una richiesta
  });

  it("riletta la sessione il conflitto si risolve (markConflict(null) + nuova lettura) e si salva di nuovo", async () => {
    const row = versioned({ messages: [], updated_at: "v1" });
    const { result } = await mounted();
    await act(async () => void (await result.current.loadSessionFull("s1", { apply: false })));
    row.updated_at = "v9";
    await act(async () => void (await result.current.saveSession("s1", { messages: [] })));
    expect(result.current.conflictSid).toBe("s1");
    await act(async () => {
      await result.current.loadSessionFull("s1", { apply: false });
      result.current.markConflict(null);
    });
    let ok = false;
    await act(async () => void (ok = await result.current.saveSession("s1", { messages: [{ role: "user", text: "x" }] })));
    expect(ok).toBe(true);
  });

  it("updated_at NULLO: il confronto è IS NULL e una modifica esterna è comunque un conflitto", async () => {
    const row = versioned({ messages: [], updated_at: null });
    const { result } = await mounted();
    await act(async () => void (await result.current.loadSessionFull("s1", { apply: false })));
    row.updated_at = "v5"; // l'altra scheda scrive: il trigger assegna un timestamp
    let ok = true;
    await act(async () => void (ok = await result.current.saveSession("s1", { messages: [{ role: "user", text: "mia" }] })));
    expect(sessionUpdates()[0].filters).toContainEqual(["is", "updated_at", null]);
    expect(ok).toBe(false);
    expect(result.current.conflictSid).toBe("s1");
  });

  it("zero righe aggiornate senza versione conosciuta = non salvato (false), non un successo", async () => {
    fake.respond = (c) => (c.table === "sessions" && c.op === "update" ? { data: [] } : c.op === "select" && !c.single ? { data: [] } : undefined);
    const { result } = await mounted();
    let ok = true;
    await act(async () => void (ok = await result.current.saveSession("sconosciuta", { messages: [] })));
    expect(ok).toBe(false);
    expect(result.current.conflictSid).toBeNull(); // non è un conflitto: la riga non c'è
  });

  it("dopo una scrittura mirata (updateSessionColumn) la versione locale è superata: salvare altro richiede di rileggere (conflitto)", async () => {
    versioned({ messages: [], updated_at: "v1" });
    const { result } = await mounted();
    await act(async () => void (await result.current.loadSessionFull("s1", { apply: false })));
    await act(async () => void (await result.current.updateSessionColumn("s1", "messages", () => [{ role: "model", text: "tardiva" }])));
    let ok = true;
    await act(async () => void (ok = await result.current.saveSession("s1", { files: [] })));
    expect(ok).toBe(false);
    expect(result.current.conflictSid).toBe("s1");
  });
});

describe("query mirate sulle sessioni (T2.8, T2.9)", () => {
  it("T2.8: la sessione più recente di UN paziente si cerca con una query da 1 riga, ordinata per recency", async () => {
    fake.respond = (c) => (c.table === "sessions" && c.op === "select" && c.filters.some((f) => f[1] === "patient_id") ? { data: [{ id: "s-ultima" }] } : { data: [] });
    const { result } = await mounted();
    let id: string | null | undefined;
    await act(async () => void (id = await result.current.latestSessionIdForPatient("p1")));
    expect(id).toBe("s-ultima");
    const q = fake.queries.filter((x) => x.table === "sessions" && x.filters.some((f) => f[1] === "patient_id")).at(-1)!;
    expect(q.columns).toBe("id");
    expect(q.filters).toEqual([["eq", "user_id", "user-1"], ["eq", "patient_id", "p1"], ["order", "updated_at", { ascending: false }], ["limit", 1]]);
  });

  it("T2.8: nessuna sessione → null; errore di lettura → undefined (non si confonde con «nessuna sessione»)", async () => {
    fake.respond = (c) => (c.table === "sessions" && c.filters.some((f) => f[1] === "patient_id") ? { data: [] } : { data: [] });
    const { result } = await mounted();
    let id: string | null | undefined = "x";
    await act(async () => void (id = await result.current.latestSessionIdForPatient("p1")));
    expect(id).toBeNull();
    fake.respond = (c) => (c.table === "sessions" && c.filters.some((f) => f[1] === "patient_id") ? { error: { message: "rete" } } : { data: [] });
    await act(async () => void (id = await result.current.latestSessionIdForPatient("p1")));
    expect(id).toBeUndefined();
  });

  it("T2.9: la lista della home (100 righe da 3 colonne) pesa meno di quella precedente (50 righe da 9 colonne)", () => {
    const row = { id: "0f8fad5b-d9cb-469f-a165-70867728950e", patient_id: "7c9e6679-7425-40de-944b-e07fc1f90ae7", updated_at: "2026-10-13T10:00:00.123456+00:00" };
    const old = { ...row, patient_name: "Mario Rossi", session_name: null, anonymizer_patient_id: "PZ-001", anonymizer_first_name: "Mario", anonymizer_last_name: "Rossi", created_at: "2026-10-01T10:00:00.123456+00:00" };
    const bytes = (rows: unknown[]) => JSON.stringify(rows).length;
    expect(bytes(Array(100).fill(row))).toBeLessThan(bytes(Array(50).fill(old)));
  });
});

describe("stripPersistedFileBytes", () => {
  it("svuota data/previewUrl solo per i file con driveFileId", () => {
    const f: FileData = { id: "a", name: "a", mimeType: "x", data: "B", previewUrl: "u" };
    expect(stripPersistedFileBytes(f)).toBe(f);
    expect(stripPersistedFileBytes({ ...f, driveFileId: "d" })).toMatchObject({ data: "", previewUrl: "" });
  });
});
