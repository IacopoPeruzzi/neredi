// Supabase Edge Function: /functions/v1/drive-upload
// Riceve un file dall'utente autenticato, lo carica su Google Drive
// dell'amministratore (5TB), restituisce { fileId, webViewLink }.
//
// Auth:
//   - JWT utente (Authorization: Bearer <access_token>)
//   - Server-side OAuth2 con refresh token di UNA sola account Google
//     (quello dell'amministratore, configurato come secrets Supabase).
//
// Storage layout su Drive:
//   /DiDi_Next/{userId}/{patientId}/{documentId}_{filename}
//
// Nota: il refresh token resta server-side (Supabase secrets) e non è mai
// esposto al client. La Edge Function scambia il refresh token per un
// access token (~1h) ad ogni richiesta, gestendo il refresh automaticamente.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { denyIfNotApproved } from "../_shared/access.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

const GOOGLE_CLIENT_ID = Deno.env.get("GOOGLE_DRIVE_CLIENT_ID") ?? "";
const GOOGLE_CLIENT_SECRET = Deno.env.get("GOOGLE_DRIVE_CLIENT_SECRET") ?? "";
const GOOGLE_REFRESH_TOKEN = Deno.env.get("GOOGLE_DRIVE_REFRESH_TOKEN") ?? "";

const FOLDER_NAME = "DiDi_Next";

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

interface FolderCache {
  rootId: string | null;
  userFolders: Map<string, string>;
  patientFolders: Map<string, string>;
}
const folderCache: FolderCache = { rootId: null, userFolders: new Map(), patientFolders: new Map() };

