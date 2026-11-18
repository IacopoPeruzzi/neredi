// Prove contro lo stack Supabase LOCALE usa-e-getta (mai produzione). Rifiuta qualunque URL che non sia 127.0.0.1.
const API = process.env.API_URL, ANON = process.env.ANON_KEY, SERVICE = process.env.SERVICE_ROLE_KEY;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(API || "")) { console.error("URL non locale: stop"); process.exit(2); }
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ok   -", m); } else { fail++; console.log("  FALLITO -", m); } };
const j = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const H = (k, tok) => ({ apikey: k, Authorization: `Bearer ${tok ?? k}`, "Content-Type": "application/json" });
async function mkUser(email, confirmed = true) {
  const r = await fetch(`${API}/auth/v1/admin/users`, { method: "POST", headers: H(SERVICE), body: JSON.stringify({ email, password: "Local-test-1", email_confirm: confirmed }) });
  const u = await j(r); if (!u.id) throw new Error("mkUser " + JSON.stringify(u)); return u;
}
async function login(email) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: H(ANON), body: JSON.stringify({ email, password: "Local-test-1" }) });
  const d = await j(r); if (!d.access_token) throw new Error("login " + email + " " + JSON.stringify(d)); return d.access_token;
}
const rest = (path, tok, opts = {}) => fetch(`${API}/rest/v1/${path}`, { ...opts, headers: { ...H(ANON, tok), Prefer: "return=representation", ...(opts.headers || {}) } });
const svc = (path, opts = {}) => fetch(`${API}/rest/v1/${path}`, { ...opts, headers: { ...H(SERVICE), Prefer: "return=representation", ...(opts.headers || {}) } });
const fn = (name, tok, body) => fetch(`${API}/functions/v1/${name}`, { method: "POST", headers: H(ANON, tok), body: JSON.stringify(body ?? {}) });
const tag = Date.now().toString(36);
// scrittura dell'interruttore come fa l'app: con la revisione dello stato appena letto (obbligatoria via HTTP)
const setOpen = async (body) => fn("admin-access", T.admin, { action: "set_open", ...body, expected_revision: (await j(await fn("admin-access", T.admin, { action: "list" }))).settings.revision });
const svcRpc = (name, body) => fetch(`${API}/rest/v1/rpc/${name}`, { method: "POST", headers: H(SERVICE), body: JSON.stringify(body ?? {}) });

console.log("── utenti e backfill/trigger");
const admin = await mkUser("iacopo.peruzzi90@gmail.com");
const u1 = await mkUser(`fisio1-${tag}@test.it`), u2 = await mkUser(`fisio2-${tag}@test.it`), u3 = await mkUser(`fisio3-${tag}@test.it`);
const rows = await j(await svc(`access_requests?select=user_id,approved,rejected_at&user_id=in.(${[u1.id, u2.id, u3.id].join(",")})`));
ok(rows.length === 3 && rows.every((r) => r.approved === false && r.rejected_at === null), "il trigger crea una richiesta «in attesa» per ogni nuovo utente");
const T = { admin: await login("iacopo.peruzzi90@gmail.com"), u1: await login(u1.email), u2: await login(u2.email), u3: await login(u3.email) };

console.log("── RLS con JWT veri (parte 2 applicata)");
let r = await rest("patients", T.u1, { method: "POST", body: JSON.stringify({ id: "p-" + tag, user_id: u1.id, patient_name: "Paziente Finto" }) });
ok(r.status >= 400, `utente NON approvato: inserire un paziente è negato (HTTP ${r.status})`);
r = await rest("patients?select=id", T.u1); ok((await j(r)).length === 0, "utente non approvato: nessun paziente leggibile");
r = await svc("wiki_articles", { method: "POST", body: JSON.stringify({ id: "w-" + tag, title: "Voce di prova", content: "x", category: "t" }) });
ok(r.ok, "fixture: una voce di wiki inserita con la service role");
r = await rest("wiki_articles?select=id", T.u1); ok(r.ok && (await j(r)).length === 0, "utente non approvato: la voce di wiki NON è leggibile");

