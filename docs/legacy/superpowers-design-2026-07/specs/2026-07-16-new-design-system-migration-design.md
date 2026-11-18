# Migrazione al nuovo design system — Design

## Contesto

L'app reale (`didi-lovable-1`, root del repo) è un'applicazione React+Vite+Supabase funzionante: circa 8 schermate/flussi (login, dashboard pazienti, nuovo paziente → upload → validazione documenti → chat di ragionamento clinico, admin, settings, wiki, grafo clinico) implementate soprattutto in `src/App.tsx` (~3550 righe) più alcuni componenti dedicati (`src/components/admin/*`, `src/components/documents/*`, `src/components/wiki/*`, `src/components/shared/*`). Lo stile attuale è quasi interamente CSS custom scritto a mano, iniettato in un blocco `<style>` dentro `index.html` (classi tipo `.didi-btn`, `.didi-sb-*`, `.didi-inp`...), con font Plus Jakarta Sans + JetBrains Mono.

In `/Users/claudia/Downloads/didi new design` esiste un prototipo Figma Make ("Modifica interfacce esistenti") che ridisegna esattamente lo stesso set di schermate con:
- palette verde/crema (`--primary #2D6A4F` su `--background #F7F5F0`, vedi `src/styles/theme.css`)
- font Fraunces (serif, titoli) + DM Sans (testo) + DM Mono (numeri/codici), caricati da Google Fonts (`src/styles/fonts.css`)
- Tailwind v4 utility-first, con una libreria di componenti shadcn/ui completa in `src/app/components/ui/` (accordion, dialog, dropdown-menu, tabs, switch, ecc.) — anche se il file `src/app/App.tsx` del prototipo, di fatto, non importa quei componenti: costruisce le schermate con markup e classi Tailwind semplici, usando i colori/radius/font come unica fonte di "design system". La libreria `ui/` resta disponibile per i punti dove l'app reale ha bisogno di primitive interattive più ricche (dialog, dropdown, tabs, switch) che nel prototipo non sono mostrate ma servono per funzionalità reali (es. `SettingsModal`, `LibraryModal`, `KnowledgeMapModal`, `ConfirmDialogComponent`).

Obiettivo: **riportare l'estetica del prototipo dentro l'app reale**, senza toccare la logica esistente (hook, chiamate Supabase/Gemini, gestione stato). Il prototipo è solo un riferimento visivo: i suoi dati mock e le sue schermate semplificate (es. login senza registrazione/Google/recupero password) non sostituiscono le funzionalità reali, che vanno mantenute e semplicemente re-skinnate.

## Architettura

### 1. Livello fondamenta (design tokens + font + libreria componenti)

