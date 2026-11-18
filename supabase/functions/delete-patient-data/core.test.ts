import { describe, it, expect } from "vitest";
import { deletePatientData, isOwnedDrivePath, DRIVE_ROOT_FOLDER, type DeleteDeps, type DriveResult, type PatientDoc } from "./core";

/** Dipendenze finte che registrano le chiamate nell'ordine. */
function setup(docs: PatientDoc[], opts: { drive?: Record<string, DriveResult | Error>; dbFailsFor?: string[]; chunksFail?: boolean } = {}) {
  const calls: string[] = [];
  const deps: DeleteDeps = {
    async listDocuments() {
      return docs;
    },
    async deleteDriveFile(fileId) {
      calls.push(`drive:${fileId}`);
      const r = opts.drive?.[fileId] ?? "deleted";
      if (r instanceof Error) throw r;
      return r;
    },
    async deleteDocumentData(ids) {
      calls.push(`data:${ids.join(",")}`);
      if (ids.some((id) => opts.dbFailsFor?.includes(id))) throw new Error("rls");
    },
    async deletePatientChunks() {
      calls.push("chunks");
      if (opts.chunksFail) throw new Error("timeout");
    },
  };
  return { deps, calls };
}

const doc = (id: string, drive: string | null = `drive-${id}-0123456789`): PatientDoc => ({ id, fileName: `${id}.pdf`, driveFileId: drive });

describe("deletePatientData", () => {
  it("tutto riuscito: Drive, indice+testo+record per ogni documento, poi i chunk del paziente; success=true", async () => {
    const { deps, calls } = setup([doc("a"), doc("b")]);
    const r = await deletePatientData(deps);
    expect(r).toEqual({ success: true, documents: 2, driveDeleted: 2, driveAlreadyGone: 0, failed: [] });
    expect(calls).toEqual(["drive:drive-a-0123456789", "data:a", "drive:drive-b-0123456789", "data:b", "chunks"]);
  });

  it("file già assente su Drive (404) = successo, conteggiato a parte (ritentare è innocuo)", async () => {
    const { deps } = setup([doc("a")], { drive: { "drive-a-0123456789": "gone" } });
    const r = await deletePatientData(deps);
    expect(r).toMatchObject({ success: true, driveDeleted: 0, driveAlreadyGone: 1 });
  });

  it("documento senza file su Drive (upload mai riuscito): si cancellano solo indice, testo e record", async () => {
    const { deps, calls } = setup([doc("a", null)]);
    const r = await deletePatientData(deps);
    expect(r.success).toBe(true);
    expect(calls).toEqual(["data:a", "chunks"]);
  });

  it("Drive fallisce per un file: il suo record RESTA (nessun data:…), gli altri si cancellano, success=false e niente pulizia finale dei chunk", async () => {
    const { deps, calls } = setup([doc("a"), doc("b")], { drive: { "drive-a-0123456789": { error: "HTTP 500" } } });
    const r = await deletePatientData(deps);
    expect(r.success).toBe(false);
    expect(r.failed).toEqual([{ documentId: "a", fileName: "a.pdf", error: "Drive: HTTP 500" }]);
    expect(calls).toEqual(["drive:drive-a-0123456789", "drive:drive-b-0123456789", "data:b"]); // niente data:a, niente chunks
  });

  it("eccezione di rete su Drive = fallimento di quel documento, non della funzione", async () => {
    const { deps } = setup([doc("a")], { drive: { "drive-a-0123456789": new Error("fetch failed") } });
    const r = await deletePatientData(deps);
    expect(r.success).toBe(false);
    expect(r.failed[0].error).toContain("fetch failed");
  });

  it("errore del database dopo Drive: il documento è segnalato (il file su Drive è già andato; il ritentativo lo troverà «gone»)", async () => {
    const { deps } = setup([doc("a")], { dbFailsFor: ["a"] });
    const r = await deletePatientData(deps);
    expect(r.success).toBe(false);
    expect(r.failed[0]).toMatchObject({ documentId: "a", error: "Database: rls" });
    expect(r.driveDeleted).toBe(1);
  });

  it("pulizia finale dei chunk fallita → success=false (il paziente non va cancellato dal client)", async () => {
    const { deps } = setup([doc("a")], { chunksFail: true });
    const r = await deletePatientData(deps);
    expect(r.success).toBe(false);
    expect(r.failed).toEqual([{ documentId: "*", fileName: null, error: "Indice: timeout" }]);
  });

  it("paziente senza documenti: success, ma i chunk orfani si ripuliscono comunque", async () => {
    const { deps, calls } = setup([]);
    const r = await deletePatientData(deps);
    expect(r).toMatchObject({ success: true, documents: 0 });
    expect(calls).toEqual(["chunks"]);
  });

  it("un messaggio di errore lunghissimo viene troncato (non finisce intero nella risposta)", async () => {
    const { deps } = setup([doc("a")], { drive: { "drive-a-0123456789": { error: "x".repeat(2000) } } });
    const r = await deletePatientData(deps);
    expect(r.failed[0].error.length).toBeLessThanOrEqual(300);
  });
});

