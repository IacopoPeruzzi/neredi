# AI-ACT-CONTEXT

> **Analisi svolta per DiDi** (copiata il 18/11/2026), con i nomi non modificati: va riscritta per NeReDi prima di essere usata. I documenti che cita e che non esistono più in questo repository si trovano nella storia Git, nel commit `857af35`.

<!--
File di contesto per la skill /ai-act. Descrive il contesto d'uso del sistema,
che è ciò che determina la classificazione di rischio ai sensi del
Reg. (UE) 2024/1689 — il codice da solo non basta.

Mantienilo aggiornato: rileggilo a ogni cambio di finalità, di destinatari, di
mercato o di modello. La skill lo rilegge invece di rifare il questionario, e
segnala se è più vecchio di 6 mesi o se contraddice quanto trova nel codice.
-->

```yaml
project: DiDi Next (didi-lovable-1)
last_reviewed: 2026-08-25
reviewed_by: Gaia Cecchi (via /ai-act, risposte utente)
```

## A. Ruolo e mercato

- **Ruolo ai sensi dell'AI Act**: **provider** (sviluppo e messa a disposizione a
  proprio nome a medici/avvocati)
- **Mercato UE**: sì — utenti e hosting (Lovable, Supabase) in ambito UE/IT
- **Stabilimento**: UE (Italia)
- **Open source**: no (repo privato, accesso con invite code)
- **Esclusioni Art. 2 applicabili**: **nessuna con certezza** — il footer
  dell'app si autodefinisce "progetto di ricerca / strumento sperimentale", ma
  l'utente ha dichiarato che è pensato per **supporto reale a professionisti su
  casi reali** con **dati sanitari reali**. Questa è una contraddizione aperta,
  vedi §G.

## B. Finalità e destinatari

- **Finalità prevista**: partner di ragionamento clinico e medico-legale — aiuta
  medici e avvocati a ragionare su un caso (documenti di pazienti, referti, atti)
  mitigando bias cognitivi, tramite chat con citazione delle fonti (RAG su wiki
  medico + wiki medico-legale). Esplicitamente **non un oracolo diagnostico**:
  System prompt e UI insistono che non sostituisce il giudizio del professionista
  e richiede conferma umana per avanzare (agenticPrompt.ts: "ASK FIRST").
- **Utilizzatori finali**: medici e avvocati registrati (ruolo `medico`/`avvocato`
  in `profiles`), accesso solo con invite code — pilota chiuso, non pubblico
- **Persone esposte agli effetti**: i **pazienti** i cui documenti clinici vengono
  caricati e analizzati (non hanno accesso diretto al sistema, né visibilità)
- **Decisioni che incidono su persone fisiche**: sì, indirettamente — l'output
  informa il ragionamento diagnostico/medico-legale del professionista su un
  paziente reale
- **Profilazione (Art. 4(4) GDPR)**: **probabile sì** — il sistema analizza dati
  clinici per dedurre/valutare aspetti relativi alla salute di una persona fisica
  specifica (il paziente), il che rientra nella definizione di profilazione
  GDPR anche se non produce uno "score" esplicito
- **Minori o vulnerabili tra i soggetti esposti**: non escluso — l'app tratta
  qualunque paziente, nessun filtro dichiarato per minori

## C. Dati e modello

- **Categorie di dati trattati**: **dati sanitari reali di pazienti** (categoria
  particolare Art. 9 GDPR) — confermato dall'utente. Anche potenzialmente dati di
  procedimenti legali (wiki_legal / responsabilità sanitaria)
- **Modello usato**: API di terzi — Gemini (Google) via Lovable AI Gateway
  (`gemini-2.5-flash-lite` primario, fallback a modelli più capaci), embedding
  `gemini-embedding-001`. Nessun modello self-hosted
- **Fine-tuning o training proprio**: **no**, confermato dall'utente — solo
  prompt engineering (system prompt "Agentic Engineering & Temporal Harness",
  vincitore di un confronto A/B interno) + RAG
