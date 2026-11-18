// Scelta dei modelli di ai-proxy: allowlist richiedibile e catena di tentativi. Logica PURA (provata in models.test.ts).
// Prima stava in ai-proxy/index.ts.

export interface ModelConfig {
  /** Modello di base (flash-lite): default di ogni richiesta e primo gradino della scala. */
  primary: string;
  /** Chat clinica: fuori dalla scala, ma richiedibile. */
  chat: string;
  /** Primo gradino di escalation. */
  fallbackFull: string;
  /** Ultima spiaggia: MAI richiedibile dal client, ci si arriva solo per escalation. */
  lastResort: string;
  /** OCR nelle riletture chieste dal fisioterapista: modello opzionale, più capace e più caro. Richiedibile; se non risponde si ripiega sulla scala. */
  ocrReanalyze: string;
}

/** Ordine dal più economico al più capace, senza duplicati. */
export function modelLadder(c: ModelConfig): string[] {
  return [...new Set([c.primary, c.fallbackFull, c.lastResort])];
}

/** Modelli che il client può chiedere (controllo costi): qualsiasi altro → primario. */
export function allowedModels(c: ModelConfig): Set<string> {
  return new Set([c.primary, c.chat, c.fallbackFull, c.ocrReanalyze]);
}

/**
 * Tentativi a partire dal modello richiesto, SOLO su errore transitorio o risposta vuota (mai per scelta del client).
 * - nella scala: tutti i gradini successivi;
 * - modello OCR opzionale: lui, poi TUTTA la scala (primario compreso: se il gateway non lo conosce si ripiega sul modello di sempre);
 * - altri modelli fuori scala (la chat): lui, poi i gradini sopra il primario.
 */
export function escalationChain(model: string, c: ModelConfig): string[] {
  const ladder = modelLadder(c);
  const i = ladder.indexOf(model);
  if (i >= 0) return ladder.slice(i);
  if (model === c.ocrReanalyze) return [model, ...ladder];
  return [model, ...ladder.slice(1)];
}

/** Il modello opzionale non blocca la richiesta se fallisce (anche con un errore NON transitorio, p.es. «modello sconosciuto»): si passa al successivo. */
export function isOptionalModel(model: string, c: ModelConfig): boolean {
  return model === c.ocrReanalyze && !modelLadder(c).includes(model) && model !== c.chat;
}
