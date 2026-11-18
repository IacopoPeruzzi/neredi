// Supabase Edge Function: /functions/v1/admin-conversations
// Espone agli admin la lettura di pazienti/sessioni/conversazioni di TUTTI
// gli utenti (bypassa la RLS con service role), a scopi di monitoraggio.
//
// L'identità è verificata dal JWT di sessione (Authorization: Bearer <access_token>):
// l'email deve risultare tra quelle autorizzate sull'utente AUTENTICATO,
// mai da parametri spoofabili (query param o header custom). Stessa allowlist
// di admin-stats.
//
// Query param `scope` seleziona il livello di drill-down, per non scaricare
// mai più dati jsonb pesanti (messages/documents_data) di quelli richiesti:
//   ?scope=patients&userId=<uid>              -> lista pazienti leggera + conteggio sessioni
//   ?scope=sessions&patientId=<id>            -> lista sessioni leggera (NIENTE messages)
//   ?scope=session&sessionId=<id>             -> UNA sessione completa (messages incluso)
//   ?scope=drive-folder&userId=<uid>[&patientId=<id>] -> link cartella Drive (solo lookup, mai crea)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const GOOGLE_CLIENT_ID = Deno.env.get('GOOGLE_DRIVE_CLIENT_ID') ?? '';
const GOOGLE_CLIENT_SECRET = Deno.env.get('GOOGLE_DRIVE_CLIENT_SECRET') ?? '';
const GOOGLE_REFRESH_TOKEN = Deno.env.get('GOOGLE_DRIVE_REFRESH_TOKEN') ?? '';

const ADMIN_EMAILS = ['gaia170101@gmail.com', 'gaia.cecchi17@gmail.com', 'gaia.cecchi2@unisi.it'];
const DRIVE_ROOT_FOLDER_NAME = 'DiDi_Next';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

function corsJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

// ─── Google Drive: lookup cartella (find-only, non crea mai nulla) ─────────

async function getDriveAccessToken(): Promise<string> {
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
      refresh_token: GOOGLE_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    }),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`OAuth2 refresh failed: ${resp.status} ${text.slice(0, 300)}`);
  }
  const data = await resp.json();
  if (!data?.access_token) throw new Error('OAuth2 refresh: access_token mancante nella risposta');
  return data.access_token as string;
}

async function findFolder(
  accessToken: string,
  parentId: string,
  name: string,
): Promise<{ id: string; webViewLink: string } | null> {
  // Match "contains" (non uguaglianza esatta): alcune cartelle create da
  // drive-upload prima della fix del parser multipart hanno bytes di boundary
  // residui in coda al nome (es. "patientId\r\n--" invece di "patientId").
  // Filtriamo lato client sulle candidate che INIZIANO col nome pulito, per
  // evitare falsi positivi da un match "contains" troppo permissivo.
  const q = `name contains '${name.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and '${parentId}' in parents and trashed = false`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,webViewLink)`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) return null;
  const data = await res.json();
  const files: Array<{ id: string; name: string; webViewLink?: string }> = data?.files ?? [];
  const candidates = files.filter((f) => f.name?.startsWith(name));
  // Preferisci il match esatto; altrimenti il candidato col nome più corto
  // (il più vicino al nome pulito, tra eventuali varianti "sporche").
  candidates.sort((a, b) => a.name.length - b.name.length);
  const file = candidates[0];
  if (!file?.id) return null;
  return { id: file.id, webViewLink: file.webViewLink ?? `https://drive.google.com/drive/folders/${file.id}` };
}

async function findRootFolder(accessToken: string): Promise<{ id: string; webViewLink: string } | null> {
  return findFolder(accessToken, 'root', DRIVE_ROOT_FOLDER_NAME);
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'GET') return corsJson({ error: 'Method not allowed' }, 405);

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  const { data: { user: authUser }, error: authError } = await supabase.auth.getUser(token);
  const authEmail = (authUser?.email ?? '').toLowerCase().trim();

  if (authError || !authUser || !ADMIN_EMAILS.includes(authEmail)) {
    return corsJson(
      { error: 'Accesso non autorizzato. Solo gli amministratori abilitati possono visualizzare questa dashboard.' },
      403,
    );
  }

  const url = new URL(req.url);
  const scope = url.searchParams.get('scope') ?? '';

  try {
    if (scope === 'patients') {
      const userId = url.searchParams.get('userId') ?? '';
      if (!userId) return corsJson({ error: "Parametro 'userId' richiesto." }, 400);

      const { data: patients, error: patientsError } = await supabase
        .from('patients')
        .select('id, patient_name, first_name, last_name, anonymizer_patient_id, created_at, updated_at, archived_at')
        .eq('user_id', userId)
        .order('updated_at', { ascending: false });
      if (patientsError) throw new Error(patientsError.message);

      const { data: sessions, error: sessionsError } = await supabase
        .from('sessions')
        .select('patient_id')
        .eq('user_id', userId);
      if (sessionsError) throw new Error(sessionsError.message);

      const sessionCountByPatientId: Record<string, number> = {};
      for (const s of sessions ?? []) {
        if (!s.patient_id) continue;
        sessionCountByPatientId[s.patient_id] = (sessionCountByPatientId[s.patient_id] ?? 0) + 1;
      }

      return corsJson({
        patients: (patients ?? []).map((p) => ({
          ...p,
          sessionsCount: sessionCountByPatientId[p.id] ?? 0,
        })),
      });
    }

    if (scope === 'sessions') {
      const patientId = url.searchParams.get('patientId') ?? '';
      if (!patientId) return corsJson({ error: "Parametro 'patientId' richiesto." }, 400);

      const { data: sessions, error: sessionsError } = await supabase
        .from('sessions')
        .select('id, session_name, patient_name, created_at, updated_at')
        .eq('patient_id', patientId)
        .order('updated_at', { ascending: false });
      if (sessionsError) throw new Error(sessionsError.message);

      return corsJson({ sessions: sessions ?? [] });
    }

    if (scope === 'session') {
      const sessionId = url.searchParams.get('sessionId') ?? '';
      if (!sessionId) return corsJson({ error: "Parametro 'sessionId' richiesto." }, 400);

      const { data: session, error: sessionError } = await supabase
        .from('sessions')
        .select('id, session_name, patient_name, messages, created_at, updated_at')
        .eq('id', sessionId)
        .maybeSingle();
      if (sessionError) throw new Error(sessionError.message);
      if (!session) return corsJson({ error: 'Sessione non trovata.' }, 404);

      return corsJson({ session });
    }

    if (scope === 'drive-folder') {
      const userId = url.searchParams.get('userId') ?? '';
      const patientId = url.searchParams.get('patientId') ?? '';
      if (!userId) return corsJson({ error: "Parametro 'userId' richiesto." }, 400);
      if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REFRESH_TOKEN) {
        return corsJson({ error: 'Drive non configurato lato server.' }, 500);
      }

      const accessToken = await getDriveAccessToken();
      const root = await findRootFolder(accessToken);
      if (!root) return corsJson({ folder: null });

      const userFolder = await findFolder(accessToken, root.id, userId);
      if (!userFolder) return corsJson({ folder: null });
      if (!patientId) return corsJson({ folder: userFolder });

      const patientFolder = await findFolder(accessToken, userFolder.id, patientId);
      return corsJson({ folder: patientFolder });
    }

    return corsJson({ error: "Parametro 'scope' mancante o non valido." }, 400);
  } catch (err) {
    return corsJson({ error: 'Errore interno', detail: (err as Error).message }, 500);
  }
});
