// Logica pura della cancellazione reale dei dati di un paziente (T4.9). Nessuna dipendenza da Deno né da rete: le operazioni
// esterne (database, Drive) sono iniettate, così la logica si prova con test offline (core.test.ts).
//
// Regole:
//  - si lavora SOLO sui documenti del paziente dell'utente (la lista arriva da patient_documents già filtrata per utente);
//  - un documento si considera cancellato solo se il file su Drive è sparito (cancellato ora o già assente) E la
//    cancellazione di indice, testo e record è riuscita; altrimenti il suo record RESTA, così un nuovo tentativo sa cosa manca;
//  - se TUTTO è riuscito si eliminano anche i chunk RAG rimasti per il paziente (anche orfani di documenti già spariti);
//  - l'elenco si rilegge a ogni passata finché non compaiono più documenti nuovi: copre sia un limite di righe del server
//    sia documenti registrati mentre si cancella (finestra ridotta, non eliminata: serve uno stato di cancellazione nel DB);
//  - c'è un tetto di tempo: allo scadere si risponde con un fallimento ritentabile invece di essere interrotti a metà;
//  - a successo pieno si prova a togliere la cartella (vuota) del paziente su Drive; è best-effort e non cambia l'esito;
//  - nessuna cancellazione del paziente qui: la fa il client solo a esito pienamente riuscito.

export interface PatientDoc {
  id: string;
  fileName: string | null;
  driveFileId: string | null;
}

export type DriveResult = "deleted" | "gone" | { error: string };

/** Cartelle da cui un file di Drive deve discendere per essere di questo utente e di questo paziente: /DiDi_Next/{userId}/{patientId}/ */
export const DRIVE_ROOT_FOLDER = "DiDi_Next";
export function isOwnedDrivePath(folderNames: { patient: string | null; user: string | null; root: string | null }, userId: string, patientId: string): boolean {
  return folderNames.patient === patientId && folderNames.user === userId && folderNames.root === DRIVE_ROOT_FOLDER;
}

export interface DeleteDeps {
  listDocuments(): Promise<PatientDoc[]>;
  /** Millisecondi trascorsi (iniettato per i test). */
  now?(): number;
  deleteDriveFile(fileId: string): Promise<DriveResult>;
  /** Cancella indice RAG, testo e record dei documenti indicati. Lancia in caso di errore. */
  deleteDocumentData(documentIds: string[]): Promise<void>;
  /** Cancella tutti i chunk RAG rimasti per il paziente (anche di documenti che non esistono più). Lancia in caso di errore. */
  deletePatientChunks(): Promise<void>;
  /** Cancella la cartella (vuota) del paziente su Drive. true = cancellata, false = non c'era o non è vuota/non è sua. Lancia in caso di errore. */
  deletePatientFolder?(): Promise<boolean>;
}

export interface DeleteReport {
  success: boolean;
  documents: number;
  driveDeleted: number;
  driveAlreadyGone: number;
  failed: Array<{ documentId: string; fileName: string | null; error: string }>;
  /** Pulizia finale della cartella vuota del paziente su Drive: solo a cancellazione riuscita; un suo fallimento NON cambia `success`. */
  folderDeleted?: boolean;
  folderError?: string;
}

const MAX_PASSES = 20;
const TIME_BUDGET_MS = 100_000;

export async function deletePatientData(deps: DeleteDeps): Promise<DeleteReport> {
  const now = deps.now ?? (() => Date.now());
  const started = now();
  const report: DeleteReport = { success: false, documents: 0, driveDeleted: 0, driveAlreadyGone: 0, failed: [] };
  const attempted = new Set<string>();
  let incomplete = false;

  const outOfTime = () => now() - started > TIME_BUDGET_MS;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    if (outOfTime()) {
      incomplete = true;
      break;
    }
    const fresh = (await deps.listDocuments()).filter((d) => !attempted.has(d.id));
    if (fresh.length === 0) break;
    if (pass === MAX_PASSES - 1) incomplete = true; // ancora documenti nuovi all'ultima passata
    for (const doc of fresh) {
      if (outOfTime()) {
        incomplete = true;
        break;
      }
      attempted.add(doc.id);
      report.documents++;
      if (doc.driveFileId) {
        let result: DriveResult;
        try {
          result = await deps.deleteDriveFile(doc.driveFileId);
        } catch (e) {
          result = { error: (e as Error).message };
        }
        if (typeof result === "object") {
          report.failed.push({ documentId: doc.id, fileName: doc.fileName, error: `Drive: ${result.error}`.slice(0, 300) });
          continue; // il record resta: il prossimo tentativo riprova questo file
        }
        if (result === "deleted") report.driveDeleted++;
        else report.driveAlreadyGone++;
      }
      try {
        await deps.deleteDocumentData([doc.id]);
      } catch (e) {
        report.failed.push({ documentId: doc.id, fileName: doc.fileName, error: `Database: ${(e as Error).message}`.slice(0, 300) });
      }
    }
    if (incomplete) break;
  }
  if (incomplete) {
    report.failed.push({
      documentId: "*",
      fileName: null,
      error: outOfTime() ? "Tempo esaurito: riprova per completare." : "Troppi documenti da cancellare in una sola richiesta: riprova.",
    });
  } else if (outOfTime()) {
    // L'ultima operazione ha sforato il tempo: niente pulizia finale, si risponde con un esito ritentabile.
    report.failed.push({ documentId: "*", fileName: null, error: "Tempo esaurito: riprova per completare." });
  }

  if (report.failed.length === 0) {
    try {
      await deps.deletePatientChunks();
      report.success = true;
    } catch (e) {
      report.failed.push({ documentId: "*", fileName: null, error: `Indice: ${(e as Error).message}`.slice(0, 300) });
    }
  }
  // Cartella vuota del paziente: solo dopo il successo pieno e entro il tempo. È cosmetica (nessun dato dentro), quindi un
  // errore qui si segnala ma non fa fallire l'eliminazione, che il client altrimenti bloccherebbe per niente.
  if (report.success && deps.deletePatientFolder && !outOfTime()) {
    try {
      report.folderDeleted = await deps.deletePatientFolder();
    } catch (e) {
      report.folderDeleted = false;
      report.folderError = (e as Error).message.slice(0, 300);
    }
  }
  return report;
}