async function findOrCreateFolder(
  accessToken: string,
  parentId: string,
  name: string,
): Promise<string> {
  // Cerca una cartella con quel nome dentro parent
  const q = `name = '${name.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and '${parentId}' in parents and trashed = false`;
  const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)`;
  const search = await fetch(searchUrl, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (search.ok) {
    const data = await search.json();
    if (data?.files?.[0]?.id) return data.files[0].id as string;
  }
  // Non esiste: creala
  const create = await fetch("https://www.googleapis.com/drive/v3/files", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name,
      mimeType: "application/vnd.google-apps.folder",
      parents: [parentId],
    }),
  });
  if (!create.ok) {
    const text = await create.text();
    throw new Error(`Cartella '${name}' non creabile: ${create.status} ${text.slice(0, 300)}`);
  }
  const created = await create.json();
  return created.id as string;
}

async function getOrCreateUserFolder(accessToken: string, userId: string): Promise<string> {
  if (folderCache.userFolders.has(userId)) return folderCache.userFolders.get(userId)!;
  if (!folderCache.rootId) {
    folderCache.rootId = await findOrCreateFolder(accessToken, "root", FOLDER_NAME);
  }
  const id = await findOrCreateFolder(accessToken, folderCache.rootId, userId);
  folderCache.userFolders.set(userId, id);
  return id;
}

async function getOrCreatePatientFolder(
  accessToken: string,
  userId: string,
  patientId: string,
): Promise<string> {
  const key = `${userId}/${patientId}`;
  if (folderCache.patientFolders.has(key)) return folderCache.patientFolders.get(key)!;
  const userFolderId = await getOrCreateUserFolder(accessToken, userId);
  const id = await findOrCreateFolder(accessToken, userFolderId, patientId);
  folderCache.patientFolders.set(key, id);
  return id;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return corsJson({ error: "Method not allowed" }, 405);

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
  const denied = await denyIfNotApproved(createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: `Bearer ${token}` } } }), corsJson, "drive-upload");
  if (denied) return denied;

  // 2) Parsing multipart/form-data.
  // I browser moderni (Chrome/Firefox) includono `--` (o più) nel valore
  // di boundary del Content-Type. Il body usa il boundary value AS-IS
  // (NON con `--` extra prefisso). La RFC dice il contrario ma i browser
  // fanno così. Il parser quindi usa il boundary così come arriva.
  const contentType = req.headers.get("Content-Type") ?? "";
  const boundaryMatch = contentType.match(/boundary=([^\s;]+)/i);
  if (!boundaryMatch) {
    return corsJson({ error: "Content-Type multipart/form-data richiesto." }, 400);
  }
  const boundary = boundaryMatch[1];

  const body = new Uint8Array(await req.arrayBuffer());
  const parts = splitMultipart(body, boundary);

  const filePart = parts.find((p) => p.name === "file");
  if (!filePart) {
    return corsJson({ error: "Campo 'file' mancante nel form." }, 400);
  }
  const getField = (n: string) => parts.find((p) => p.name === n)?.text ?? "";

  const patientId = getField("patientId").trim();
  const documentId = getField("documentId").trim();
  if (!patientId || !documentId) {
    return corsJson({ error: "Campi 'patientId' e 'documentId' richiesti." }, 400);
  }

  const safeName = (filePart.filename || "documento.bin")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "") || "documento.bin";
  const driveFileName = `${documentId}_${safeName}`;
  const mimeType = filePart.contentType || "application/octet-stream";

  try {
    // 3) Access token via refresh.
    const accessToken = await getAccessToken();

    // 4) Struttura cartelle /DiDi_Next/{userId}/{patientId}/.
    const parentId = await getOrCreatePatientFolder(accessToken, user.id, patientId);

    // 5) Verifica se esiste già un file con questo documentId nella cartella
    //    (idempotenza: riusando un documentId riusa lo stesso file).
    const q = `name = '${driveFileName.replace(/'/g, "\\'")}' and '${parentId}' in parents and trashed = false`;
    const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,webViewLink,size,mimeType)`;
    const search = await fetch(searchUrl, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (search.ok) {
      const data = await search.json();
      if (data?.files?.[0]?.id) {
        const existing = data.files[0];
        return corsJson({
          fileId: existing.id,
          webViewLink: existing.webViewLink ?? `https://drive.google.com/file/d/${existing.id}/view`,
          mimeType: existing.mimeType ?? mimeType,
          size: Number(existing.size ?? filePart.data.byteLength),
          reused: true,
        });
      }
    }

    // 6) Upload con multipart/related (metadata + media in un solo POST).
    const metadata = {
      name: driveFileName,
      mimeType,
      parents: [parentId],
      description: `DiDi_Next document ${documentId} for patient ${patientId} (user ${user.id})`,
    };
    const multipartBody = buildMultipartRelated(metadata, filePart.data, mimeType, "drive-upload-" + Date.now());

    const uploadResp = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink,size,mimeType",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": `multipart/related; boundary="${multipartBody.boundary}"`,
        },
        body: multipartBody.body,
      },
    );

    if (!uploadResp.ok) {
      const errText = await uploadResp.text();
      return corsJson(
        { error: `Drive upload fallito: ${uploadResp.status} ${errText.slice(0, 500)}` },
        uploadResp.status,
      );
    }

    const uploaded = await uploadResp.json();
    return corsJson({
      fileId: uploaded.id,
      webViewLink: uploaded.webViewLink ?? `https://drive.google.com/file/d/${uploaded.id}/view`,
      mimeType: uploaded.mimeType ?? mimeType,
      size: Number(uploaded.size ?? filePart.data.byteLength),
      reused: false,
    });
  } catch (e) {
    return corsJson({ error: (e as Error).message }, 500);
  }
});

// ─── Helpers multipart (parsing + building) ────────────────────────────────────

interface MultipartPart {
  name: string;
  filename?: string;
  contentType?: string;
  data: Uint8Array;
  text: string;
}