console.log("── admin-access");
r = await fn("admin-access", null, { action: "list" }); ok(r.status === 401, `senza login: 401 (${r.status})`);
r = await fn("admin-access", T.u1, { action: "list" }); ok(r.status === 403, `fisioterapista non admin: 403 (${r.status})`);
r = await fn("admin-access", T.admin, { action: "list" }); let d = await j(r);
ok(r.status === 200 && d.requests.some((x) => x.user_id === u1.id), "admin: elenco con le richieste");
r = await fn("admin-access", T.admin, { action: "approve", userId: u1.id }); ok(r.status === 200, "approva u1");
r = await fn("admin-access", T.admin, { action: "approve", userId: u1.id }); ok(r.status === 409, `riapprovare un approvato: 409 (${r.status})`);
r = await rest("patients", T.u1, { method: "POST", body: JSON.stringify({ id: "p-" + tag, user_id: u1.id, patient_name: "Paziente Finto" }) });
ok(r.ok, `u1 approvato: ora può creare un paziente (HTTP ${r.status})`);
r = await rest("patients?select=id", T.u1); ok((await j(r)).length === 1, "u1 approvato: legge il proprio paziente");
r = await rest("wiki_articles?select=id", T.u1); ok(r.ok && (await j(r)).length === 1, "u1 approvato: la wiki è leggibile (1 voce)");
// REVOCA → torna «in attesa», dati intatti
r = await fn("admin-access", T.admin, { action: "revoke", userId: u1.id }); ok(r.status === 200, "revoca u1");
const after = (await j(await svc(`access_requests?select=approved,rejected_at,decided_at&user_id=eq.${u1.id}`)))[0];
ok(after.approved === false && after.rejected_at === null && after.decided_at, "dopo la revoca: in attesa (approved=false, rejected_at nullo), non rifiutato");
r = await rest("patients?select=id", T.u1); ok((await j(r)).length === 0, "dopo la revoca u1 non vede più i dati (RLS)");
ok((await j(await svc(`patients?select=id&user_id=eq.${u1.id}`))).length === 1, "…ma i dati ci sono ancora (service role): niente è stato cancellato");
r = await rest("wiki_articles?select=id", T.u1); ok(r.ok && (await j(r)).length === 0, "dopo la revoca la wiki torna non leggibile");
r = await fn("admin-access", T.admin, { action: "revoke", userId: u1.id }); ok(r.status === 409, `revocare uno «in attesa»: 409 (${r.status})`);
r = await fn("admin-access", T.admin, { action: "approve", userId: u1.id }); ok(r.status === 200, "u1 riapprovato con un clic");
r = await rest("patients?select=id", T.u1); ok((await j(r)).length === 1, "…e rivede i propri dati");
// rifiuta
r = await fn("admin-access", T.admin, { action: "reject", userId: u1.id }); ok(r.status === 409, `rifiutare un approvato: 409 (${r.status})`);
r = await fn("admin-access", T.admin, { action: "reject", userId: u3.id }); ok(r.status === 200, "rifiuta u3 (in attesa)");
r = await fn("admin-access", T.admin, { action: "reject", userId: u3.id }); ok(r.status === 409, "rifiutare due volte: 409");
r = await fn("admin-access", T.admin, { action: "approve", userId: u3.id }); ok(r.status === 200, "un rifiutato si può approvare");
// auto-revoca admin
await fn("admin-access", T.admin, { action: "approve", userId: admin.id });
r = await fn("admin-access", T.admin, { action: "revoke", userId: admin.id }); ok(r.status === 400, `l'admin non può revocare sé stesso (${r.status})`);
// concorrenza: due approvazioni insieme di u2 → una 200, una 409
const [a, b] = await Promise.all([fn("admin-access", T.admin, { action: "approve", userId: u2.id }), fn("admin-access", T.admin, { action: "approve", userId: u2.id })]);
ok([a.status, b.status].sort().join() === "200,409", `due approvazioni simultanee: ${a.status} + ${b.status}`);
for (const bad of [{ action: "elimina", userId: u2.id }, { action: "approve", userId: "x" }, { action: "approve" }]) { r = await fn("admin-access", T.admin, bad); ok(r.status === 400, `input non valido ${JSON.stringify(bad)}: 400`); }

