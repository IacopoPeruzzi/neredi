// Supabase Edge Function: /functions/v1/admin-stats
// Restituisce statistiche aggregate per la dashboard admin.
// L'identità è verificata dal JWT di sessione (Authorization: Bearer <access_token>):
// l'email deve risultare tra quelle autorizzate sull'utente AUTENTICATO,
// mai da parametri spoofabili (query param o header custom).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const ADMIN_EMAILS = ['gaia170101@gmail.com', 'gaia.cecchi17@gmail.com', 'gaia.cecchi2@unisi.it'];

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': '*',
      },
    });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  const { data: { user: authUser }, error: authError } = await supabase.auth.getUser(token);
  const authEmail = (authUser?.email ?? '').toLowerCase().trim();

  if (authError || !authUser || !ADMIN_EMAILS.includes(authEmail)) {
    return new Response(
      JSON.stringify({ error: 'Accesso non autorizzato. Solo gli amministratori abilitati possono visualizzare questa dashboard.' }),
      { status: 403, headers: { 'Access-Control-Allow-Origin': '*' } }
    );
  }

  try {
    // Fetch tutti i log Gemini
    const { data: logs, error: logsError } = await supabase
      .from('gemini_logs')
      .select('*')
      .order('created_at', { ascending: false });

    if (logsError) throw new Error(logsError.message);

    // Fetch tutti i profili
    // Solo le colonne usate dalla dashboard (no SELECT *).
    const { data: profiles, error: profilesError } = await supabase
      .from('profiles')
      .select('id, email, display_name, role, created_at');

    if (profilesError) throw new Error(profilesError.message);

    // Fetch conteggi pazienti per user
    const { data: patients, error: patientsError } = await supabase
      .from('patients')
      .select('user_id');

    if (patientsError) throw new Error(patientsError.message);

    // Conteggi sessioni per user — solo user_id (NIENTE documents_data: era un jsonb
    // pesante con base64/analisi, scaricato solo per fare .length → spreco di egress).
    const { data: sessions, error: sessionsError } = await supabase
      .from('sessions')
      .select('user_id');

    if (sessionsError) throw new Error(sessionsError.message);

    // Conteggio documenti per user dalla tabella patient_documents (1 riga = 1 documento),
    // selezionando solo user_id: conteggio accurato e leggero.
    const { data: docs, error: docsError } = await supabase
      .from('patient_documents')
      .select('user_id');

    if (docsError) throw new Error(docsError.message);

    // Aggregazioni
    const patientsCountByUid: Record<string, number> = {};
    for (const p of (patients ?? [])) {
      patientsCountByUid[p.user_id] = (patientsCountByUid[p.user_id] ?? 0) + 1;
    }

    const sessionsCountByUid: Record<string, number> = {};
    for (const s of (sessions ?? [])) {
      sessionsCountByUid[s.user_id] = (sessionsCountByUid[s.user_id] ?? 0) + 1;
    }

    const docsCountByUid: Record<string, number> = {};
    for (const d of (docs ?? [])) {
      docsCountByUid[d.user_id] = (docsCountByUid[d.user_id] ?? 0) + 1;
    }

    const logsByUid: Record<string, typeof logs> = {};
    for (const l of (logs ?? [])) {
      if (l.user_id) {
        if (!logsByUid[l.user_id]) logsByUid[l.user_id] = [];
        logsByUid[l.user_id].push(l);
      }
    }

    const userList = (profiles ?? []).map((p: any) => {
      const uid = p.id;
      const userLogs = logsByUid[uid] ?? [];
      const inputTokens = userLogs.reduce((acc: number, l: any) => acc + (l.input_tokens ?? 0), 0);
      const outputTokens = userLogs.reduce((acc: number, l: any) => acc + (l.output_tokens ?? 0), 0);
      const spent = userLogs.reduce((acc: number, l: any) => acc + (l.cost ?? 0), 0);

      return {
        uid,
        email: p.email,
        displayName: p.display_name,
        role: p.role,
        createdAt: p.created_at,
        patientsCount: patientsCountByUid[uid] ?? 0,
        chatsCount: sessionsCountByUid[uid] ?? 0,
        documentsCount: docsCountByUid[uid] ?? 0,
        geminiCallCount: userLogs.length,
        geminiCalls: userLogs.map((l: any) => ({
          model: l.model,
          inputTokens: l.input_tokens,
          outputTokens: l.output_tokens,
          cost: l.cost,
          success: l.success,
          timestamp: l.created_at,
          keyType: l.key_type,
        })),
        totalTokens: inputTokens + outputTokens,
        spentMoney: spent,
      };
    });

    const allLogs = logs ?? [];
    const totalCalls = allLogs.length;
    const successfulCalls = allLogs.filter((l: any) => l.success).length;
    const globalInputTokens = allLogs.reduce((acc: number, l: any) => acc + (l.input_tokens ?? 0), 0);
    const globalOutputTokens = allLogs.reduce((acc: number, l: any) => acc + (l.output_tokens ?? 0), 0);
    const globalCosts = allLogs.reduce((acc: number, l: any) => acc + (l.cost ?? 0), 0);

    // ── Suddivisione Free vs Billing per keyType ──
    // 'free' = AI Studio free tier (1500 RPD cap), 'billing' = FleedAI paid key
    // con GDP credits, 'proxy' = legacy (chiamate senza distinzione)
    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setUTCHours(0, 0, 0, 0);
    const startOfMonth = new Date();
    startOfMonth.setUTCDate(1);
    startOfMonth.setUTCHours(0, 0, 0, 0);

    const isFreeKey = (kt: string) => kt === 'free';
    const isBillingKey = (kt: string) => kt === 'billing' || kt === 'custom' || kt === 'oauth';

    const isToday = (ts: string) => new Date(ts).getTime() >= startOfToday.getTime();
    const isThisMonth = (ts: string) => new Date(ts).getTime() >= startOfMonth.getTime();
    const daysInMonth = (() => {
      const d = new Date();
      return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    })();
    const dayOfMonth = Math.max(1, now - startOfMonth.getTime()) / (24 * 60 * 60 * 1000);

    const freeLogs = allLogs.filter((l: any) => isFreeKey(l.key_type));
    const billedLogs = allLogs.filter((l: any) => isBillingKey(l.key_type));

    const freeToday = freeLogs.filter((l: any) => isToday(l.created_at)).length;
    const billedToday = billedLogs.filter((l: any) => isToday(l.created_at)).length;

    const freeThisMonth = freeLogs.filter((l: any) => isThisMonth(l.created_at)).length;
    const billedThisMonth = billedLogs.filter((l: any) => isThisMonth(l.created_at)).length;

    // Costo questo mese SOLO sulle chiavi billing (free tier non costa)
    const billedCostMonth = billedLogs
      .filter((l: any) => isThisMonth(l.created_at))
      .reduce((acc: number, l: any) => acc + (l.cost ?? 0), 0);

    // Proiezione lineare: se oggi (giorno X di N) ho N chiamate free, a fine mese
    // saranno N * (N / X).
    const freeMonthProjection = Math.round(freeThisMonth * (daysInMonth / dayOfMonth));
    const billedMonthProjection = Math.round(billedThisMonth * (daysInMonth / dayOfMonth));
    const billedCostMonthProjection = billedCostMonth * (daysInMonth / dayOfMonth);

    // Limite free: 1500 RPD per gemini-2.5-flash-lite
    const FREE_TIER_RPD = 1500;
    // Quando passeremo alla billing: quando freeToday >= 1500 OPPURE quando
    // la proiezione mensile free supera un margine di sicurezza.
    const daysUntilFreeLimit = freeToday > 0
      ? Math.max(0, Math.ceil((FREE_TIER_RPD - freeToday) / (freeToday / dayOfMonth)))
      : Infinity;

    const modelStats: Record<string, { calls: number; input: number; output: number; cost: number }> = {};
    for (const l of allLogs) {
      if (!l.model) continue;
      if (!modelStats[l.model]) modelStats[l.model] = { calls: 0, input: 0, output: 0, cost: 0 };
      modelStats[l.model].calls++;
      modelStats[l.model].input += l.input_tokens ?? 0;
      modelStats[l.model].output += l.output_tokens ?? 0;
      modelStats[l.model].cost += l.cost ?? 0;
    }

    return new Response(
      JSON.stringify({
        success: true,
        summary: {
          totalMoneySpent: globalCosts,
          totalCalls,
          successfulCalls,
          failedCalls: totalCalls - successfulCalls,
          inputTokens: globalInputTokens,
          outputTokens: globalOutputTokens,
          totalTokens: globalInputTokens + globalOutputTokens,
          registeredUsersCount: userList.length,
        },
        apiKeys: {
          free: {
            today: freeToday,
            month: freeThisMonth,
            monthProjection: freeMonthProjection,
            dailyLimit: FREE_TIER_RPD,
            daysUntilLimit: daysUntilFreeLimit === Infinity ? null : daysUntilFreeLimit,
            cost: 0, // free tier non costa
          },
          billing: {
            today: billedToday,
            month: billedThisMonth,
            monthProjection: billedMonthProjection,
            cost: billedCostMonth,
            costProjection: billedCostMonthProjection,
            gdpCreditUsd: 10, // $10/mese di Google Developer Program credits
            gdpCreditRemainingUsd: Math.max(0, 10 - billedCostMonth),
          },
        },
        modelStats: Object.entries(modelStats).map(([model, values]) => ({ model, ...values })),
        users: userList,
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: 'Errore interno nella generazione della dashboard', detail: (err as Error).message }),
      { status: 500, headers: { 'Access-Control-Allow-Origin': '*' } }
    );
  }
});