- **Cambio di finalità del modello a monte (Art. 25)**: da valutare — il prompt
  di sistema indirizza fortemente Gemini (modello generalista) verso un caso
  d'uso clinico specifico con guardrail comportamentali; non è "fine-tuning" in
  senso tecnico ma **restringe/specializza fortemente l'intended purpose**
  rispetto al modello generalista sottostante — punto da chiarire con un legale
  (vedi §G)

## D. Interazione e output

- **Interazione diretta con persone fisiche**: sì — chat conversazionale con il
  professionista (non con il paziente)
- **Genera contenuti sintetici**: sì, testo (risposte cliniche/legali in
  linguaggio naturale, con citazioni delle fonti)
- **Contenuti scambiabili per autentici (deepfake)**: no
- **Testi per informare il pubblico su questioni di interesse pubblico**: no, uso
  professionale privato

## E. Controlli già in essere

- **Sorveglianza umana**: forte per progettazione — system prompt impone
  "ASK FIRST" (approvazione del medico prima di avanzare), modalità "Socratic
  Guide" che evita risposte dirette, disclaimer esplicito "non sostituisce il
  giudizio del professionista" in footer UI (`src/App.tsx:1016`). Nessun
  meccanismo che impedisca comunque al professionista di copiare l'output senza
  verificarlo (limite strutturale di qualunque chat)
- **Logging degli eventi**: parziale — tabella `gemini_logs` (migrazione
  `20260625000007_create_wiki_and_logs.sql`) registra ogni chiamata (modello,
  token, costo, esito, timestamp), **immutabile via RLS**. Non risulta un log
  applicativo del contenuto delle risposte cliniche o delle decisioni prese
- **Documentazione tecnica**: parziale — README e `agent_base/` ben curati come
  documentazione di sviluppo, ma non nel formato Allegato IV AI Act (nessuna
  documentazione di risk management, accuratezza dichiarata, limiti di
  prestazione ad uso del deployer)
- **Valutazione dei rischi (Art. 9)**: non risulta un processo formale
- **DPIA GDPR**: non trovata nel repo
- **Test di accuratezza/bias**: risulta un confronto A/B tra prompt diversi
  (`agent_base/arena-esito-e-prompt.md`, citato in `agenticPrompt.ts`) — è un
  test di qualità del prompt, non una valutazione di accuratezza clinica/bias
  strutturata ai sensi dell'Art. 15
- **Procedura di gestione incidenti**: non trovata
- **Formazione utenti (Art. 4)**: non documentata; l'accesso via invite code
  suggerisce un pilota controllato ma non risulta materiale formativo
