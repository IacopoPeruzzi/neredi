// Supabase Edge Function: /functions/v1/drive-delete
// Cancella un file da Google Drive dell'amministratore.
// Usata dal flow di dedup (sovrascrittura) per evitare file orfani su Drive.
//
// Auth: JWT utente (Authorization: Bearer <access_token>).
// Body: { fileId: string, patientId?: string }
// Output: { success: true, fileId, deleted: boolean }
//
// Sicurezza (S11): si cancella SOLO un file che in Drive discende da /DiDi_Next/{userId}/{patientId}/ (percorso verificato sui
// metadati di Drive, vedi _shared/drive-path.ts). Non ci si fida di patient_documents.drive_file_id (scrivibile dal client).
// 403 = il file non è dell'utente; 502 = percorso non verificabile (chiuso per difetto, nessuna cancellazione).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { denyIfNotApproved } from "../_shared/access.ts";
import { driveOwnership, type GetDriveMeta } from "../_shared/drive-path.ts";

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
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

async function getAccessToken(): Promise<string> {
  const resp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
      refresh_token: GOOGLE_REFRESH_TOKEN,
      grant_type: "refresh_token",
    }),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`OAuth2 refresh failed: ${resp.status} ${text.slice(0, 300)}`);
  }
  const data = await resp.json();
  if (!data?.access_token) {
    throw new Error("OAuth2 refresh: access_token mancante nella risposta");
  }
  return data.access_token as string;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") {
    return corsJson({ error: "Method not allowed" }, 405);
  }

  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REFRESH_TOKEN) {
    return corsJson(
      { error: "Drive non configurato: GOOGLE_DRIVE_CLIENT_ID/SECRET/REFRESH_TOKEN mancanti nei secrets." },
      500,
    );
  }

  // 1) Verifica JWT utente.
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: { user }, error: authError } = await authClient.auth.getUser(token);
  if (authError || !user) {
    return corsJson({ error: "Autenticazione richiesta." }, 401);
  }

  // Fase 7: solo utenti approvati (is_approved() con il JWT dell'utente; chiuso per difetto).
  const denied = await denyIfNotApproved(createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: `Bearer ${token}` } } }), corsJson, "drive-delete");
  if (denied) return denied;

  // 2) Parsing body JSON.
  let body: any;
  try {
    body = await req.json();
  } catch {
    return corsJson({ error: "Body JSON non valido." }, 400);
  }

  const fileId = String(body?.fileId || "").trim();
  if (!fileId) {
    return corsJson({ error: "Campo 'fileId' richiesto." }, 400);
  }

  // Sanity check sul formato: Drive fileId è una stringa alfanumerica con - e _.
  if (!/^[a-zA-Z0-9_-]{10,100}$/.test(fileId)) {
    return corsJson({ error: "fileId non valido." }, 400);
  }

  try {
    // 3) Access token via refresh.
    const accessToken = await getAccessToken();

    // 3b) Il file deve essere dell'utente (percorso in Drive), altrimenti non si tocca.
    const getMeta: GetDriveMeta = async (id) => {
      const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=name,parents`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (r.status === 404) return "gone";
      return r.ok ? await r.json() : null;
    };
    const ownership = await driveOwnership(getMeta, fileId, user.id);
    if (ownership === "gone") return corsJson({ success: true, fileId, deleted: false, note: "file già non presente" });
    if (ownership === "denied") return corsJson({ error: "Il file non appartiene a questo utente.", code: "file_not_owned" }, 403);
    if (ownership === "error") return corsJson({ error: "Verifica del file non riuscita. Riprova tra poco.", code: "ownership_check_failed" }, 502);

    // 4) DELETE su Google Drive API v3.
    //    https://developers.google.com/drive/api/v3/reference/files/delete
    const resp = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    );

    // 204 No Content = successo. 404 = file già cancellato (idempotente).
    if (resp.status === 204) {
      return corsJson({ success: true, fileId, deleted: true });
    }
    if (resp.status === 404) {
      return corsJson({ success: true, fileId, deleted: false, note: "file già non presente" });
    }
    if (!resp.ok) {
      const errText = await resp.text();
      return corsJson(
        { error: `Drive delete fallito: ${resp.status} ${errText.slice(0, 500)}` },
        resp.status,
      );
    }
    return corsJson({ success: true, fileId, deleted: true });
  } catch (e) {
    return corsJson({ error: (e as Error).message }, 500);
  }
});