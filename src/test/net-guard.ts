// Blocco della rete per i test Node/TypeScript (senza dipendenze, così è provabile da solo).
// Copre fetch, node:net (e quindi http/https), node:dns e node:dgram. NON copre processi figli né
// moduli nativi: per la garanzia vera, eseguire i test senza rete (scripts/run-offline.sh).
import dgram from "node:dgram";
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";

export const attempts: string[] = [];

export function isLocal(host: unknown): boolean {
  if (typeof host !== "string" || host === "") return true;
  return host === "localhost" || host === "::1" || host === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(host);
}

function block(host: unknown): never {
  attempts.push(String(host));
  throw new Error(`Rete bloccata nei test (host: ${String(host)}). Usa un mock offline.`);
}

export function installNetGuard(): void {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    try {
      const host = new URL(url, "http://localhost").hostname;
      if (!isLocal(host)) block(host);
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("Rete bloccata")) throw e;
    }
    attempts.push(String(input)); // anche le richieste locali non simulate: serve un mock di fetch
    throw new Error("Rete bloccata nei test: usa un mock di fetch per questa richiesta.");
  }) as typeof fetch;

  const realConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    // net.connect() passa a socket.connect() un ARRAY [opzioni, callback]: si guarda dentro.
    const a = Array.isArray(args[0]) ? (args[0] as unknown[]) : args;
    const first = a[0];
    let host: unknown;
    if (typeof first === "object" && first !== null) {
      const o = first as { host?: string; path?: string };
      host = o.path ? undefined : o.host; // senza host Node usa localhost; con path è un socket locale
    } else if (typeof first === "number" || (typeof first === "string" && /^\d+$/.test(first))) {
      host = typeof a[1] === "string" ? a[1] : undefined; // porta (anche come stringa numerica) + host
    } // altra stringa = percorso di un socket locale
    if (!isLocal(host)) block(host);
    return (realConnect as (...x: unknown[]) => net.Socket).apply(this, args);
  } as typeof net.Socket.prototype.connect;

  // DNS: tutte le famiglie (callback, promise, Resolver). Il primo argomento è host/indirizzo.
  const DNS_FUNCS = [
    "lookup", "lookupService", "resolve", "resolve4", "resolve6", "resolveAny", "resolveCaa",
    "resolveCname", "resolveMx", "resolveNaptr", "resolveNs", "resolvePtr", "resolveSoa",
    "resolveSrv", "resolveTxt", "reverse",
  ];
  const wrapDns = (target: Record<string, unknown>) => {
    // Elenco noto + tutto ciò che il runtime espone con prefisso resolve*/reverse*: copre anche le API nuove
    // (es. resolveTlsa) senza aggiornare l'elenco a mano.
    const dynamic = Object.getOwnPropertyNames(target).filter((n) => /^(resolve|reverse)/.test(n));
    for (const name of new Set([...DNS_FUNCS, ...dynamic])) {
      const real = target[name];
      if (typeof real !== "function") continue;
      target[name] = function (this: unknown, host: unknown, ...rest: unknown[]) {
        // lookup() risolve anche "localhost" senza rete; resolve*/reverse/lookupService interrogano un
        // server DNS: bloccati sempre.
        if (name !== "lookup" || !isLocal(host)) block(host);
        return (real as (...x: unknown[]) => unknown).call(this, host, ...rest);
      };
    }
  };
  wrapDns(dns as unknown as Record<string, unknown>);
  wrapDns(dns.promises as unknown as Record<string, unknown>);
  wrapDns(dns.Resolver.prototype as unknown as Record<string, unknown>);
  wrapDns(dns.promises.Resolver.prototype as unknown as Record<string, unknown>);
  syncBuiltinESMExports(); // gli import con nome (import { resolve4 } from "node:dns") vedono le funzioni protette

  // UDP: sia connect() sia send() con destinazione esplicita.
  const realUdpConnect = dgram.Socket.prototype.connect;
  dgram.Socket.prototype.connect = function (this: dgram.Socket, ...args: unknown[]) {
    const host = typeof args[1] === "string" ? args[1] : undefined; // connect(port[, address][, callback])
    if (!isLocal(host)) block(host);
    return (realUdpConnect as (...x: unknown[]) => void).apply(this, args);
  } as typeof dgram.Socket.prototype.connect;
  const realSend = dgram.Socket.prototype.send;
  dgram.Socket.prototype.send = function (this: dgram.Socket, ...args: unknown[]) {
    const strArgs = args.filter((x) => typeof x === "string") as string[];
    const host = strArgs.length ? strArgs[strArgs.length - 1] : undefined;
    if (!isLocal(host)) block(host);
    return (realSend as (...x: unknown[]) => void).apply(this, args);
  } as typeof dgram.Socket.prototype.send;
}
