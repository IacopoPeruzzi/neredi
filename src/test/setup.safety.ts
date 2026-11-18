// Sicurezza dei test (Vitest): da usare in `setupFiles`. Rete bloccata e chiavi reali rimosse.
// La lista delle chiavi è la stessa del progetto (.ai-safety.json): una sola fonte di verità.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, afterEach, expect } from "vitest";

import { attempts, installNetGuard } from "./net-guard";

const cfgPath = resolve(process.cwd(), ".ai-safety.json");
let cfg: { credential_env_to_clear?: string[] };
try {
  cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
} catch {
  throw new Error(".ai-safety.json non trovato o non valido: i test NON sono protetti. Crealo con l'elenco delle variabili da rimuovere.");
}
for (const name of cfg.credential_env_to_clear ?? []) delete process.env[name];

installNetGuard();

// NON si azzerano i tentativi all'inizio: quelli avvenuti all'importazione o in un hook di ambito più
// ampio fanno fallire il primo test invece di sparire.
afterEach(() => {
  // Anche se il codice cattura l'errore, un tentativo di rete bloccato fa fallire il test.
  const seen = [...attempts];
  attempts.length = 0;
  expect(seen, "Tentativo di rete non simulato").toEqual([]);
});

// Tentativi avvenuti in hook di chiusura (afterAll, finalizer): non devono sparire.
afterAll(() => {
  const seen = [...attempts];
  attempts.length = 0;
  expect(seen, "Tentativo di rete non simulato durante la chiusura").toEqual([]);
});
