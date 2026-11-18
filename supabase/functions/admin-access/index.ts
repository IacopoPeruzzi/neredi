// Supabase Edge Function: /functions/v1/admin-access  (Fase 7, T7.9)
// Decisioni sulle richieste di accesso (`access_requests`) dalla scheda «Accessi» del pannello admin.
// Auth: JWT di sessione; l'email dell'utente AUTENTICATO deve essere tra quelle admin e CONFERMATA (come admin-stats, in più la conferma), mai da parametri.
// Usa la service role perché `access_requests` non è scrivibile dal client (RLS: solo lettura della propria riga).
// Body: { action: "list" } | { action: "approve" | "reject" | "revoke", userId } | { action: "set_open", open: boolean, duration?: "24h" | "indefinite", expected_revision?: number } (applicata solo se lo stato è ancora alla revisione vista dal chiamante)
//   revoca = l'utente torna «in attesa» (dati intatti, riapprovabile); «rifiuta» è un'azione separata per le nuove richieste.
// Nessuna email viene inviata. Logica in core.ts (provata offline).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { fromFilter, isAdminUser, runAccessAction, SettingsMissing, type AccessDeps, type AccessRow, type AccessSettings } from "./core.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const ADMIN_EMAILS = ["gaia170101@gmail.com", "gaia.cecchi17@gmail.com", "gaia.cecchi2@unisi.it"];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

function corsJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

const COLS = "user_id, email, approved, requested_at, decided_at, rejected_at";

// Tabella/funzione dell'interruttore assenti = migrazione T7.12 non applicata (PostgREST: PGRST205/PGRST202; Postgres: 42P01/42883).
const MISSING_CODES = new Set(["PGRST205", "PGRST202", "42P01", "42883"]);
const missingOrError = (what: string, error: { code?: string; message: string }) =>
  MISSING_CODES.has(error.code ?? "") ? new SettingsMissing(`${what}: ${error.message}`) : new Error(`${what}: ${error.message}`);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return corsJson({ error: "Method not allowed" }, 405);

  const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const { data: { user }, error: authError } = await db.auth.getUser(token);
  if (authError || !user) return corsJson({ error: "Autenticazione richiesta." }, 401);
  if (!isAdminUser(user, ADMIN_EMAILS)) return corsJson({ error: "Accesso non autorizzato. Solo gli amministratori abilitati." }, 403);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return corsJson({ error: "Body JSON non valido." }, 400);
  }

  const deps: AccessDeps = {
    async list() {
      const { data, error } = await db.from("access_requests").select(COLS).order("requested_at", { ascending: false }).limit(1000);
      if (error) throw new Error(`lettura richieste: ${error.message}`);
      const rows = (data ?? []) as AccessRow[];
      const names = new Map<string, string | null>();
      if (rows.length) {
        const { data: profs, error: pErr } = await db.from("profiles").select("id, display_name").in("id", rows.map((r) => r.user_id));
        if (pErr) throw new Error(`lettura profili: ${pErr.message}`);
        for (const p of profs ?? []) names.set(p.id, p.display_name ?? null);
      }
      return rows.map((r) => ({ ...r, display_name: names.get(r.user_id) ?? null }));
    },
    async getSettings() {
      // UNA sola lettura (access_settings_state): configurazione ed «effettivo» dallo stesso snapshot e con l'ora del database. Mai ricalcolato qui.
      const { data, error } = await db.rpc("access_settings_state");
      if (error) throw missingOrError("lettura impostazioni", error);
      const r = (data ?? {}) as { open?: boolean; open_until?: string | null; effective?: boolean; revision?: number };
      return { open: r.open === true, open_until: r.open_until ?? null, effective: r.effective === true, revision: Number(r.revision ?? 0) } as AccessSettings;
    },
    async setOpen(open, hours, byUserId, expectedRevision) {
      const { data, error } = await db.rpc("set_access_open", { p_open: open, p_hours: hours, p_by: byUserId, p_expected_revision: expectedRevision });
      if (error) throw new Error(`scrittura interruttore: ${error.message}`);
      const r = (data ?? {}) as { open?: boolean; open_until?: string | null; effective?: boolean; revision?: number; applied?: boolean };
      return { open: r.open === true, open_until: r.open_until ?? null, effective: r.effective === true, revision: Number(r.revision ?? 0), applied: r.applied !== false };
    },
    async transition(userId, from, patch) {
      let q = db.from("access_requests").update(patch).eq("user_id", userId);
      const f = fromFilter(from);
      q = q.eq("approved", f.approved);
      if (f.rejectedNull) q = q.is("rejected_at", null);
      const { data, error } = await q.select("user_id");
      if (error) throw new Error(`aggiornamento richiesta: ${error.message}`);
      return data?.length ?? 0;
    },
    now: () => new Date().toISOString(),
  };

  try {
    const r = await runAccessAction(deps, user.id, body);
    return corsJson(r.body, r.status);
  } catch (e) {
    console.error(`[admin-access] FAILED: ${(e as Error).message?.slice(0, 300)}`);
    return corsJson({ error: "Operazione non riuscita." }, 500);
  }
});
