// Supabase finto per i test: sostituisce `@/integrations/supabase/external` in TUTTI i
// test (vi.mock globale in setup.ts), così nessun test può toccare il database vero.
//
// - `from(tabella)` restituisce un query builder concatenabile che registra ogni
//   chiamata in `fake.queries` e si risolve con quanto restituisce `fake.respond`.
// - `select()` senza colonne o con `*` fa FALLIRE il test: è la regola "mai SELECT *"
//   di CLAUDE.md (egress), trasformata in un controllo automatico.
// - `fetch` verso le edge function si stubba con `mockFetch` (vedi sotto).
import { vi } from "vitest";
import { attempts } from "./net-guard";

export const FAKE_SUPABASE_URL = "https://fake.supabase.test";

export interface QueryCall {
  table: string;
  /** Operazione principale: select | insert | update | upsert | delete. */
  op: string;
  /** Payload di insert/update/upsert, colonne della select. */
  payload?: unknown;
  /** Secondo argomento di insert/update/upsert/select (onConflict, count, …). */
  options?: Record<string, unknown>;
  columns?: string;
  /** Filtri e modificatori nell'ordine in cui sono stati chiamati: ["eq", "id", "x"], … */
  filters: unknown[][];
  /** true con single() o maybeSingle(); `mode` dice quale dei due. */
  single: boolean;
  mode?: "single" | "maybeSingle";
}

export interface QueryResult {
  data?: unknown;
  error?: { message: string; code?: string } | null;
  count?: number | null;
}

const FILTERS = [
  "eq", "neq", "in", "is", "ilike", "like", "match", "or", "not", "gte", "lte", "gt", "lt",
  "contains", "order", "limit", "range",
];

function assertExplicitColumns(table: string, columns?: string) {
  // Anche le relazioni annidate (`autore(*)`, `a:profiles(*)`) contano: qualsiasi `*`.
  if (!columns || columns.includes("*")) {
    throw new Error(`SELECT * vietato (tabella "${table}"): elenca le colonne (vedi CLAUDE.md, egress).`);
  }
}