console.log("── isolamento tra utenti APPROVATI (patients; le altre 4 tabelle sono provate da scripts/test-sql-access.sh)");
const u4 = await mkUser(`fisio4-${tag}@test.it`); const T4 = await login(u4.email);
await fn("admin-access", T.admin, { action: "approve", userId: u4.id });
r = await rest("patients", T4, { method: "POST", body: JSON.stringify({ id: "p4-" + tag, user_id: u4.id, patient_name: "Paziente di u4" }) }); ok(r.ok, "u4 (approvato) crea il proprio paziente");
r = await rest("patients?select=id", T.u1); d = await j(r); ok(d.length === 1 && d[0].id === "p-" + tag, "u1 vede SOLO il proprio paziente, non quello di u4");
r = await rest(`patients?id=eq.p4-${tag}`, T.u1, { method: "PATCH", body: JSON.stringify({ patient_name: "manomesso" }) }); ok((await j(r)).length === 0, "u1 non può modificare il paziente di u4");
r = await rest(`patients?id=eq.p4-${tag}`, T.u1, { method: "DELETE" }); ok((await j(r)).length === 0, "u1 non può cancellare il paziente di u4");
r = await rest("patients", T.u1, { method: "POST", body: JSON.stringify({ id: "x-" + tag, user_id: u4.id, patient_name: "intruso" }) }); ok(r.status >= 400, `u1 non può creare un paziente a nome di u4 (HTTP ${r.status})`);
ok((await j(await svc(`patients?select=patient_name&id=eq.p4-${tag}`)))[0].patient_name === "Paziente di u4", "il paziente di u4 è intatto");

console.log("── wiki_chunks (Fase 6b): scrittura con la service role, ricerca con JWT veri");
const vec = (i) => `[${Array.from({ length: 1024 }, (_, k) => (k === i ? 1 : 0)).join(",")}]`;
const wrow = (version, src, i, text) => ({ version, source: src, article_id: "a", article_title: "A", chunk_index: i, content: text, embedding: vec(i) });
r = await svc("wiki_chunks?on_conflict=version,source", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([wrow("v1", "WIKI:a:0", 0, "vecchio"), wrow("v2", "WIKI:a:0", 0, "nuovo zero"), wrow("v2", "WIKI:a:1", 1, "nuovo uno")]) });
ok(r.ok, `service role: scrive i chunk (HTTP ${r.status})`);
r = await svc("wiki_chunks?on_conflict=version,source", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([wrow("v2", "WIKI:a:0", 0, "nuovo zero")]) });
ok(r.ok, "ripubblicare la stessa versione è innocuo (upsert su version,source)");
const rpcWiki = (tok) => fetch(`${API}/rest/v1/rpc/match_wiki_chunks`, { method: "POST", headers: H(ANON, tok), body: JSON.stringify({ query_embedding: vec(0), match_count: 5 }) });
r = await rpcWiki(T.u1); d = await j(r); ok(r.ok && d.length === 0, "senza puntatore attivo: nessun risultato");
r = await svc("wiki_index_state?on_conflict=id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ id: true, active_version: "v2" }]) });
ok(r.ok, "service role: attiva la versione v2");
await fn("admin-access", T.admin, { action: "approve", userId: u1.id });
r = await rpcWiki(T.u1); d = await j(r);
ok(r.ok && d.length === 2 && d[0].content === "nuovo zero" && Math.abs(d[0].similarity - 1) < 1e-6, `approvato: cerca e trova il chunk più vicino della versione attiva (${r.status})`);
const u5 = await mkUser(`fisio5-${tag}@test.it`); const T5 = await login(u5.email);
r = await rpcWiki(T5); d = await j(r); ok(r.ok && d.length === 0, "utente in attesa: la ricerca non restituisce nulla (RLS)");
r = await svc("wiki_chunks?select=id&version=eq.v2"); ok((await j(r)).length === 2, "…anche se la versione attiva esiste (2 chunk)");
r = await rest("wiki_chunks", T.u1, { method: "POST", body: JSON.stringify(wrow("v9", "WIKI:x:0", 0, "intruso")) }); ok(r.status >= 400, `approvato: non può scrivere wiki_chunks (HTTP ${r.status})`);
r = await rest("wiki_chunks?version=eq.v2", T.u1, { method: "PATCH", body: JSON.stringify({ content: "manomesso" }) }); ok(r.status >= 400 || (await j(r)).length === 0, "approvato: non può modificare i chunk");
r = await rest("wiki_index_state", T.u1, { method: "PATCH", body: JSON.stringify({ active_version: "v1" }) }); ok(r.status >= 400 || (await j(r)).length === 0, "approvato: non può spostare il puntatore");
ok((await j(await svc("wiki_chunks?select=content&version=eq.v2&source=eq.WIKI:a:0")))[0].content === "nuovo zero", "i chunk sono intatti");
r = await fetch(`${API}/rest/v1/rpc/match_wiki_chunks`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ query_embedding: vec(0) }) }); ok(r.status >= 400, `anonimo (senza login): ricerca negata (HTTP ${r.status})`);
r = await svc("wiki_chunks?version=neq.v2", { method: "DELETE" }); ok(r.ok, "pulizia delle versioni vecchie");

