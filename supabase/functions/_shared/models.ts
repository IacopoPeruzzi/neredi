// Scelta del modello LOCALE per una richiesta di ai-proxy. Logica PURA (provata in models.test.ts).
// Il frontend continua a mandare i nomi dei modelli di DiDi (src/config/constants.ts): per il server sono solo ETICHETTE del compito.
// Contano due cose: se la richiesta contiene immagini (serve un modello con visione) e se è la chat clinica (etichetta MODEL_CHAT).
// Niente scala di modelli sempre più cari: in locale c'è un modello per compito, e su un errore transitorio si riprova lo stesso.

import type { LocalModels } from "./local-llm.ts";

/** Etichetta con cui il frontend chiede la chat clinica (VITE_MODEL_CHAT ↔ secret MODEL_CHAT, stesso valore predefinito). */
export const DEFAULT_CHAT_LABEL = "gemini-3.1-flash-lite";

export function pickLocalModel(requested: string, withImages: boolean, models: LocalModels, chatLabel = DEFAULT_CHAT_LABEL): string {
  if (withImages) return models.vision;
  if (requested === chatLabel) return models.chat;
  return models.text;
}