function builder(table: string, fake: FakeSupabase) {
  const call: QueryCall = { table, op: "", filters: [], single: false };
  const b: Record<string, unknown> = {};
  const chain = (fn: (...a: unknown[]) => void) => (...a: unknown[]) => {
    fn(...a);
    return b;
  };
  b.select = chain((columns?: unknown, options?: unknown) => {
    assertExplicitColumns(table, columns as string | undefined);
    // select dopo insert/update = "returning": resta l'operazione principale.
    if (!call.op) {
      call.op = "select";
      if (options) call.options = options as Record<string, unknown>;
    }
    call.columns = columns as string;
  });
  for (const op of ["insert", "update", "upsert", "delete"]) {
    b[op] = chain((payload?: unknown, options?: unknown) => {
      call.op = op;
      call.payload = payload;
      if (options) call.options = options as Record<string, unknown>;
    });
  }
  for (const f of FILTERS) b[f] = chain((...a: unknown[]) => call.filters.push([f, ...a]));
  b.single = chain(() => {
    call.single = true;
    call.mode = "single";
  });
  b.maybeSingle = chain(() => {
    call.single = true;
    call.mode = "maybeSingle";
  });
  // Thenable: `await supabase.from(...)...` risolve qui.
  b.then = (resolve: (r: unknown) => unknown, reject?: (e: unknown) => unknown) => {
    fake.queries.push(call);
    let raw: QueryResult | undefined | Promise<QueryResult | undefined>;
    try {
      raw = fake.respond(call);
    } catch (e) {
      return Promise.reject(e).then(resolve, reject);
    }
    const finish = (result: QueryResult | undefined) => {
      result = result ?? {};
      // Default come supabase-js: una scrittura senza .select() restituisce data null;
      // con .select() (returning) restituisce le righe scritte, cioè il payload.
      const isWrite = call.op !== "select";
      const returned = call.payload === undefined ? [] : Array.isArray(call.payload) ? call.payload : [call.payload];
      const defaultData = isWrite ? (call.columns ? returned : null) : call.single ? null : [];
      let data = result.data !== undefined ? result.data : defaultData;
      let error = result.error ?? null;
      // Cardinalità come PostgREST: un array configurato viene ridotto a una riga
      // (0 → null, 1 → la riga, più di 1 → PGRST116); single() senza righe è un
      // errore, maybeSingle() no.
      const pgrst116 = { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" };
      if (call.single && Array.isArray(data)) {
        if (data.length > 1) {
          data = null;
          error = error ?? pgrst116;
        } else {
          data = data[0] ?? null;
        }
      }
      if (call.mode === "single" && data === null && !error) error = pgrst116;
      return { data, error, count: result.count ?? null };
    };
    // `respond` può restituire una Promise: serve ai test per tenere sospesa una risposta (richiesta lenta).
    const settled = raw instanceof Promise ? raw.then(finish) : Promise.resolve(finish(raw));
    return settled.then(resolve, reject);
  };
  return b;
}

export interface FakeSupabase {
  queries: QueryCall[];
  /** Decide la risposta di ogni query. Default: lista vuota / null, nessun errore. */
  respond: (call: QueryCall) => QueryResult | undefined | Promise<QueryResult | undefined>;
  session: { access_token: string; user: { id: string; email: string } } | null;
  authListeners: Array<(event: string, session: unknown) => void>;
  client: ReturnType<typeof makeClient>;
}

function makeClient(fake: FakeSupabase) {
  return {
    from: (table: string) => builder(table, fake),
    // rpc passa da `respond` come una query con table "rpc:<nome>" e op "rpc" (payload = argomenti): i test la stubbano come le tabelle.
    rpc: vi.fn(async (name: string, args?: unknown) => {
      const call: QueryCall = { table: `rpc:${name}`, op: "rpc", payload: args, filters: [], single: false };
      fake.queries.push(call);
      const r = (await fake.respond(call)) ?? {};
      return { data: r.data ?? null, error: r.error ?? null };
    }),
    functions: { invoke: vi.fn(async (_fn: string, _opts?: any): Promise<{ data: any; error: any }> => ({ data: null, error: null })) },
    auth: {
      getSession: vi.fn(async () => ({ data: { session: fake.session }, error: null })),
      getUser: vi.fn(async () => ({ data: { user: fake.session?.user ?? null }, error: null })),
      onAuthStateChange: vi.fn((cb: (event: string, session: unknown) => void) => {
        fake.authListeners.push(cb);
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
      signInWithPassword: vi.fn(async () => ({ data: { session: fake.session, user: fake.session?.user ?? null }, error: null })),
      signUp: vi.fn(async () => ({ data: { session: null, user: null }, error: null })),
      signOut: vi.fn(async () => {
        // Come il client vero: sessione azzerata ed evento SIGNED_OUT ai listener.
        fake.session = null;
        fake.authListeners.forEach((cb) => cb("SIGNED_OUT", null));
        return { error: null };
      }),
      signInWithOAuth: vi.fn(async () => ({ data: {}, error: null })),
      linkIdentity: vi.fn(async () => ({ data: {}, error: null })),
      resetPasswordForEmail: vi.fn(async () => ({ data: {}, error: null })),
      updateUser: vi.fn(async () => ({ data: { user: fake.session?.user ?? null }, error: null })),
    },
  };
}

export const fake = {} as FakeSupabase;

/** Ripristina lo stato del fake: chiamato prima di ogni test da setup.ts. */
export function resetFakeSupabase() {
  fake.queries = [];
  fake.respond = () => undefined;
  fake.session = { access_token: "test-token", user: { id: "user-1", email: "medico@test.it" } };
  fake.authListeners = [];
  fake.client = makeClient(fake);
}
resetFakeSupabase();

/** Proxy stabile: i moduli importano `supabase` una volta sola, il client dietro cambia a ogni test. */
export const supabaseProxy = new Proxy({} as ReturnType<typeof makeClient>, {
  get: (_t, prop) => fake.client[prop as keyof ReturnType<typeof makeClient>],
});

// ─── fetch verso le edge function ───────────────────────────────────────────

type FetchHandler = (body: unknown, init: RequestInit) => unknown | Response | Promise<unknown | Response>;

/**
 * Stubba `fetch` instradando per nome di edge function (`/functions/v1/<nome>`).
 * Un handler che restituisce un oggetto → 200 JSON; una `Response` passa com'è.
 * Una chiamata non prevista fa fallire il test: niente rete vera per sbaglio.
 */
export function mockFetch(routes: Record<string, FetchHandler>) {
  const spy = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const name = url.match(/\/functions\/v1\/([^/?]+)/)?.[1];
    const handler = name ? routes[name] : undefined;
    if (!handler) {
      attempts.push(url); // registrato: fa fallire il test anche se il codice cattura l'errore
      throw new Error(`fetch non previsto nel test: ${url}`);
    }
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    const out = await handler(body, init);
    return out instanceof Response ? out : jsonResponse(out);
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