console.log("── check-invite inerte");
const before = (await j(await svc(`profiles?select=id&id=eq.${u2.id}`))).length;
r = await fn("check-invite", T.u2, {}); d = await j(r); ok(r.status === 200 && d.ok === true, `risponde ok (${JSON.stringify(d)})`);
r = await fn("check-invite", null, {}); ok(r.status === 200 || r.status === 401, `senza token non cancella nulla (${r.status})`);
ok((await j(await svc(`profiles?select=id&id=eq.${u2.id}`))).length === before, "un profilo appena creato, senza invite_code, NON viene cancellato");
const gone = await fetch(`${API}/auth/v1/admin/users/${u2.id}`, { headers: H(SERVICE) }); ok(gone.ok, "l'utente esiste ancora in Auth");

console.log("── Edge Function con controllo di approvazione (nessuna chiamata AI: gateway non configurato)");
await fn("admin-access", T.admin, { action: "revoke", userId: u2.id });
for (const f of ["embed", "contextualize", "index-document", "rag-search", "drive-upload", "drive-download", "drive-delete", "ai-proxy"]) {
  r = await (f === "drive-download" ? fetch(`${API}/functions/v1/drive-download?fileId=f`, { headers: H(ANON, T.u2) }) : fn(f, T.u2, { documentId: "d", patientId: "p", query: "q", inputs: ["x"], fileId: "f", text: "t", contents: [] })); d = await j(r);
  ok(r.status === 403 && d.code === "access_not_approved", `${f}: utente in attesa → 403 access_not_approved (${r.status}${d?.code ? " " + d.code : ""})`);
}

