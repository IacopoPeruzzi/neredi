// Contatore di traffico SOLO PER SVILUPPO (T3.1): somma i byte che tornano da Supabase, per richiesta, per misurare l'egress
// prima e dopo le ottimizzazioni. Spento di default: si attiva con `localStorage["didi_egress_meter"] = "1"` (poi ricarica).
// Legge i risultati con `window.__egress.report()` (tabella) e `window.__egress.reset()`.
//
// Funziona solo in sviluppo (`import.meta.env.DEV`): in produzione il flag è ignorato.
// Misura la dimensione DECODIFICATA del corpo (`clone().arrayBuffer()`), quindi è un limite superiore dell'egress reale
// (che è compresso). Non cambia nessuna richiesta né risposta. ponytail: legge una copia di ogni risposta (anche i PDF) →
// solo per misure in locale, mai in produzione.

export interface EgressEntry {
  count: number;
  bytes: number;
}

export interface EgressMeter {
  byRequest: Map<string, EgressEntry>;
  total(): EgressEntry;
  reset(): void;
  /** Righe ordinate per byte decrescenti, pronte per `console.table`. */
  report(): Array<{ richiesta: string; chiamate: number; byte: number }>;
}

export function createEgressMeter(): EgressMeter {
  const byRequest = new Map<string, EgressEntry>();
  return {
    byRequest,
    total() {
      let count = 0;
      let bytes = 0;
      for (const e of byRequest.values()) {
        count += e.count;
        bytes += e.bytes;
      }
      return { count, bytes };
    },
    reset: () => byRequest.clear(),
    report: () =>
      [...byRequest.entries()]
        .map(([richiesta, e]) => ({ richiesta, chiamate: e.count, byte: e.bytes }))
        .sort((a, b) => b.byte - a.byte),
  };
}

/** Chiave di raggruppamento: metodo + percorso (+ colonne richieste da PostgREST, che distinguono liste leggere e pesanti). */
export function requestKey(method: string, rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const select = u.searchParams.get("select");
    // Solo nomi di colonna semplici: espressioni JSON (`col->>chiave`), alias e filtri possono contenere dati e non si registrano.
    const columns = select
      ?.split(",")
      .map((c) => (/^[a-z_][a-z0-9_]*$/i.test(c.trim()) ? c.trim() : "…"))
      .join(",");
    return `${method.toUpperCase()} ${u.pathname}${columns ? `?select=${columns.slice(0, 120)}` : ""}`;
  } catch {
    return `${method.toUpperCase()} ${rawUrl.slice(0, 80)}`;
  }
}

/** Avvolge un `fetch`: per gli URL che iniziano con `baseUrl` conta i byte della risposta. Le altre richieste passano intatte. */
export function wrapFetchWithMeter(inner: typeof fetch, meter: EgressMeter, baseUrl: string): typeof fetch {
  const origin = new URL(baseUrl).origin;
  return async (input, init) => {
    const response = await inner(input, init);
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let sameOrigin = false;
    try {
      sameOrigin = new URL(url).origin === origin;
    } catch {
      /* URL relativo o non valido: non è il nostro host */
    }
    if (!sameOrigin) return response;
    const method = init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET");
    const key = requestKey(method, url);
    // Il conteggio avviene su una COPIA, in background: la risposta originale torna subito a chi chiama (anche per gli stream).
    void response
      .clone()
      .arrayBuffer()
      .then((buf) => {
        const entry = meter.byRequest.get(key) ?? { count: 0, bytes: 0 };
        entry.count += 1;
        entry.bytes += buf.byteLength;
        meter.byRequest.set(key, entry);
      })
      .catch(() => {
        /* il contatore non deve mai rompere una richiesta */
      });
    return response;
  };
}

/** Attiva il contatore sul `fetch` globale se il flag è acceso. Senza flag non fa nulla. Restituisce il contatore (o null). */
export function installEgressMeterIfEnabled(baseUrl: string, enabled: boolean, target: typeof globalThis = globalThis): EgressMeter | null {
  if (!enabled) return null;
  const meter = createEgressMeter();
  target.fetch = wrapFetchWithMeter(target.fetch.bind(target), meter, baseUrl);
  (target as unknown as { __egress: unknown }).__egress = Object.assign(meter, {
    print: () => console.table(meter.report()),
  });
  return meter;
}