function splitMultipart(buffer: Uint8Array, boundary: string): MultipartPart[] {
  // Il boundary REALE nel body ha SEMPRE un prefisso "--" prima del token (RFC 2046),
  // indipendentemente dal fatto che il valore del boundary nel Content-Type lo includa
  // già o meno (es. Chrome genera token tipo "----WebKitFormBoundaryXXXX", GIA' con 4
  // trattini: il delimitatore reale nel body è quindi "------WebKitFormBoundaryXXXX",
  // 6 trattini totali). Cercare solo `boundary` cosi' com'è trova comunque un match
  // (è un suffisso del delimitatore reale), ma 2 byte "--" restano PRIMA del match:
  // se non li scartiamo esplicitamente finiscono agganciati in coda al valore del
  // campo precedente (bug osservato: "patientId\r\n--" invece di "patientId" pulito,
  // e lo stesso su documentId/nome file). Il fix scarta questi 2 byte dinamicamente,
  // qualunque sia la convenzione di dash del boundary value.
  const boundaryBytes = new TextEncoder().encode(boundary);
  const realDelimStart = (matchPos: number): number =>
    matchPos >= 2 && buffer[matchPos - 1] === 0x2d && buffer[matchPos - 2] === 0x2d
      ? matchPos - 2
      : matchPos;

  const parts: MultipartPart[] = [];
  let pos = indexOfBytes(buffer, boundaryBytes, 0);
  if (pos < 0) return parts;

  while (pos >= 0) {
    const nextRaw = indexOfBytes(buffer, boundaryBytes, pos + boundaryBytes.length);
    if (nextRaw < 0) break;
    const next = realDelimStart(nextRaw);

    const segment = buffer.slice(pos + boundaryBytes.length, next);
    // Togli \r\n iniziale (--boundary\r\n) e finale (\r\n prima del prossimo boundary)
    let segStart = 0;
    let segEnd = segment.length;
    if (segment[0] === 0x0d && segment[1] === 0x0a) segStart = 2;
    if (segment[segEnd - 2] === 0x0d && segment[segEnd - 1] === 0x0a) segEnd -= 2;

    const inner = segment.slice(segStart, segEnd);
    const headerEnd = indexOfBytes(inner, new TextEncoder().encode("\r\n\r\n"), 0);
    if (headerEnd < 0) {
      pos = nextRaw;
      continue;
    }
    const headerStr = new TextDecoder().decode(inner.slice(0, headerEnd));
    const data = inner.slice(headerEnd + 4);

    const nameMatch = headerStr.match(/name="([^"]+)"/i);
    const filenameMatch = headerStr.match(/filename="([^"]+)"/i);
    const ctMatch = headerStr.match(/Content-Type:\s*([^\r\n]+)/i);

    if (nameMatch) {
      parts.push({
        name: nameMatch[1],
        filename: filenameMatch?.[1],
        contentType: ctMatch?.[1]?.trim(),
        data,
        text: new TextDecoder().decode(data),
      });
    }
    pos = nextRaw;
  }
  return parts;
}

function indexOfBytes(buf: Uint8Array, search: Uint8Array, offset: number): number {
  outer: for (let i = offset; i <= buf.length - search.length; i++) {
    for (let j = 0; j < search.length; j++) {
      if (buf[i + j] !== search[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function buildMultipartRelated(
  metadata: Record<string, unknown>,
  fileBytes: Uint8Array,
  mimeType: string,
  boundary: string,
): { body: Uint8Array; boundary: string } {
  const enc = new TextEncoder();
  const metaJson = JSON.stringify(metadata);

  const parts: Uint8Array[] = [];
  const dashBoundary = enc.encode(`--${boundary}\r\n`);
  const closeDashBoundary = enc.encode(`\r\n--${boundary}--\r\n`);

  // Parte 1: metadata
  parts.push(dashBoundary);
  parts.push(enc.encode("Content-Type: application/json; charset=UTF-8\r\n\r\n"));
  parts.push(enc.encode(metaJson));
  parts.push(enc.encode("\r\n"));

  // Parte 2: media
  parts.push(dashBoundary);
  parts.push(enc.encode(`Content-Type: ${mimeType}\r\n\r\n`));
  parts.push(fileBytes);

  // Chiusura
  parts.push(closeDashBoundary);

  // Concatena
  const total = parts.reduce((acc, p) => acc + p.byteLength, 0);
  const body = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    body.set(p, off);
    off += p.byteLength;
  }
  return { body, boundary };
}
