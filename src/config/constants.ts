// Costanti globali del progetto.
// Tutte le stringhe/hardcoded che non sono logica ma configurazione.

// Email autorizzate al bridge locale Gemini CLI (modalità "abbonamento Google").
// L'utente corrente deve essere in questa lista per usare il bridge; altrimenti
// il sistema forza la modalità AI proxy.
export const GEMINI_BRIDGE_EMAILS: readonly string[] = [
  "iacopo.peruzzi90@gmail.com",
] as const;

// Email che ha accesso completo alla dashboard admin (oltre alle funzionalità normali).
export const ADMIN_EMAIL = "iacopo.peruzzi90@gmail.com";

// ── Modelli, configurabili da .env (VITE_MODEL_*) ─────────────────────────────
//
// NeReDi (07/12/2026): l'AI gira su un MODELLO LOCALE. Questi nomi Gemini restano solo come ETICHETTE del compito che il frontend manda ad
// ai-proxy: il server sceglie il modello locale vero (supabase/functions/_shared/models.ts) — chat se l'etichetta è MODEL_CHAT (secret
// MODEL_CHAT, stesso valore), modello con visione se la richiesta contiene immagini, altrimenti il modello di base. Le note sotto su costi
// e scale di modelli valgono per DiDi.
//
// REGOLA PRODOTTO: gemini-2.5-flash-lite è il modello dei task meccanici (PDF, OCR),
// dove il volume di token è alto e il lavoro è meccanico: lì è il più economico.
// La CHAT clinica usa gemini-3.1-flash-lite — generazione più recente, più veloce e
// più capace di 2.5-flash-lite, e più economica di 2.5-flash su cui girava prima.
// NB: 3.1-flash-lite costa PIÙ di 2.5-flash-lite ($0.25/$1.50 per 1M token contro
// $0.10/$0.40): non va esteso ai task PDF/OCR senza rifare il conto dei token.
// Per i task su lite, il passaggio a flash avviene SOLO in casi disperati — cioè
// quando l'alternativa sarebbe un errore bloccante (sovraccarico 503 dopo aver
// esaurito i retry sul lite). Quando il fallback scatta davvero, la UI informa l'utente
// con un messaggio (non d'allarme).
//
// Per cambiare il modello di un task: modifica il valore in .env. Accanto a ogni
// chiave .env trovi gli altri modelli disponibili COMMENTATI, così basta scambiare
// la riga commentata con quella attiva per cambiare modello rapidamente.
//
// Helper: legge una VITE_* env var, con fallback al default se assente/vuota.
// Guardia su import.meta.env: in contesti non-Vite (es. tsx/Node per gli script
// e gli smoke test) import.meta.env può non esistere → si usa il default.
const envModel = (key: string, fallback: string): string => {
  const env = (typeof import.meta !== "undefined" ? (import.meta as any).env : undefined) as
    | Record<string, string | undefined>
    | undefined;
  const v = env?.[key]?.trim();
  return v && v.length > 0 ? v : fallback;
};

// Modello primario per ogni task.
// - MODEL_CHAT:    chat di ragionamento clinico (3.1-flash-lite: qualità/latenza).
// - MODEL_PDF_TEXT: estrazione/trascrizione testo da PDF (task meccanico).
// - MODEL_PDF_IMAGE: OCR su pagine-immagine (richiede più capacità).
export const MODEL_CHAT = envModel("VITE_MODEL_CHAT", "gemini-3.1-flash-lite");
export const MODEL_PDF_TEXT = envModel("VITE_MODEL_PDF_TEXT", "gemini-2.5-flash-lite");
// OCR pagine-immagine: default a lite (requisito prodotto: flash-lite ovunque). flash-lite
// supporta input multimodale; per i rari scan di bassa qualità si può alzare via env.
export const MODEL_PDF_IMAGE = envModel("VITE_MODEL_PDF_IMAGE", "gemini-2.5-flash-lite");
// OCR nelle RILETTURE chieste dal fisioterapista («Ri-analizza» da capo o guardando le pagine, «Rileggi pagine mancanti»): modello più capace, costa
// di più per pagina ma la spesa resta limitata ai casi in cui lo si chiede. Provato il 19/10/2026 su referti scansionati con carattere a punti:
// sigle e segnalazioni H/L più fedeli (vedi docs/CHECKLIST_PASSAGGIO_PROD.md). Va consentito anche in ai-proxy (MODEL_OCR_REANALYZE).
export const MODEL_PDF_IMAGE_REANALYZE = envModel("VITE_MODEL_PDF_IMAGE_REANALYZE", "gemini-3.8-flash");

// Modello "full": primo gradino di escalation quando un modello lite fallisce (503, risposta
// vuota). gemini-3-flash è disponibile solo in preview, da cui il suffisso nell'id.
export const MODEL_FALLBACK_FULL = envModel("VITE_MODEL_FALLBACK_FULL", "gemini-3-flash-preview");

// Alias retrocompatibili (il codice esistente li usava ovunque).
// CHAT_FALLBACK_MODEL è, malgrado il nome, il modello di DEFAULT della chat.
export const CHAT_FALLBACK_MODEL = MODEL_CHAT;
export const CHAT_FULL_MODEL = MODEL_FALLBACK_FULL;


// Soglia di chunking del testo per la fase di analisi/validazione PDF.
// Il testo del documento viene spezzato in blocchi di max N caratteri
// per rientrare nei limiti di contesto del modello.
export const ANALYSIS_TEXT_CHUNK_CHARS = 18000;

// ── Fasi del workflow paziente (upload → validazione → chat) ─────────────────
// Condiviso tra App.tsx (stato) e Sidebar.tsx (tracker di navigazione).
export type Phase = "upload" | "validation" | "reasoning";
export const PHASE_ORDER: Phase[] = ["upload", "validation", "reasoning"];
export const PHASE_LABELS: Record<Phase, string> = {
  upload: "Documenti",
  validation: "Validazione",
  reasoning: "Chat",
};
