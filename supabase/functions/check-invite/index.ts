// Supabase Edge Function: /functions/v1/check-invite — RITIRATA (Fase 7, T7.7).
// Prima revocava (admin.deleteUser) i profili Google "nuovi" senza invite_code. Con l'accesso governato da `access_requests` /
// `is_approved()` quel meccanismo è superato e PERICOLOSO (cancellava utenti in base all'età del profilo): ora non legge né
// scrive nulla, non usa la service role e risponde sempre ok. La sostituisce la schermata d'attesa + approvazione (T7.1/T7.9).
// Resta deployata (inerte) finché qualcuno la chiama (es. DiDi 2); la si cancella solo quando non ha più chiamanti.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

Deno.serve((req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: { ...CORS, "Content-Type": "application/json" } });
  return new Response(JSON.stringify({ ok: true, reason: "ritirata" }), { headers: { ...CORS, "Content-Type": "application/json" } });
});
