# Overview — DiDi (Diagnostic Dialogue)

## Cos'è

DiDi è una SPA per **medici** e **avvocati**: un partner di ragionamento basato su AI.
Non un oracolo che dà risposte, ma un interlocutore socratico che aiuta il professionista
a ragionare su un caso, mitigando i bias cognitivi (ancoraggio, conferma, chiusura
prematura). Motto: *"Non un oracolo. Un interlocutore che ti aiuta a pensare meglio."*

Progetto di **ricerca universitaria** (unisi-lab305 — laboratorio, Università di Siena).
Utente principale: Gaia Cecchi. Stakeholder: Prof. Rizzo (fornirà i propri prompt per la
seconda app).

## Il flusso utente (le 3 fasi)

1. **Upload** — il professionista crea/seleziona un paziente e carica documenti
   (PDF, immagini, testo). I file vanno su Google Drive; parte l'analisi AI.
2. **Validazione** — split-view: documento a sinistra, parametri estratti dall'AI a
   destra, editabili. Il professionista corregge e "sigilla" ogni documento.
3. **Reasoning (chat)** — conversazione con l'AI sul caso, con contesto RAG dai documenti
   del paziente, citazioni cliccabili che aprono il PDF alla pagina giusta, ricerca web
   opzionale, personas epistemiche (COACH / SOCRATIC / RED TEAM) mostrate come badge.

Ruoli: **medico** e **avvocato** — prompt, estrazione parametri e knowledge base separati
per ruolo (wiki medica 159 articoli, wiki legale 11).

## Le due app gemelle (stato al 07/07/2026)

| | DiDi Lovable 1 | DiDi Lovable 2 |
|---|---|---|
| Cartella | `didi-lovable-1/` | `didi-lovable-2/` |
| Repo | `unisi-lab305/didi-lovable-1` | `unisi-lab305/didi-lovable-2` |
| Hosting | Lovable (pubblicata) | Lovable (pubblicata; ex "vecchio progetto" riallineato) |
| Stato | App principale | Identica alla 1; in attesa dei **prompt del Prof. Rizzo** |

Storia: il progetto nasce come `DiDi_Cloud_Cloudflare_Next` (riscrittura completa del
DiDi "classico", un monolite da 13k righe). A luglio 2026 i repo DiDi sono stati
**rinominati** (org di laboratorio + GitHub personale) e il progetto è stato **duplicato**
in due app gemelle. Fino a quando la 2 non riceve i prompt di Rizzo, i due alberi sorgente
devono restare **identici** (vedi [`WORKFLOW.md`](WORKFLOW.md)).

Il vecchissimo progetto legacy (`didi_allcloud_cloudflare`) non esiste in questa cartella
e **non va mai toccato né reimportato**: la parità funzionale con esso è stata completata
(HISTORY §19) e ciò che non è stato portato è stato escluso di proposito.

## Stato funzionale attuale

Funziona ed è in produzione: auth (email + Google OAuth con codice invito enforced
server-side), gestione pazienti multi-sessione, upload su Drive con dedup per contenuto,
analisi documenti con OCR (anche scansioni, senza cap pagine, checkbox letti in
multimodale), validazione con salvataggio immediato, RAG ibrido (pgvector + full-text)
sull'intero documento, chat con citazioni cliccabili/persona badge/feedback/export ZIP,
knowledge map (grafo wiki), tab Admin con drill-down conversazioni, CI verde su entrambi
i repo.

Aperto / in corso:
- **Prompt Prof. Rizzo su DiDi Lovable 2** (issue #1 del project board) — appena li fornisce.
- Tracking su GitHub Project "Heart": https://github.com/users/Gaia-Cecchi/projects/2

## Dove approfondire

- Architettura e stack → [`ARCHITECTURE.md`](ARCHITECTURE.md)
- Come lavorare senza rompere nulla → [`WORKFLOW.md`](WORKFLOW.md) + [`LESSONS.md`](LESSONS.md)
- Storia dettagliata (57 sezioni) → `../didi-lovable-1/agent_base/HISTORY.md`
