# Audit di conformità EU AI Act — DiDi Next (didi-lovable-1)

> **Analisi svolta per DiDi** (copiata il 18/11/2026), con i nomi non modificati: va riscritta per NeReDi prima di essere usata. I documenti che cita e che non esistono più in questo repository si trovano nella storia Git, nel commit `857af35`.

Generato con la skill `/ai-act` il 2026-08-25. Contesto completo in
[`AI-ACT-CONTEXT.md`](./AI-ACT-CONTEXT.md).

## 1. Sintesi

- **Classe di rischio ipotizzata**: non determinabile con certezza dal solo
  codice — dipende da una qualificazione regolatoria specifica (vedi §3.1). Con
  alta probabilità il progetto ha **obblighi vincolanti reali**, non è un caso di
  rischio minimo.
- **Ruolo**: **provider** (dichiarato dall'utente)
- **Confidenza complessiva**: **bassa sulla via esatta, alta sul fatto che serva
  un intervento** prima di qualunque uso su pazienti reali
- **Le 3 azioni più urgenti**:
  1. Far valutare da un consulente regolatorio (competenza MDR + AI Act) se DiDi
     Next qualifica come **dispositivo medico software** (MDR 2017/745, Regola
     11) — da questo dipende se la via è Art. 6(1) (prodotto, notified body,
     conformità pesante) invece che Allegato III o solo Art. 50.
  2. Risolvere la contraddizione tra il contesto dichiarato ("uso reale su
     pazienti reali") e il disclaimer nel codice ("progetto di ricerca,
     strumento sperimentale") — decidere consapevolmente lo status attuale e
     documentarlo, non lasciarlo ambiguo.
  3. Colmare l'assenza di privacy policy / DPIA: i dati sanitari vengono inviati
     a un modello di terzi (Gemini via Lovable) e conservati (Supabase, log,
     indice RAG) senza che risulti una base giuridica documentata.

## 2. Disclaimer

> ⚠️ Questa analisi è un supporto tecnico, **non consulenza legale**. La
> classificazione di rischio ai sensi del Reg. (UE) 2024/1689 dipende dalla
> finalità prevista e dal contesto di impiego reale, che questo strumento conosce
> solo attraverso quanto dichiarato dall'utente. Lo scan del codice rileva indizi,
> non conformità. Prima dell'immissione sul mercato UE la classificazione e la
> valutazione di conformità devono essere validate da un consulente legale
> qualificato.

## 3. Contesto assunto

Riassunto (dettaglio completo in `AI-ACT-CONTEXT.md`): DiDi Next è un'app React/
Supabase, ospitata su Lovable, che offre a medici e avvocati (accesso via invite
code, pilota chiuso) un'interfaccia di chat con RAG su una wiki medica e una wiki
medico-legale, per ragionare su documenti clinici/legali reali caricati per
singolo paziente/caso. Il modello è Gemini di Google, chiamato via API (nessun
training proprio). L'utente ha dichiarato: uso reale su professionisti e casi
reali, dati sanitari reali, nessun fine-tuning.

### 3.1 La domanda che decide tutto: è un dispositivo medico?

Non è una domanda che questa skill può risolvere — è la premessa da cui dipende
l'intero impianto di conformità, quindi la mette in evidenza invece di
nasconderla in una nota.

DiDi Next non si limita ad archiviare o mostrare documenti: **interpreta** dati
clinici specifici del paziente — costruisce timeline di parametri, verifica
coerenza tra referti nel tempo, segnala variazioni (delta), collega sintomi a
linee guida — per supportare una decisione diagnostica o medico-legale reale.
Sotto la Regola 11 dell'MDR (Regolamento (UE) 2017/745), software che fornisce
"informazioni usate per prendere decisioni con finalità diagnostica o
terapeutica" è tipicamente un dispositivo medico, di norma **Classe IIa o
superiore**, il che comporta **valutazione di conformità da parte di un
organismo notificato** — non basta l'autocertificazione.

Il framing esplicito del prodotto ("non un oracolo, un interlocutore",
"non sostituisce il giudizio del professionista") è un buon segnale di design
responsabile, ma **non è di per sé decisivo per la qualificazione MDR**: la
qualificazione guarda alla finalità oggettiva del software, non solo a come si
presenta all'utente.

**Se DiDi Next qualifica come dispositivo medico**: si applica **Art. 6(1)
dell'AI Act** (route "prodotto", perché l'MDR è elencato nell'Allegato I,
Sezione A) — non la route Allegato III. Questo comporta l'intero impianto MDR
(marcatura CE, organismo notificato, sistema di gestione qualità) *oltre* ai
requisiti AI Act per l'alto rischio.

**Se invece si conclude che non qualifica** come dispositivo medico (per
esempio se la finalità dichiarata resta genuinamente di "supporto al
ragionamento" senza fornire un output clinico interpretativo diretto — una
distinzione sottile che un legale/regulatory affairs deve tracciare con
precisione) — allora il sistema più probabilmente ricade solo sugli **obblighi
di trasparenza Art. 50(1)**, perché "supporto diagnostico generico" **non è**
tra le 8 aree dell'Allegato III (che copre sanità solo indirettamente, tramite
"servizi essenziali" come welfare/credito/assicurazioni — non la pratica clinica
in sé).

