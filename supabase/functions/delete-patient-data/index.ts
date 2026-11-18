// Supabase Edge Function: /functions/v1/delete-patient-data
// Cancellazione REALE dei dati di un paziente: file originali su Google Drive + indice RAG (document_chunks) + testi
// (document_texts) + record (patient_documents). NON cancella il paziente né le sessioni: lo fa il client (DELETE su
// patients, con cascade) solo se questa funzione risponde success=true. Così un fallimento parziale è visibile e ritentabile.
//
// Auth: JWT utente (Authorization: Bearer <access_token>). Tutte le operazioni sul database passano da un client con il
// token dell'UTENTE (RLS attiva) e sono comunque filtrate esplicitamente per user_id e patient_id: la funzione non usa
// la service role e non può toccare dati di altri utenti. Su Drive si cancellano SOLO i file i cui id risultano in
// patient_documents di questo utente per questo paziente (a differenza di drive-delete, che accetta qualunque fileId).
//
// Body: { patientId: string }
// Output: { success, documents, driveDeleted, driveAlreadyGone, failed: [{ documentId, fileName, error }] }
//   success=false (HTTP 200) = cancellazione parziale: i documenti in `failed` sono ancora presenti, si può ritentare.
// A successo pieno mette nel cestino anche la cartella (vuota) del paziente su Drive, solo se risale a DiDi_Next/{utente}/; è best-effort
// (`folderDeleted`/`folderError` nel resoconto) e non cambia `success`.
// Idempotente. Non elimina file orfani su Drive che non sono più in patient_documents (pulizia storica: fuori scope).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { deletePatientData, isOwnedDrivePath, type DriveResult } from "./core.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const GOOGLE_CLIENT_ID = Deno.env.get("GOOGLE_DRIVE_CLIENT_ID") ?? "";
const GOOGLE_CLIENT_SECRET = Deno.env.get("GOOGLE_DRIVE_CLIENT_SECRET") ?? "";
const GOOGLE_REFRESH_TOKEN = Deno.env.get("GOOGLE_DRIVE_REFRESH_TOKEN") ?? "";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

function corsJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