console.log("── accesso aperto (T7.12): interruttore, scadenza lato server, rifiutati e client");
const rpcAs = (name, tok, body) => fetch(`${API}/rest/v1/rpc/${name}`, { method: "POST", headers: H(ANON, tok), body: JSON.stringify(body ?? {}) });
const ragAs = (tok) => fn("rag-search", tok, { query: "q", patientId: "p" });
// u2 è «in attesa» (revocato sopra). Stato iniziale: spento.
r = await fn("admin-access", T.admin, { action: "list" }); d = await j(r);
ok(r.status === 200 && d.settings && d.settings.open === false && d.settings.effective === false, "list include le impostazioni: spento");
r = await rpcAs("access_status", T.u2); d = await j(r); ok(r.ok && d.approved === false && d.rejected === false, "access_status (JWT vero) per un utente in attesa: non approvato, non rifiutato");
r = await ragAs(T.u2); d = await j(r); ok(r.status === 403 && d.code === "access_not_approved", `spento: u2 in attesa → 403 (${r.status})`);
// permessi e validazione
r = await fn("admin-access", T.u1, { action: "set_open", open: true, duration: "24h" }); ok(r.status === 403, `un fisioterapista NON admin non accende l'interruttore (${r.status})`);
r = await fn("admin-access", null, { action: "set_open", open: true, duration: "24h" }); ok(r.status === 401, `senza login: 401 (${r.status})`);
const revNow = (await j(await fn("admin-access", T.admin, { action: "list" }))).settings.revision; // revisione VALIDA: a decidere il 400 è la validazione di open/duration
for (const bad of [{ action: "set_open" }, { action: "set_open", open: true }, { action: "set_open", open: true, duration: "48h" }, { action: "set_open", open: "si", duration: "24h" }]) {
  r = await fn("admin-access", T.admin, { ...bad, expected_revision: revNow }); ok(r.status === 400, `input non valido ${JSON.stringify(bad)} (con revisione valida): 400`);
}
r = await fn("admin-access", T.admin, { action: "list" }); d = await j(r); ok(d.settings.open === false, "dopo gli input non validi l'interruttore è ancora spento");
// i client non toccano l'interruttore
r = await rest("access_settings?select=open", T.u2); ok(r.status >= 400 || (await j(r)).length === 0, `un utente non legge access_settings (HTTP ${r.status})`);
r = await rest("access_settings?id=eq.true", T.u2, { method: "PATCH", body: JSON.stringify({ open: true }) }); ok(r.status >= 400, `un utente non scrive access_settings (HTTP ${r.status})`);
r = await rpcAs("set_access_open", T.u2, { p_open: true, p_hours: null, p_by: null }); ok(r.status >= 400, `un utente non chiama set_access_open (HTTP ${r.status})`);
r = await rpcAs("set_access_open", T.admin, { p_open: true, p_hours: null, p_by: null }); ok(r.status >= 400, `nemmeno l'admin dal client: solo la funzione con service role (HTTP ${r.status})`);
r = await ragAs(T.u2); d = await j(r); ok(r.status === 403, "dopo i tentativi dei client è ancora spento (u2 → 403)");
// accensione per 24 ore
r = await setOpen({ open: true, duration: "24h" }); d = await j(r);
const until = Date.parse(d.settings?.open_until);
ok(r.status === 200 && d.settings.effective === true && until > Date.now() + 23.9 * 3600e3 && until < Date.now() + 24.1 * 3600e3, `admin apre per 24 ore: effettivo, scadenza fra ~24 h (${r.status})`);
r = await ragAs(T.u2); ok(r.status === 200, `aperto: u2 in attesa NON è più respinto dalle funzioni (HTTP ${r.status})`);
r = await rpcAs("access_status", T.u2); d = await j(r); ok(d.approved === true && d.rejected === false, "aperto: access_status di u2 → approvato");
r = await rest("patients", T.u2, { method: "POST", body: JSON.stringify({ id: "po-" + tag, user_id: u2.id, patient_name: "Creato con accesso aperto" }) }); ok(r.ok, `aperto + RLS: u2 crea un proprio paziente (HTTP ${r.status})`);
r = await rest("patients?select=id", T.u2); ok((await j(r)).length === 1, "aperto: u2 rilegge il proprio paziente");
r = await rest("patients?select=id", T.u1); d = await j(r); ok(d.every((p) => p.id !== "po-" + tag), "aperto: gli altri utenti NON vedono il paziente di u2");
// un RIFIUTATO resta fuori anche con l'accesso aperto
const u6 = await mkUser(`fisio6-${tag}@test.it`); const T6 = await login(u6.email);
r = await fn("admin-access", T.admin, { action: "reject", userId: u6.id }); ok(r.status === 200, "rifiuta u6");
r = await ragAs(T6); d = await j(r); ok(r.status === 403 && d.code === "access_not_approved", `aperto: il rifiutato resta fuori dalle funzioni (${r.status})`);
r = await rpcAs("access_status", T6); d = await j(r); ok(d.approved === false && d.rejected === true, "aperto: access_status del rifiutato → rifiutato");
r = await rest("patients", T6, { method: "POST", body: JSON.stringify({ id: "pr-" + tag, user_id: u6.id, patient_name: "x" }) }); ok(r.status >= 400, `aperto: il rifiutato non scrive nemmeno nel database (HTTP ${r.status})`);
// chiusura: si torna a prima, i dati restano
r = await setOpen({ open: false }); d = await j(r); ok(r.status === 200 && d.settings.effective === false, "admin chiude");
r = await ragAs(T.u2); ok(r.status === 403, "chiuso: u2 di nuovo respinto");
r = await rest("patients?select=id", T.u2); ok((await j(r)).length === 0, "chiuso: u2 non vede più i dati creati durante l'apertura");
ok((await j(await svc(`patients?select=id&id=eq.po-${tag}`))).length === 1, "…ma ci sono ancora (nulla è stato cancellato)");
// scadenza AUTOMATICA lato server: open resta true ma open_until è nel passato → chiuso, senza alcun job
r = await svc("access_settings?id=eq.true", { method: "PATCH", body: JSON.stringify({ open: true, open_until: new Date(Date.now() - 60e3).toISOString() }) }); ok(r.ok, "fixture: interruttore acceso con scadenza già passata");
r = await ragAs(T.u2); ok(r.status === 403, "scaduto: u2 respinto da solo, senza alcun intervento");
r = await fn("admin-access", T.admin, { action: "list" }); d = await j(r); ok(d.settings.open === true && d.settings.effective === false, "list: open vero ma effective falso (scaduto)");
// a tempo indeterminato
r = await setOpen({ open: true, duration: "indefinite" }); d = await j(r); ok(r.status === 200 && d.settings.effective && d.settings.open_until === null, "apertura a tempo indeterminato: nessuna scadenza");
r = await ragAs(T.u2); ok(r.status === 200, "indeterminato: u2 entra");
await setOpen({ open: false });
r = await ragAs(T.u2); ok(r.status === 403, "e dopo la chiusura è di nuovo fuori");
// revisione: una richiesta decisa su uno stato che nel frattempo è cambiato NON si applica (nessun orologio dei client coinvolto)
r = await fn("admin-access", T.admin, { action: "list" }); d = await j(r);
const rev0 = d.settings.revision; ok(Number.isInteger(rev0) && rev0 >= 0 && d.settings.effective === false, `list espone la revisione (${rev0}) e lo stato chiuso`);
r = await fn("admin-access", T.admin, { action: "set_open", open: true, duration: "indefinite", expected_revision: rev0 }); d = await j(r);
ok(r.status === 200 && d.applied === true && d.settings.effective === true && d.settings.revision === rev0 + 1, "apertura con la revisione attuale: applicata, revisione +1");
r = await fn("admin-access", T.admin, { action: "set_open", open: false, expected_revision: rev0 }); d = await j(r);
ok(r.status === 200 && d.applied === false && d.settings.effective === true && d.settings.revision === rev0 + 1, "chiusura decisa sulla revisione VECCHIA: rifiutata (applied=false), resta aperto, stato attuale restituito");
r = await ragAs(T.u2); ok(r.status === 200, "…e infatti u2 entra ancora");
r = await fn("admin-access", T.admin, { action: "set_open", open: false, expected_revision: rev0 + 1 }); d = await j(r);
ok(r.status === 200 && d.applied === true && d.settings.effective === false && d.settings.revision === rev0 + 2, "chiusura con la revisione attuale: applicata");
r = await fn("admin-access", T.admin, { action: "set_open", open: true, duration: "24h", expected_revision: rev0 + 1 }); d = await j(r);
ok(r.status === 200 && d.applied === false && d.settings.effective === false, "l'apertura IN RITARDO (decisa alla revisione vecchia) NON riapre dopo la chiusura");
r = await ragAs(T.u2); ok(r.status === 403, "…u2 resta fuori");
for (const bad of [{ expected_revision: -1 }, { expected_revision: "5" }, { expected_revision: 1.5 }]) { r = await fn("admin-access", T.admin, { action: "set_open", open: false, ...bad }); ok(r.status === 400, `expected_revision non valido ${JSON.stringify(bad)}: 400`); }
r = await fn("admin-access", T.admin, { action: "set_open", open: true, duration: "indefinite" }); ok(r.status === 400, `via HTTP la revisione è OBBLIGATORIA: senza, 400 e nessuna scrittura (${r.status})`);
r = await fn("admin-access", T.admin, { action: "list" }); d = await j(r); ok(d.settings.effective === false && d.settings.revision === rev0 + 2, "…infatti nulla è cambiato");
// intervento manuale (come dal SQL Editor): funzione chiamata con la service role, senza revisione attesa → si applica sempre
r = await svcRpc("set_access_open", { p_open: true, p_hours: null }); d = await j(r);
ok(r.ok && d.applied === true && d.effective === true && d.revision === rev0 + 3, "senza revisione attesa (SQL Editor / service role): si applica sempre e porta la revisione avanti");
r = await fn("admin-access", T.admin, { action: "set_open", open: false, expected_revision: rev0 + 2 }); d = await j(r);
ok(d.applied === false && d.settings.effective === true, "dopo un intervento manuale, una richiesta decisa PRIMA è rifiutata");
await setOpen({ open: false });
// NB: delete-patient-data NON si prova qui: con segreti Drive anche finti ma non vuoti chiamerebbe davvero l'endpoint token di Google.
// Si prova solo ciò che si ferma PRIMA di Drive (il 403 di approvazione, mai raggiunto da un utente in attesa).
console.log(`\n${fail === 0 ? "✔" : "✘"} ${pass} ok, ${fail} falliti`);
process.exit(fail ? 1 : 0);