Questa biforcazione cambia radicalmente il carico di conformità. **Non
procedere con un uso reale su pazienti reali prima di aver sciolto questo
nodo.**

## 4. Indizi dal codice

| Categoria | file:riga | Cosa fa davvero | Rilevanza |
|---|---|---|---|
| Interpretazione clinica di dati paziente | `src/config/agenticPrompt.ts:12-45` | System prompt istruisce il modello a costruire timeline di parametri, valutare delta, contestare ipotesi diagnostiche del medico su base di dati/linee guida | Art. 6(1)/MDR — vedi §3.1 |
| Disclosure IA (Art. 50) | `src/App.tsx:1016-1020` | Footer sempre visibile in fase "reasoning": dichiara che è uno strumento sperimentale, non sostituisce il giudizio professionale, i dati sono elaborati da Gemini | Buon indizio per Art. 50(1); da verificare se sufficientemente prominente |
| Sorveglianza umana | `src/config/agenticPrompt.ts:24` | "ASK FIRST": richiede approvazione del medico prima di avanzare tra blocchi di analisi | Positivo per Art. 14, ma è una misura di prompt, non un controllo strutturale lato applicazione |
| Logging | `supabase/migrations/20260625000007_...sql` | Tabella `gemini_logs`: modello, token, costo, esito, timestamp, immutabile via RLS | Copre telemetria tecnica, non il contenuto delle risposte cliniche — parziale per Art. 12 |
| Dati sanitari reali | dichiarato dall'utente + `src/App.tsx:1017` ("dati relativi alla salute") | Referti/documenti reali di pazienti caricati dai professionisti | Categoria particolare Art. 9 GDPR; base per profilazione (§B contesto) |
| Nessun biometria/emotion recognition/social scoring | scan categorie 1-3 (`scan-patterns.md`) | Nessun hit reale (i match su `score` sono ranking RAG e OCR, non punteggi su persone) | Art. 5(c)(f)(g)(h) e Allegato III §1 non sembrano applicabili |
| Nessuna privacy policy/DPIA nel repo | ricerca file `*privacy*`, `*terms*`, `*dpia*` | Nessun file trovato | Gap GDPR correlato — vedi §7 zone grigie |
| Trasferimento dati a terzi | `README.md` (architettura bridge) + `.env.example` | Dati clinici passano da Supabase esterno → bridge Lovable Cloud → Gemini (Google) | Va verificato il DPA con Google/Lovable per dati sanitari |

## 5. Classificazione ragionata

Seguendo l'ordine gerarchico di `classification.md`:

1. **Art. 5 (vietato)**: nessun indizio nel codice o nel contesto dichiarato
   riconduce a pratiche vietate (nessuna biometria, nessun social scoring,
   nessuna manipolazione subliminale, nessuna emotion recognition sul lavoro/
   istruzione). **Non applicabile.**
2. **Art. 6(1) (prodotto, Allegato I)**: **possibile e probabile**, subordinato
   alla qualificazione MDR discussa in §3.1. Se confermata, questa è la
   classificazione che prevale.
3. **Art. 6(2) + Allegato III**: le 8 aree non includono la diagnosi clinica
   generica. **Non applicabile direttamente**, salvo che DiDi Next venga esteso a
   coprire, ad esempio, idoneità a prestazioni assistenziali pubbliche (Allegato
   III §5) — non è il caso oggi.
4. **Art. 50 trasparenza**: **applicabile con alta confidenza** in ogni caso
   (cumulativo con qualunque altra classe) — il sistema interagisce direttamente
   con persone fisiche (i professionisti) generando testo. La disclosure esiste
   (`App.tsx:1016`) ma andrebbe verificata per prominenza e machine-readability
   nel senso stretto dell'articolo.
5. **GPAI**: DiDi Next è **downstream** di un modello GPAI (Gemini) via API, non
   ne immette uno proprio sul mercato. **Non è provider GPAI.** Nessun obbligo
   Capo V diretto, salvo il caso limite dell'Art. 25 se il prompt di sistema
   fosse considerato una "modifica sostanziale" che cambia la finalità del
   modello a monte al punto da farne un sistema alto rischio a sé — scenario
   discusso ma non conclusivo, da sottoporre a un legale insieme al punto §3.1.
6. **Rischio minimo**: **esclusa come conclusione finale** — il Blocco B del
   questionario (finalità reale su pazienti reali, profilazione probabile) non
   supporta questa classificazione.

## 6. Checklist obblighi

Filtrata per lo scenario più probabile (provider, Art. 50 sempre applicabile,
Art. 6(1)/MDR da confermare). Le righe marcate "condizionale" si attivano solo
se si conferma la qualificazione come dispositivo medico.

