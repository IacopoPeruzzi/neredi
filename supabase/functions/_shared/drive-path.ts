// S11: un file di Drive è dell'utente solo se discende da /DiDi_Next/{userId}/{patientId}/ (stessa regola di delete-patient-data).
// L'appartenenza si prova sul percorso reale in Drive, NON su `patient_documents.drive_file_id`, che il client può scrivere.
// Senza import né rete (la lettura dei metadati è iniettata): si prova offline con Vitest.

export const DRIVE_ROOT_FOLDER = "DiDi_Next";

export type DriveMeta = { name: string; parents?: string[] };
/** Metadati di un file/cartella: "gone" = 404, null = non leggibili (errore). */
export type GetDriveMeta = (id: string) => Promise<DriveMeta | "gone" | null>;

/** owned = del chiamante · gone = già cancellato · denied = esiste ma non è suo · error = non verificabile (chiuso per difetto) */
export type DriveOwnership = "owned" | "gone" | "denied" | "error";

export async function driveOwnership(rawGetMeta: GetDriveMeta, fileId: string, userId: string): Promise<DriveOwnership> {
  // Un'eccezione (rete, JSON non valido) vale «non verificabile»: error, mai una cancellazione né un 500 generico.
  const getMeta: GetDriveMeta = async (id) => {
    try {
      return await rawGetMeta(id);
    } catch {
      return null;
    }
  };
  const file = await getMeta(fileId);
  if (file === "gone") return "gone";
  if (!file) return "error";
  // Risalita: cartella paziente → cartella utente → radice. Un livello mancante o con nome diverso = non suo.
  const names: string[] = [];
  let current = file.parents?.[0];
  for (let level = 0; level < 3; level++) {
    if (!current) return "denied";
    const folder = await getMeta(current);
    if (folder === "gone") return "denied";
    if (!folder) return "error";
    names.push(folder.name);
    current = folder.parents?.[0];
  }
  const [patient, user, root] = names;
  return patient && user === userId && root === DRIVE_ROOT_FOLDER ? "owned" : "denied";
}