describe("deletePatientData — passate, limiti del server, concorrenza e tempo", () => {
  /** Database finto con un tetto di righe per lettura (come PostgREST): i documenti cancellati spariscono dall'elenco. */
  function cappedDb(initial: PatientDoc[], cap: number, hooks: { afterList?: (db: PatientDoc[]) => void; now?: () => number } = {}) {
    const db = [...initial];
    const calls: string[] = [];
    const deps: DeleteDeps = {
      async listDocuments() {
        const page = db.slice(0, cap);
        hooks.afterList?.(db);
        return page;
      },
      async deleteDriveFile(id) {
        calls.push(`drive:${id}`);
        return "deleted";
      },
      async deleteDocumentData(ids) {
        for (const id of ids) db.splice(db.findIndex((d) => d.id === id), 1);
        calls.push(`data:${ids}`);
      },
      async deletePatientChunks() {
        calls.push("chunks");
      },
      now: hooks.now,
    };
    return { deps, calls, db };
  }

  it("più documenti del tetto di righe del server: si procede a passate finché l'elenco è vuoto (nessun file lasciato su Drive)", async () => {
    const docs = Array.from({ length: 7 }, (_, i) => doc(`d${i}`));
    const { deps, db } = cappedDb(docs, 3);
    const r = await deletePatientData(deps);
    expect(r).toMatchObject({ success: true, documents: 7, driveDeleted: 7 });
    expect(db).toHaveLength(0);
  });

  it("un documento registrato MENTRE si cancella viene preso dalla passata successiva", async () => {
    let added = false;
    const { deps, db, calls } = cappedDb([doc("a")], 10, {
      afterList: (list) => {
        if (!added) {
          added = true;
          list.push(doc("nuovo")); // un'altra scheda registra un documento dopo la prima lettura
        }
      },
    });
    const r = await deletePatientData(deps);
    expect(r).toMatchObject({ success: true, documents: 2 });
    expect(calls).toContain("drive:drive-nuovo-0123456789");
    expect(db).toHaveLength(0);
  });

  it("un documento fallito non genera passate infinite: resta in elenco ma non viene ritentato nella stessa richiesta", async () => {
    const { deps, calls } = setup([doc("a")], { drive: { "drive-a-0123456789": { error: "HTTP 500" } } });
    const r = await deletePatientData(deps);
    expect(r.success).toBe(false);
    expect(calls.filter((c) => c.startsWith("drive:"))).toHaveLength(1);
  });

  it("tempo esaurito: risposta ritentabile (success=false) invece di un'interruzione a metà", async () => {
    let t = 0;
    const docs = [doc("a"), doc("b")];
    const { deps, calls } = cappedDb(docs, 10, { now: () => (t += 60_000) }); // ogni lettura dell'orologio avanza di 60 s
    const r = await deletePatientData(deps);
    expect(r.success).toBe(false);
    expect(r.failed.some((f) => f.error.includes("Tempo esaurito"))).toBe(true);
    expect(calls).not.toContain("chunks"); // niente pulizia finale se incompleto
  });

  it("l'ultimo documento sfora il tempo: niente pulizia finale e success=false (anche se tutte le cancellazioni sono riuscite)", async () => {
    let t = 0;
    const calls: string[] = [];
    const deps: DeleteDeps = {
      now: () => t,
      async listDocuments() {
        return [doc("a")];
      },
      async deleteDriveFile() {
        t += 150_000; // l'unico DELETE su Drive dura più del budget
        return "deleted";
      },
      async deleteDocumentData() {
        calls.push("data");
      },
      async deletePatientChunks() {
        calls.push("chunks");
      },
    };
    const r = await deletePatientData(deps);
    expect(r.success).toBe(false);
    expect(r.failed.at(-1)?.error).toContain("Tempo esaurito");
    expect(calls).toEqual(["data"]); // il record del documento già cancellato su Drive si chiude, ma i chunk finali no
  });

  it("budget già scaduto prima della rilettura dell'elenco → si ferma", async () => {
    let t = 0;
    const { deps } = cappedDb([doc("a"), doc("b")], 1, { now: () => (t += 70_000) });
    const r = await deletePatientData(deps);
    expect(r.success).toBe(false);
  });

  it("documenti nuovi in continuazione oltre il tetto di passate → fallimento ritentabile", async () => {
    let n = 0;
    const { deps } = cappedDb([doc("seed")], 10, { afterList: (list) => void list.push(doc(`x${n++}`)) });
    const r = await deletePatientData(deps);
    expect(r.success).toBe(false);
    expect(r.failed.at(-1)?.error).toContain("Troppi documenti");
  });
});