| Art. | Obbligo | Stato attuale | Prossimo passo |
|---|---|---|---|
| 50(1) | Disclosure "stai interagendo con un'IA" | **Parziale** — presente in footer (`App.tsx:1016`), ma piccola (11px) e non ripetuta all'inizio della chat | Rendere la disclosure esplicita e prominente all'avvio di ogni nuova sessione, non solo in footer |
| 4 | Alfabetizzazione AI del personale | **Assente/non verificabile dal codice** | Documentare una formazione minima per i medici/avvocati pilota su capacità e limiti del sistema |
| 9 (condizionale, se Art. 6(1)) | Sistema di gestione dei rischi | **Assente** | Avviare processo documentato di risk management clinico, non solo A/B testing di prompt |
| 10 (condizionale) | Data governance, esame bias | **Non verificabile** | Nessuna valutazione di bias sui dati di training di Gemini è possibile lato DiDi; da documentare i limiti noti nel materiale per gli utenti |
| 11 (condizionale) | Documentazione tecnica Allegato IV | **Assente** nel formato richiesto | Se confermato Art. 6(1)/MDR, serve documentazione tecnica formale (non solo `agent_base/`) |
| 12 | Log automatici | **Parziale** — `gemini_logs` copre metadati tecnici, non le decisioni cliniche discusse in chat | Valutare se serve un audit trail applicativo delle sessioni (in equilibrio con minimizzazione dati) |
| 13 (condizionale) | Istruzioni per l'uso con limiti/accuratezza dichiarati | **Parziale** — il disclaimer in UI è generico, non riporta metriche di accuratezza o limiti specifici | Redigere istruzioni per l'uso più dettagliate per i professionisti pilota |
| 14 | Sorveglianza umana effettiva | **Buono** — "ASK FIRST" nel prompt, disclaimer esplicito, modalità socratica | Rinforzare a livello applicativo (non solo di prompt, che è aggirabile), es. step di conferma UI prima di azioni rilevanti |
| 15 (condizionale) | Accuratezza, robustezza, cybersicurezza | **Non verificabile** dal solo codice applicativo (dipende anche da Gemini a monte) | Richiedere/valutare le informazioni di Art. 53(1)(b) da Google/Lovable come provider a monte |
| GDPR (correlato) | Base giuridica, DPIA, privacy policy | **Assente nel repo** | Prodursi una DPIA e una privacy policy prima di qualunque uso con pazienti reali, indipendentemente dall'esito AI Act |

## 7. Zone grigie e domande aperte (per il legale)

1. DiDi Next qualifica come dispositivo medico software ai sensi della Regola 11
   MDR? Questa è la domanda che determina tutto il resto (§3.1).
2. Lo stato attuale del progetto è "R&D pre-mercato" (potenzialmente escluso
   dall'AI Act, Art. 2) o "uso reale in pilota" (pienamente dentro l'ambito)? Il
   contesto dichiarato e il disclaimer nel codice si contraddicono su questo
   punto — va deciso e documentato esplicitamente, non lasciato implicito.
3. Il prompt di sistema fortemente specializzante ("Agentic Engineering &
   Temporal Harness") costituisce una "modifica sostanziale" ai sensi dell'Art.
   25 che farebbe di DiDi Next il provider di un sistema alto rischio derivato
   da un modello GPAI generalista?
4. Qual è la base giuridica GDPR per il trattamento dei dati sanitari, e chi è
   il titolare del trattamento tra il gestore di DiDi Next e i singoli
   professionisti che caricano i documenti? Il disclaimer attuale sembra
   tentare di scaricare interamente la responsabilità sull'utente, il che è
   probabilmente insufficiente per i dati effettivamente trattati (log,
   indice RAG, storage) da DiDi Next stessa.
5. Il DPA con Google/Lovable copre esplicitamente il trattamento di dati
   sanitari (categoria particolare)?

## 8. Timeline

<!-- verificare online prima di comunicare queste date come definitive -->

| Data | Rilevanza per DiDi Next |
|---|---|
| 2 feb 2025 | Già applicabile: Art. 5 (non rilevante qui) e **Art. 4 alfabetizzazione AI** (rilevante, azione aperta) |
| 2 ago 2025 | Già applicabile: obblighi GPAI (non diretti per DiDi Next, che è downstream) |
| **2 ago 2026** | **Applicazione generale**, incluso **Art. 50 trasparenza** (rilevante, azione aperta) e Allegato III (probabilmente non applicabile direttamente) |
| 2 ago 2027 | Se confermato Art. 6(1)/MDR: scadenza per prodotti Allegato I con conformità di terza parte |

---

⚠️ Ribadito: questa analisi è un supporto tecnico, **non consulenza legale**. Il
punto più importante di questo report è il §3.1: prima di qualunque uso
strutturato su pazienti reali, va ottenuto un parere di un consulente
regolatorio con competenza specifica in dispositivi medici software (MDR) e AI
Act.