async function getAccessToken(signal?: AbortSignal): Promise<string> {
  const resp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
      refresh_token: GOOGLE_REFRESH_TOKEN,
      grant_type: "refresh_token",
    }),
  });
  if (!resp.ok) throw new Error(`OAuth2 refresh failed: ${resp.status}`);
  const data = await resp.json();
  if (!data?.access_token) throw new Error("OAuth2 refresh: access_token mancante");
  return data.access_token as string;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return corsJson({ error: "Method not allowed" }, 405);

  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REFRESH_TOKEN) {
    return corsJson({ error: "Drive non configurato: secrets GOOGLE_DRIVE_* mancanti." }, 500);
  }

  // 1) Utente dal JWT.
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return corsJson({ error: "Autenticazione richiesta." }, 401);
  const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: { user }, error: authError } = await authClient.auth.getUser(token);
  if (authError || !user) return corsJson({ error: "Autenticazione richiesta." }, 401);

  // 2) Body.
  let body: { patientId?: unknown };
  try {
    body = await req.json();
  } catch {
    return corsJson({ error: "Body JSON non valido." }, 400);
  }
  const patientId = typeof body?.patientId === "string" ? body.patientId.trim() : "";
  if (!patientId || patientId.length > 100) return corsJson({ error: "Campo 'patientId' richiesto." }, 400);

  // 3) Client con il token dell'UTENTE: la RLS vale anche qui (nessuna service role).
  const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: `Bearer ${token}` } } });

  // Tetto di tempo per TUTTA la richiesta: allo scadere le richieste in corso (OAuth, Drive, database) vengono interrotte
  // e si risponde con un esito ritentabile, invece di lasciare che la piattaforma tronchi la funzione dopo cancellazioni
  // irreversibili senza un resoconto.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 110_000);
  try {
    const accessToken = await getAccessToken(abort.signal);
    const authz = { Authorization: `Bearer ${accessToken}` };
    const getMeta = async (id: string): Promise<{ name: string; parents: string[]; trashed?: boolean } | "gone" | null> => {
      const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=name,parents,trashed`, { headers: authz, signal: abort.signal });
      if (r.status === 404) return "gone";
      if (!r.ok) return null;
      return await r.json();
    };
    const folderCache = new Map<string, { name: string; parent?: string }>(); // cartelle già lette in questa richiesta
    // Risalita da una cartella: nomi di (cartella paziente → cartella utente → radice DiDi_Next), per il controllo di appartenenza.
    const folderNames = async (startId: string | undefined) => {
      const names: { patient: string | null; user: string | null; root: string | null } = { patient: null, user: null, root: null };
      let current = startId;
      for (const level of ["patient", "user", "root"] as const) {
        if (!current) break;
        let folder = folderCache.get(current);
        if (!folder) {
          const meta = await getMeta(current);
          if (!meta || meta === "gone") break;
          folder = { name: meta.name, parent: meta.parents?.[0] };
          folderCache.set(current, folder);
        }
        names[level] = folder.name;
        current = folder.parent;
      }
      return names;
    };
    const report = await deletePatientData({
      async listDocuments() {
        const { data, error } = await db
          .from("patient_documents")
          .select("id, file_name, drive_file_id")
          .eq("user_id", user.id)
          .eq("patient_id", patientId)
          .abortSignal(abort.signal);
        if (error) throw new Error(error.message);
        return (data ?? []).map((r: { id: string; file_name: string | null; drive_file_id: string | null }) => ({
          id: r.id,
          fileName: r.file_name,
          driveFileId: r.drive_file_id,
        }));
      },
      async deleteDriveFile(fileId: string): Promise<DriveResult> {
        // Solo id di Drive plausibili (alfanumerici, - e _): mai un percorso o una query costruita dal database.
        if (!/^[a-zA-Z0-9_-]{10,100}$/.test(fileId)) return { error: "fileId non valido" };
        // 1) Il file esiste e sta in una cartella; 2) risalita: cartella paziente → cartella utente → radice DiDi_Next.
        const file = await getMeta(fileId);
        if (file === "gone") return "gone"; // già cancellato: idempotente
        if (!file) return { error: "metadati Drive non leggibili" };
        const names = await folderNames(file.parents?.[0]);
        if (!isOwnedDrivePath(names, user.id, patientId)) return { error: "il file non appartiene alla cartella di questo paziente: non cancellato" };
        const resp = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, { method: "DELETE", headers: authz, signal: abort.signal });
        if (resp.status === 204) return "deleted";
        if (resp.status === 404) return "gone";
        return { error: `HTTP ${resp.status}` };
      },
      async deleteDocumentData(documentIds: string[]) {
        // Indice RAG e testo prima del record: se uno fallisce il record resta e il nuovo tentativo li riprova.
        const chunks = await db.from("document_chunks").delete().eq("user_id", user.id).eq("patient_id", patientId).in("document_id", documentIds).abortSignal(abort.signal);
        if (chunks.error) throw new Error(chunks.error.message);
        const texts = await db.from("document_texts").delete().eq("user_id", user.id).in("document_id", documentIds).abortSignal(abort.signal);
        if (texts.error) throw new Error(texts.error.message);
        const docs = await db.from("patient_documents").delete().eq("user_id", user.id).eq("patient_id", patientId).in("id", documentIds).abortSignal(abort.signal);
        if (docs.error) throw new Error(docs.error.message);
      },
      async deletePatientFolder() {
        // Cartella vuota del paziente: si cerca per nome e si butta nel cestino SOLO se risale a DiDi_Next/{utente}/ ed è vuota.
        // Cestino e non cancellazione permanente: se un upload arriva proprio ora, il contenuto resta recuperabile (30 giorni).
        if (!/^[a-zA-Z0-9_-]{1,100}$/.test(patientId)) return false;
        const q = `name='${patientId}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
        const candidates: Array<{ id: string }> = [];
        let pageToken = "";
        for (let page = 0; page < 5; page++) {
          const found = await fetch(
            `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=nextPageToken,files(id)&pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`,
            { headers: authz, signal: abort.signal },
          );
          if (!found.ok) throw new Error(`Drive ricerca cartella: HTTP ${found.status}`);
          const j = await found.json();
          candidates.push(...((j.files ?? []) as Array<{ id: string }>));
          pageToken = j.nextPageToken ?? "";
          if (!pageToken) break;
        }
        if (pageToken) throw new Error("troppe cartelle omonime: non cancellata");
        let trashed = false;
        for (const f of candidates) {
          if (!/^[a-zA-Z0-9_-]{10,100}$/.test(f.id)) continue;
          const names = await folderNames(f.id);
          if (!isOwnedDrivePath(names, user.id, patientId)) continue;
          // Vuota = nessun figlio E nessuna pagina successiva (una pagina vuota con nextPageToken non prova che sia vuota).
          const kids = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(`'${f.id}' in parents and trashed=false`)}&fields=nextPageToken,files(id)&pageSize=1`, { headers: authz, signal: abort.signal });
          if (!kids.ok) throw new Error(`Drive contenuto cartella: HTTP ${kids.status}`);
          const k = await kids.json();
          if ((k.files ?? []).length > 0 || k.nextPageToken) continue; // non vuota: non si tocca
          const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.id)}`, {
            method: "PATCH",
            headers: { ...authz, "Content-Type": "application/json" },
            body: JSON.stringify({ trashed: true }),
            signal: abort.signal,
          });
          if (res.ok) trashed = true;
          else if (res.status !== 404) throw new Error(`Drive cestino cartella: HTTP ${res.status}`);
        }
        return trashed;
      },
      async deletePatientChunks() {
        const { error } = await db.from("document_chunks").delete().eq("user_id", user.id).eq("patient_id", patientId).abortSignal(abort.signal);
        if (error) throw new Error(error.message);
      },
    });
    return corsJson(report);
  } catch (e) {
    return corsJson({ error: (e as Error).message }, 500);
  } finally {
    clearTimeout(timer);
  }
});