describe("cartella del paziente su Drive", () => {
  const withFolder = (docs: PatientDoc[], folder: () => Promise<boolean>, opts: Parameters<typeof setup>[1] = {}) => {
    const s = setup(docs, opts);
    s.deps.deletePatientFolder = async () => {
      s.calls.push("folder");
      return folder();
    };
    return s;
  };

  it("a successo pieno la cartella si cancella dopo i chunk", async () => {
    const { deps, calls } = withFolder([doc("a")], async () => true);
    const r = await deletePatientData(deps);
    expect(r).toMatchObject({ success: true, folderDeleted: true });
    expect(calls).toEqual(["drive:drive-a-0123456789", "data:a", "chunks", "folder"]);
  });

  it("paziente senza documenti: si prova comunque a togliere la cartella", async () => {
    const { deps, calls } = withFolder([], async () => true);
    expect((await deletePatientData(deps)).folderDeleted).toBe(true);
    expect(calls).toEqual(["chunks", "folder"]);
  });

  it("se qualcosa è fallito la cartella NON si tocca", async () => {
    const { deps, calls } = withFolder([doc("a")], async () => true, { drive: { "drive-a-0123456789": { error: "HTTP 500" } } });
    const r = await deletePatientData(deps);
    expect(r.success).toBe(false);
    expect(r.folderDeleted).toBeUndefined();
    expect(calls).not.toContain("folder");
  });

  it("cartella non vuota o non sua: success resta true, folderDeleted=false", async () => {
    const { deps } = withFolder([doc("a")], async () => false);
    expect(await deletePatientData(deps)).toMatchObject({ success: true, folderDeleted: false });
  });

  it("errore sulla cartella: l'eliminazione riesce lo stesso, l'errore è riportato", async () => {
    const { deps } = withFolder([doc("a")], async () => {
      throw new Error("HTTP 500");
    });
    expect(await deletePatientData(deps)).toMatchObject({ success: true, folderDeleted: false, folderError: "HTTP 500" });
  });

  it("tempo esaurito dopo la pulizia dei chunk: la cartella si salta (si riprova alla prossima richiesta)", async () => {
    let t = 0;
    const s = withFolder([doc("a")], async () => true);
    s.deps.now = () => t;
    const chunks = s.deps.deletePatientChunks;
    s.deps.deletePatientChunks = async () => {
      await chunks();
      t = 200_000;
    };
    const r = await deletePatientData(s.deps);
    expect(r.success).toBe(true);
    expect(s.calls).not.toContain("folder");
  });
});

describe("isOwnedDrivePath", () => {
  it("vale solo per /DiDi_Next/{userId}/{patientId}/: utente, paziente e radice devono coincidere", () => {
    const ok = { patient: "p1", user: "u1", root: DRIVE_ROOT_FOLDER };
    expect(isOwnedDrivePath(ok, "u1", "p1")).toBe(true);
    expect(isOwnedDrivePath({ ...ok, user: "u2" }, "u1", "p1")).toBe(false); // file di un altro utente
    expect(isOwnedDrivePath({ ...ok, patient: "p2" }, "u1", "p1")).toBe(false); // file di un altro paziente
    expect(isOwnedDrivePath({ ...ok, root: "Altro" }, "u1", "p1")).toBe(false);
    expect(isOwnedDrivePath({ patient: null, user: null, root: null }, "u1", "p1")).toBe(false); // risalita non completata
  });
});