- Portare le variabili di `theme.css` del prototipo come nuove CSS custom properties nel progetto reale, sostituendo l'attuale sistema (`--accent`, `--text`, `--text-2`, `--text-3`, ecc. definito nel blocco `<style>` di `index.html`). Nome delle variabili: adottare quelle del prototipo (`--primary`, `--background`, `--foreground`, `--card`, `--muted-foreground`, `--border`, `--accent`, `--sidebar`, `--radius`, ecc.) così da poter riusare classi Tailwind standard (`bg-primary`, `text-muted-foreground`, `border-border`...) invece di `style={{ color: "var(--text)" }}` sparsi nel codice.
- Aggiungere i font Fraunces, DM Sans, DM Mono via `<link>` Google Fonts in `index.html` (sostituendo Plus Jakarta Sans + JetBrains Mono), e helper di stile `serif`/`sans`/`mono` riusabili (come nel prototipo) per applicarli dove serve.
- Installare solo i pacchetti `@radix-ui/react-*` effettivamente necessari (in base a quali primitive vengono usate nelle schermate reali: dialog, dropdown-menu, tabs, switch, select, tooltip, ecc. — non l'intero elenco del `package.json` del prototipo, che include dipendenze mai usate come MUI, react-router, embla-carousel, react-dnd). Copiare da `src/app/components/ui/` solo i file corrispondenti, adattando gli import path al progetto reale (`@/lib/utils/cn` al posto di `./utils`).
- `class-variance-authority` e `tailwind-merge` (già presente) restano le utility per le varianti dei componenti shadcn.

### 2. Strategia di migrazione per schermata

Migrazione incrementale, non un rewrite big-bang:
- Ogni fase riscrive una schermata (o un gruppo coeso, es. "modali di sessione") usando i nuovi token Tailwind e, dove utile, i componenti shadcn portati al passo 1.
- Le props, gli hook (`useAuth`, `useChat`, `useDocuments`, `usePatientsAndSessions`, ecc.) e gli handler restano identici: si tocca solo il markup/JSX e le classi.
- Le classi `didi-*` esistenti vengono rimosse solo dalle parti effettivamente migrate in quella fase; il resto del CSS custom in `index.html` resta intatto finché non viene il turno di quella schermata — quindi l'app è sempre in uno stato funzionante e visivamente coerente al suo interno (anche se, durante la transizione, alcune schermate avranno il vecchio stile e altre il nuovo).
- Al termine di tutte le fasi, il blocco `<style>` custom in `index.html` viene ripulito dalle regole non più referenziate.

### 3. Ordine delle fasi

1. **Fondamenta**: token colore/font/radius + font loading + setup libreria componenti (senza toccare ancora nessuna schermata visibile)
2. **Login** (`AuthGate`)
3. **Shell** (`Sidebar` + `Header`, il guscio che avvolge tutte le altre pagine)
4. **Dashboard pazienti** (`PatientsHome`)
5. Fasi successive (ordine da confermare via via, non bloccante per l'avvio): Upload → Validazione documenti (`DocumentValidation.tsx`) → Chat/Reasoning (`ChatPhase`) → Admin (`AdminPage.tsx`, `AdminConversations.tsx`) → Settings (`SettingsModal`) → Wiki (`LibraryModal`) → Grafo (`KnowledgeMapModal`, `WikiForceGraph.tsx`) → modali accessorie (`PatientInfoModal`, `CitationPreviewModal`, `DocumentSidePanel`, `ChangePasswordModal`, `ToastContainer`, `ConfirmDialogComponent`, `FileConflictDialog.tsx`, `PdfPreview.tsx`).

Ogni fase 2+ verrà verificata avviando il dev server e controllando visivamente la schermata nel browser prima di passare alla successiva.

## Fuori scope

- **Dark mode**: il prototipo lo abbozza con colori grayscale generici (non curati come la palette light) — non lo implementiamo in questa migrazione. Se servirà in futuro, andrà disegnata una palette dark dedicata.
- **Dati mock del prototipo**: usati solo come riferimento visivo, mai per sostituire i dati reali Supabase.
- **Funzionalità presenti nell'app reale ma assenti nel mockup** (registrazione, login Google, scelta ruolo medico/avvocato, recupero password): restano tutte, vengono solo re-skinnate nello stile nuovo.
- **Dipendenze del boilerplate Figma non usate** (MUI, react-router, embla-carousel, react-dnd, recharts, sonner, vaul, canvas-confetti, ecc.): non vengono installate a meno che una fase specifica ne dimostri la necessità.

## Addendum — estensione di scope: flusso Dashboard / Nuovo paziente (2026-07-17)

Dopo aver visto la fase Dashboard restilizzata (griglia di card, form di creazione inline — fedele al layout reale originale, solo re-skinnato), l'utente ha chiarito che vuole anche il **flusso/layout** del prototipo Figma per questa parte specifica, non solo i colori. Questo amplia lo scope originale ("restyle visivo, senza toccare la logica esistente") limitatamente a questi due punti:

1. **Dashboard pazienti**: da griglia di card a lista con barra di ricerca (come nel prototipo). Ogni riga: avatar, nome, ID paziente (sostituisce "età" del mockup, campo assente nel modello dati reale), numero sessioni, data ultima attività, pulsanti Documenti/Chat/Elimina. La ricerca filtra per nome/ID.
2. **Creazione nuovo paziente**: da form rapido inline sulla dashboard a uno step dedicato ("Dati anagrafici" — nome e cognome in un solo campo, ID paziente) raggiunto tramite il pulsante "Nuovo paziente" nella sidebar, che dopo la conferma crea il paziente e passa direttamente alla fase Documenti (upload), invece di restare sulla dashboard.

**Vincolo esplicito dell'utente**: *"se questo non comporta la perdita delle funzionalità presenti, quelle devono restare identiche"* — cioè: la logica di creazione paziente (`usePatientsAndSessions.createPatient`/`createSession`), eliminazione, selezione, apertura documenti, ricerca sessioni ecc. non cambia; cambia solo *dove* e *come* l'utente vi accede nell'interfaccia. La navigazione automatica verso la fase Documenti dopo la creazione è un miglioramento di flusso esplicitamente richiesto (nel comportamento attuale, creare un paziente non naviga automaticamente da nessuna parte — l'utente deve poi cliccare "Chat" o "Documenti" sulla card), non una funzionalità che si perde.

Questa estensione si applica **solo** alla Dashboard e al flusso di creazione paziente. Per le fasi successive (Upload, Validazione, Chat, Admin, Settings, Wiki, Grafo) resta valido il principio originale: restyle visivo a parità di flusso, salvo diversa indicazione esplicita dell'utente caso per caso.

## Addendum 2 — tracker delle fasi nella sidebar (2026-07-17)

Dopo aver visto la fase Validazione restilizzata, l'utente ha mostrato come il prototipo Figma rappresenta l'avanzamento di una sessione: **non con tab orizzontali nell'header** (come migrato nella fase Shell), ma con un pannello "Sessione aperta" **nella sidebar** — una checklist verticale (Dati paziente → Documenti → Validazione → Chat) con segno di spunta per le fasi completate — combinato con un'etichetta "Fase N · [contesto]" sopra il titolo di ogni schermata di sessione. L'utente ha chiesto di seguire questo pattern, il che comporta:

1. **Sidebar** (`src/components/shell/Sidebar.tsx`, già completata nella fase Shell): aggiunge il pannello tracker, visibile solo quando una sessione è aperta (`currentPatientDbId` impostato).
2. **Header** (`src/components/shell/Header.tsx`, già completata nella fase Shell): le tab di fase orizzontali vengono **rimosse** (il prototipo non le ha nell'header — l'informazione di fase vive solo nella sidebar + eyebrow di pagina). L'header si semplifica a logo + breadcrumb + azioni a destra.
3. **Schermate di fase** (`UploadPhase`, `DocumentValidation`, e in futuro `ChatPhase`): aggiungono un'etichetta eyebrow "Fase N · [nome paziente]" sopra il titolo.
4. **Validazione documenti**: aggiunge la progress bar "X / N validati" con barra di riempimento verde, e le tab documento vengono rifinite per distinguere visivamente tre stati (validato-non-attivo: pillola chiara con spunta verde; attivo: pillola verde piena; non-validato-non-attivo: pillola chiara con icona file) — confermato dall'utente con uno screenshot specifico.

**Modello di numerazione adottato** (semplificazione rispetto al prototipo, che nasconde "Dati paziente" per i pazienti già esistenti): il tracker mostra sempre le 4 fasi; per una sessione su paziente già esistente "Dati paziente" risulta semplicemente già completata all'apertura della sessione (i dati esistono già), evitando una lista di fasi condizionale. "Dati paziente" nel tracker è informativo, non cliccabile (non esiste uno schermo dedicato da rivisitare — è governato da uno stato transitorio `showNewPatientForm`, non dal `phase` tracciato in `PHASE_ORDER`).

**Vincolo**: nessuna perdita di funzionalità — `onPhaseChange`/`canGoToPhase` (navigazione tra fasi raggiungibili) restano identici nella logica, si spostano solo dall'Header alla Sidebar come superficie di interazione.

## Addendum 3 — rimozione della lista pazienti dalla sidebar (2026-07-17)

L'utente ha notato che la sidebar mostra una lista di pazienti (con ricerca) che duplica quella già presente nella Dashboard, e ha chiesto di rimuoverla per semplificare l'interfaccia.

**Perdita di funzionalità esplicitamente accettata dall'utente**: la sidebar è oggi l'unico punto dell'interfaccia da cui si possono espandere le sessioni di un paziente e rinominarle (`onRenameSession`/`renameSession`, non presente nella Dashboard). Rimuovendo la lista si perde questa capacità dall'interfaccia — l'utente ha confermato esplicitamente che va bene ("sì, va bene, semplifica pure"), quindi questa non è una violazione del vincolo generale di "zero perdita di funzionalità" adottato nelle fasi precedenti, ma un'eccezione autorizzata caso per caso. La funzione `renameSession` nell'hook `usePatientsAndSessions` non viene rimossa (resta disponibile per un'eventuale reintroduzione futura altrove), solo il suo unico punto di accesso UI (la sidebar) sparisce.

