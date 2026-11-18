// Anteprima UI: Supabase finto in memoria. NON è usato da app né test: serve solo a
// `vite build -c preview/vite.preview.config.ts` per vedere le schermate senza backend.
const now = Date.now();
const iso = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();

const USER_ID = "00000000-0000-4000-8000-000000000001";
const user = { id: USER_ID, email: "iacopo.peruzzi90@gmail.com", user_metadata: { name: "Iacopo" }, app_metadata: {} };
const session = { access_token: "preview", refresh_token: "preview", expires_in: 3600, token_type: "bearer", user };

const patients = [
  ["p1", "Marco Bianchi", "Marco", "Bianchi", 60 * 3],
  ["p2", "Giulia Ferri", "Giulia", "Ferri", 60 * 26],
  ["p3", "Luca Romano", "Luca", "Romano", 60 * 24 * 4],
  ["p4", "Elena Conti", "Elena", "Conti", 60 * 24 * 11],
].map(([id, patient_name, first_name, last_name, ago]) => ({
  id, user_id: USER_ID, patient_name, first_name, last_name,
  anonymizer_patient_id: `P-${String(id).slice(1).padStart(3, "0")}`,
  archived_at: null, created_at: iso(Number(ago) + 500), updated_at: iso(Number(ago)),
}));

const messages = [
  { role: "model", text: "Sono NeReDi, un partner dialogico critico: ti aiuto ad affinare la diagnosi differenziale muscoloscheletrica e a intercettare i bias cognitivi. Il focus è l'inquadramento diagnostico, non la prescrizione di test o trattamenti. Presentami il caso: anamnesi, meccanismo lesivo, presentazione clinica ed eventuali referti." },
  { role: "user", text: "Uomo di 42 anni, dolore laterale di spalla destra da 6 settimane, insorto dopo lavori di tinteggiatura sopra la testa. Arco doloroso 70-120°, dolore notturno sul lato." },
  { role: "model", text: "Insorgenza da sovraccarico progressivo con arco doloroso: una prima ipotesi è la tendinopatia della cuffia, ma quali altre condizioni compatibili stiamo escludendo troppo in fretta? Hai già escluso bandiere rosse e raccolto bandiere gialle (lavoro, sonno, convinzioni sul dolore)?" },
  { role: "user", text: "Nessuna red flag. Ho fatto Hawkins-Kennedy positivo e Jobe positivo. Per me è conflitto subacromiale." },
  { role: "model", text: "Che grado di confidenza dai a questa diagnosi? Se fosse errata, quale test te lo mostrerebbe subito, e quale esito ti aspetteresti? Considera anche il cluster di Park e la rotazione esterna contro resistenza prima di etichettare il paziente." },
];

const sessions = [
  { id: "s1", user_id: USER_ID, patient_id: "p1", patient_name: "Marco Bianchi", session_name: "Prima valutazione spalla dx", messages, documents_data: [], files: [], feedback: null, anonymizer_patient_id: "P-001", anonymizer_first_name: "Marco", anonymizer_last_name: "Bianchi", created_at: iso(60 * 4), updated_at: iso(60 * 3) },
  { id: "s2", user_id: USER_ID, patient_id: "p2", patient_name: "Giulia Ferri", session_name: "Lombalgia con irradiazione", messages: [], documents_data: [], files: [], feedback: null, anonymizer_patient_id: "P-002", created_at: iso(60 * 27), updated_at: iso(60 * 26) },
  { id: "s3", user_id: USER_ID, patient_id: "p3", patient_name: "Luca Romano", session_name: "Ginocchio post-LCA", messages: [], documents_data: [], files: [], feedback: null, anonymizer_patient_id: "P-003", created_at: iso(60 * 24 * 5), updated_at: iso(60 * 24 * 4) },
];

// Stato iniziale vuoto (nessun paziente): si parte da zero. `patients`/`sessions` sopra restano come dati di esempio.
const tables: Record<string, any[]> = {
  patients: [], sessions: [], patient_documents: [], document_texts: [], document_chunks: [], wiki_articles: [],
  profiles: [{ id: USER_ID, email: user.email, display_name: "Iacopo", role: "fisioterapista", gender: null, created_at: iso(9999), updated_at: iso(9999) }],
  access_requests: [{ user_id: USER_ID, approved: true, rejected_at: null }],
};

function builder(table: string) {
  let op = "select"; let payload: any; const filters: Array<(r: any) => boolean> = [];
  let ord: [string, boolean] | null = null; let lim = Infinity; let one: "single" | "maybe" | null = null;
  const b: any = {};
  const self = () => b;
  b.select = () => b;
  for (const o of ["insert", "update", "upsert", "delete"]) b[o] = (p?: any) => { op = o; payload = p; return b; };
  b.eq = (c: string, v: any) => (filters.push((r) => r[c] === v), b);
  b.is = (c: string, v: any) => (filters.push((r) => (r[c] ?? null) === v), b);
  b.in = (c: string, v: any[]) => (filters.push((r) => v.includes(r[c])), b);
  for (const f of ["neq", "ilike", "like", "match", "or", "not", "gte", "lte", "gt", "lt", "contains", "range"]) b[f] = self;
  b.order = (c: string, o?: { ascending?: boolean }) => ((ord = [c, o?.ascending !== false]), b);
  b.limit = (n: number) => ((lim = n), b);
  b.single = () => ((one = "single"), b);
  b.maybeSingle = () => ((one = "maybe"), b);
  b.then = (res: any, rej: any) => {
    const rows = (tables[table] ??= []);
    let out: any[] = rows.filter((r) => filters.every((f) => f(r)));
    if (op === "insert") { const items = [].concat(payload); items.forEach((i: any) => rows.push({ ...i })); out = items; }
    else if (op === "update") out.forEach((r) => Object.assign(r, payload, { updated_at: new Date().toISOString() }));
    else if (op === "delete") tables[table] = rows.filter((r) => !out.includes(r));
    if (ord) { const [c, asc] = ord; out = [...out].sort((a, z) => (a[c] > z[c] ? 1 : a[c] < z[c] ? -1 : 0) * (asc ? 1 : -1)); }
    out = out.slice(0, lim);
    const data = one ? out[0] ?? null : out;
    return Promise.resolve({ data, error: null, count: out.length }).then(res, rej);
  };
  return b;
}

const listeners: Array<(e: string, s: any) => void> = [];
export const SUPABASE_URL = "https://preview.invalid";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_preview";
export const supabase: any = {
  from: builder,
  rpc: async (name: string) => (name === "access_status" ? { data: { approved: true, rejected: false }, error: null } : { data: null, error: null }),
  auth: {
    getSession: async () => ({ data: { session }, error: null }),
    getUser: async () => ({ data: { user }, error: null }),
    onAuthStateChange: (cb: any) => { listeners.push(cb); setTimeout(() => cb("INITIAL_SESSION", session), 0); return { data: { subscription: { unsubscribe() {} } } }; },
    signOut: async () => ({ error: null }),
    signInWithOAuth: async () => ({ data: {}, error: null }),
    linkIdentity: async () => ({ data: {}, error: null }),
  },
  functions: { invoke: async () => ({ data: null, error: { message: "Anteprima: nessun backend collegato" } }) },
  storage: { from: () => ({ upload: async () => ({ data: null, error: null }), download: async () => ({ data: null, error: { message: "preview" } }) }) },
  channel: () => ({ on() { return this; }, subscribe() { return this; }, unsubscribe() {} }),
  removeChannel: () => {},
};