- **Privacy policy / Termini di servizio**: **non trovati nel repo** — il
  footer scarica la responsabilità di liceità del trattamento sull'utente
  professionista ("l'utente dichiara di esserne titolare o autorizzato... e si
  assume ogni responsabilità"), il che non esonera DiDi Next dai propri obblighi
  di titolare/responsabile del trattamento se il sistema stesso elabora e
  conserva i dati (Supabase, log, RAG index)

## F. Classificazione (compilata dalla skill)

Vedi `AI-ACT-REPORT.md` per il ragionamento completo. In sintesi:

- **Classe ipotizzata**: **zona grigia ad alto impatto** — probabile **alto
  rischio via Art. 6(1)** (route prodotto, se qualifica come dispositivo medico
  software ai sensi dell'MDR 2017/745) **oppure**, se quella qualificazione non
  regge, **Art. 50(1) trasparenza** con l'Allegato III non chiaramente applicabile
  (l'assistenza diagnostica generica non è tra le 8 aree elencate, a differenza
  della sanità come "servizio essenziale" nel senso dell'Allegato III §5 — che
  copre welfare/credito/assicurazioni, non la diagnosi clinica in sé)
- **Deroga Art. 6(3)**: non applicabile nel percorso Allegato III (il sistema fa
  profilazione di persone fisiche — contro-eccezione assoluta) — ma questo è
  rilevante solo se si conclude che l'Allegato III si applica, il che è incerto
- **Confidenza**: **bassa sulla via esatta, alta sul fatto che ci sia un obbligo
  reale** — questo non è un caso "rischio minimo"
- **Base della classificazione**: dichiarazioni utente (Blocco A-D) + scan del
  codice (system prompt, disclaimer, schema DB)
- **Data della classificazione**: 2026-08-25
- **Validata da un legale**: **no**

## G. Zone grigie e decisioni aperte

1. **Qualificazione come dispositivo medico (MDR 2017/745)**. DiDi Next elabora
   dati clinici specifici del paziente (referti, esami, timeline di parametri) e
   fornisce interpretazione clinica (correlazioni, red flag, verifica di
   coerenza tra referti nel tempo) a supporto di decisioni diagnostiche/
   terapeutiche reali. Questo rientra tipicamente nella Regola 11 dell'MDR
   ("software che fornisce informazioni usate per decisioni con finalità
   diagnostica o terapeutica" → dispositivo medico, tipicamente Classe IIa+,
   con obbligo di organismo notificato). Se confermato: si applica **Art. 6(1)
   AI Act** (route prodotto via Allegato I, che include l'MDR), non la route
   Allegato III — con un impianto di conformità molto più pesante (QMS,
   valutazione di conformità di terza parte, marcatura CE MDR). Il fatto che il
   prodotto si presenti come "non un oracolo, solo un interlocutore" **non
   basta da solo a escludere la qualificazione**: la Regola 11 guarda alla
   finalità oggettiva, non solo al framing di marketing/UX.
   → **Serve un parere di un consulente regolatorio con competenza MDR**, prima
   di qualunque uso su pazienti reali.

2. **Coerenza tra il contesto dichiarato e il disclaimer nel codice.**
   L'utente ha dichiarato uso reale su pazienti reali con dati sanitari reali;
   il footer dell'app (`src/App.tsx:1016`) si autodefinisce "progetto di
   ricerca" e "strumento sperimentale". Se l'intento è restare sotto
   l'esclusione Art. 2 per "ricerca e sviluppo scientifico" o "attività di R&S
   pre-immissione sul mercato", questo è dubbio: quelle esclusioni non sono
   pensate per coprire un uso continuativo con dati reali di pazienti reali da
   parte di professionisti che ne traggono conclusioni operative. Va chiarito
   se DiDi Next è (a) ancora in fase di sviluppo senza casi reali, (b) un pilota
   con pazienti reali ma sotto supervisione/consenso specifico, o (c) già in uso
   di fatto come strumento clinico — la risposta cambia la classificazione.

3. **Titolarità del trattamento dati (GDPR, correlato ma distinto dall'AI Act)**.
   Il disclaimer scarica sull'utente professionista la responsabilità di
   liceità del conferimento dati, ma DiDi Next (come sviluppatore/gestore
   dell'infrastruttura Supabase, dei log, dell'indice RAG) resta probabilmente
   titolare o quantomeno responsabile del trattamento per le proprie attività di
   elaborazione. Non risultano DPIA né privacy policy nel repository.

4. **Ambito medico-legale (avvocati)**. L'uso da parte di avvocati su questioni
   di responsabilità sanitaria (wiki_legal) non sembra rientrare nell'Allegato
   III §8 (che riguarda sistemi a supporto di **autorità giudiziarie**, non di
   professionisti privati che preparano un caso), ma va monitorato se il
   prodotto evolve verso l'uso in sede giudiziale o da parte di enti pubblici.

5. **Dati che finiscono a Google (Gemini)**. I dati sanitari dei pazienti sono
   trasmessi a un modello di terzi (Google, via Lovable AI Gateway). Va
   verificato l'accordo di trattamento dati (DPA) con Google/Lovable per dati
   sanitari, e se il flusso rispetta i requisiti di trasferimento extra-UE se
   applicabili — anche questo GDPR, non AI Act, ma strettamente connesso.

---

⚠️ Questo file raccoglie **dichiarazioni dell'utente**, non verità verificate.
La classificazione che ne deriva è un'ipotesi di lavoro tecnica, **non consulenza
legale**, e va validata da un consulente qualificato prima dell'immissione sul
mercato UE.
