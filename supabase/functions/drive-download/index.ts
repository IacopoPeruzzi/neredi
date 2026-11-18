// Supabase Edge Function: /functions/v1/drive-download
// Scarica un file da Google Drive dell'amministratore, verificando che
// appartenga all'utente richiedente: riga patient_documents dell'utente E percorso reale in Drive sotto
// /DiDi_Next/{userId}/ (S5: drive_file_id è scrivibile dal client, quindi la riga da sola non prova l'appartenenza).
//
// Auth: JWT utente (Authorization: Bearer <access_token>).
// Input: ?fileId=xxx oppure ?documentId=yyy (risale a drive_file_id dalla tabella).
// Output: stream binario del file con Content-Type originale.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { denyIfNotApproved } from "../_shared/access.ts";
import { driveOwnership, type GetDriveMeta } from "../_shared/drive-path.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const GOOGLE_CLIENT_ID = Deno.env.get("GOOGLE_DRIVE_CLIENT_ID") ?? "";
const GOOGLE_CLIENT_SECRET = Deno.env.get("GOOGLE_DRIVE_CLIENT_SECRET") ?? "";
const GOOGLE_REFRESH_TOKEN = Deno.env.get("GOOGLE_DRIVE_REFRESH_TOKEN") ?? "";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

// Esiti positivi già verificati (per isolate): evita 3-4 letture di metadati a ogni riapertura dello stesso file.
const ownedCache = new Set<string>();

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
  if (req.method !== "GET") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...CORS, "Content-Type": "application/json" },
    });
  }

  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REFRESH_TOKEN) {
    return new Response(
      JSON.stringify({ error: "Drive non configurato: secrets mancanti." }),
      { status: 500, headers: { ...CORS, "Content-Type": "application/json" } },
    );
  }

  // 1) Verifica JWT utente.
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const authClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const { data: { user }, error: authError } = await authClient.auth.getUser(token);
  if (authError || !user) {
    return new Response(
      JSON.stringify({ error: "Autenticazione richiesta." }),
      { status: 401, headers: { ...CORS, "Content-Type": "application/json" } },
    );
  }

  // Fase 7: solo utenti approvati (is_approved() con il JWT dell'utente; chiuso per difetto).
  const jsonResponse = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  const denied = await denyIfNotApproved(createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: `Bearer ${token}` } } }), jsonResponse, "drive-download");
  if (denied) return denied;

  // 2) Parsing parametri.
  const url = new URL(req.url);
  const fileIdParam = url.searchParams.get("fileId")?.trim();
  const documentIdParam = url.searchParams.get("documentId")?.trim();

  let driveFileId: string | null = null;
  let mimeType: string | null = null;
  let fileName: string | null = null;

  if (fileIdParam) {
    // Verifica ownership diretta: la riga patient_documents con questo drive_file_id
    // deve appartenere all'utente.
    const { data: row, error } = await authClient
      .from("patient_documents")
      .select("user_id, drive_mime_type, file_name")
      .eq("drive_file_id", fileIdParam)
      .maybeSingle();
    if (error) {
      return new Response(
        JSON.stringify({ error: `Ownership check failed: ${error.message}` }),
        { status: 500, headers: { ...CORS, "Content-Type": "application/json" } },
      );
    }
    if (!row || row.user_id !== user.id) {
      return new Response(
        JSON.stringify({ error: "File non trovato o non accessibile." }),
        { status: 404, headers: { ...CORS, "Content-Type": "application/json" } },
      );
    }
    driveFileId = fileIdParam;
    mimeType = row.drive_mime_type;
    fileName = row.file_name;
  } else if (documentIdParam) {
    const { data: row, error } = await authClient
      .from("patient_documents")
      .select("user_id, drive_file_id, drive_mime_type, file_name")
      .eq("id", documentIdParam)
      .maybeSingle();
    if (error) {
      return new Response(
        JSON.stringify({ error: `Lookup failed: ${error.message}` }),
        { status: 500, headers: { ...CORS, "Content-Type": "application/json" } },
      );
    }
    if (!row || row.user_id !== user.id || !row.drive_file_id) {
      return new Response(
        JSON.stringify({ error: "Documento non trovato o non ha un file Drive associato." }),
        { status: 404, headers: { ...CORS, "Content-Type": "application/json" } },
      );
    }
    driveFileId = row.drive_file_id;
    mimeType = row.drive_mime_type;
    fileName = row.file_name;
  } else {
    return new Response(
      JSON.stringify({ error: "Specificare ?fileId=xxx oppure ?documentId=yyy." }),
      { status: 400, headers: { ...CORS, "Content-Type": "application/json" } },
    );
  }

  try {
    const accessToken = await getAccessToken();
    const cacheKey = `${user.id}:${driveFileId}`;
    if (!ownedCache.has(cacheKey)) {
      const getMeta: GetDriveMeta = async (id) => {
        const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=name,parents`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (r.status === 404) return "gone";
        return r.ok ? await r.json() : null;
      };
      const ownership = await driveOwnership(getMeta, driveFileId, user.id);
      // Stesso corpo per «non esiste» e «non è tuo»: non si rivela l'esistenza di file altrui.
      if (ownership === "gone" || ownership === "denied") return jsonResponse({ error: "File non trovato o non accessibile." }, 404);
      if (ownership === "error") return jsonResponse({ error: "Verifica del file non riuscita. Riprova tra poco.", code: "ownership_check_failed" }, 502);
      if (ownedCache.size >= 500) ownedCache.clear();
      ownedCache.add(cacheKey);
    }
    const driveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media`;
    const driveResp = await fetch(driveUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!driveResp.ok) {
      const errText = await driveResp.text();
      return new Response(
        JSON.stringify({ error: `Drive download failed: ${driveResp.status} ${errText.slice(0, 300)}` }),
        { status: driveResp.status, headers: { ...CORS, "Content-Type": "application/json" } },
      );
    }

    // Propaga Content-Type di Drive e aggiungi Content-Disposition per il download.
    const downstreamType = driveResp.headers.get("Content-Type") ?? mimeType ?? "application/octet-stream";
    const headers: Record<string, string> = {
      "Content-Type": downstreamType,
      "Access-Control-Allow-Origin": "*",
    };
    if (fileName) {
      const safe = fileName.replace(/"/g, "").replace(/[\r\n]/g, " ");
      headers["Content-Disposition"] = `inline; filename="${safe}"`;
    }

    return new Response(driveResp.body, { status: 200, headers });
  } catch (e) {
    return new Response(
      JSON.stringify({ error: (e as Error).message }),
      { status: 500, headers: { ...CORS, "Content-Type": "application/json" } },
    );
  }
});
