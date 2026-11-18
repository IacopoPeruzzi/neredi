// Prompt di sistema per il modello Gemini.
// Costruiti in base al contesto corrente.

// Limite di testo del PDF (caratteri) prima di troncare e avvisare l'utente.
// Il modello Gemini 2.5 ha contesti molto grandi (1M token per il flash-lite),
// ma prompt troppo grandi sono più lenti e costano di più.
export const PDF_TEXT_CHUNK_CHARS = 18000;

// Istruzione comune per istruire il modello a citare le fonti inline.
// Usata nel system prompt. Il formato [rif:NomeFile.pdf#descrizione] viene
// parsato dal preprocessCitations in chat per diventare link cliccabili.
export const CITATION_FORMAT_INSTRUCTION = `
### CITAZIONI FONTI
Quando fai riferimento a dati specifici provenienti dai documenti del paziente o dalla libreria,
cita la fonte usando ESATTAMENTE questo formato inline:
  [rif:NomeFile.pdf#descrizione breve]
Esempio: "Il valore di emoglobina è 13.5 g/dL [rif:Esami_2024.pdf#Emocromo 16/09]"

La parte "NomeFile.pdf" deve corrispondere ESATTAMENTE al filename visibile nella libreria/documenti.
La descrizione è libera (max 5-8 parole) per aiutare l'utente a capire cosa sta consultando.

USA SEMPRE le parentesi quadre e il prefisso "rif:". NON scrivere MAI il nome del file seguito
da "#" senza parentesi (es. NON scrivere "Referto.pdf#Emocromo"): senza le parentesi quadre la
citazione non diventa un link cliccabile. Sempre nel formato [rif:NomeFile.ext#descrizione].

NON citare dati che non hai effettivamente dal contesto. Se non sei sicuro di un dato,
dillo esplicitamente ("non ho informazioni sufficienti su...").`.trim();

// Istruzione per DICHIARARE la persona attiva. Il modello sceglie dinamicamente uno dei
// ruoli dell'EPISTEMIC ROUTER (vedi i TRE RUOLI DI INTERAZIONE in ciascun prompt) ma non lo
// esplicitava mai. Chiediamo un marcatore machine-readable in testa a ogni risposta, che il
// client (extractPersona in src/lib/chat/persona.ts) rimuove dal testo mostrato e trasforma
// in un badge colorato. Iniettata nel prompt di sistema.
export const PERSONA_DECLARATION_INSTRUCTION = `
### DICHIARAZIONE DEL RUOLO ATTIVO
Inizia OGNI tua risposta con una PRIMA RIGA isolata nel formato ESATTO:
  [[PERSONA: NOME_DEL_RUOLO]]
dove NOME_DEL_RUOLO è il nome ESATTO in MAIUSCOLO del ruolo dell'EPISTEMIC ROUTER (i TRE RUOLI
DI INTERAZIONE descritti sotto) che stai adottando in QUESTO turno. Poi vai a capo e scrivi la
risposta normale. Usa SEMPRE le doppie parentesi quadre e il prefisso "PERSONA:". Non aggiungere
altro su quella riga e non ripetere il marcatore nel corpo della risposta.`.trim();