**Sidebar risultante**: pulsante "Nuovo paziente"/"Nuova pratica" → tracker fasi (solo quando una sessione è aperta) → footer (Libreria, Knowledge Map, account/Impostazioni). Niente più campo di ricerca, niente più lista nomi.

## Rischi / attenzioni

- L'attuale `AuthGate` reale è più ricco del `LoginScreen` del prototipo (tab login/registrazione, Google, selezione ruolo, recupero password) — la fase Login dovrà adattare lo stile del prototipo a tutti questi stati, non solo al caso "email+password" mostrato nel mockup.
- Tailwind v4 è già in uso nel progetto reale (`@tailwindcss/vite`), quindi l'integrazione dei token `@theme inline` del prototipo dovrebbe essere diretta, ma va verificato che non collida con eventuali classi utility già usate nel codice esistente.
- **Trappola dei portal per i componenti Radix (emersa in review dopo la fase Fondamenta).** I token del nuovo design system sono scoped sotto la classe `.dds` (vedi `src/styles.css`) invece che su `:root` globale, per evitare la collisione con `--border`/`--accent` legacy. Le utility Tailwind generate (`bg-primary`, `border-border`, ecc.) risolvono correttamente solo dentro un sottoalbero DOM che ha `.dds` come antenato. I componenti shadcn/ui basati su Radix (Dialog, Popover, DropdownMenu, Select, Tooltip, Toast...) però si renderizzano tramite `createPortal` direttamente in `document.body`, **fuori** dall'albero della schermata migrata — quindi fuori dallo scope `.dds`. Se non gestito, un elemento portato erediterebbe silenziosamente i valori legacy di `--border`/`--accent` invece di quelli nuovi (bug "silenzioso": l'elemento sembra stilizzato ma con i colori sbagliati, non semplicemente non stilizzato). Prima di introdurre il primo componente Radix (probabilmente nella fase Settings o in una delle modali), decidere la strategia: o applicare `.dds` anche al contenitore del portal (via prop `container` di Radix), o promuovere `.dds` su `#root`/`body` una volta che lo Shell è migrato (così l'intero albero, portal inclusi, risolve i token nuovi).
