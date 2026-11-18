/**
 * DiDi Arena Logger — Google Apps Script (container-bound a un Google Sheet).
 *
 * Riceve via POST le preferenze della modalità confronto prompt (arena) e le
 * appende come righe del foglio. Controparte client: src/lib/arena/log.ts.
 *
 * SETUP (una volta sola, ~5 minuti):
 * 1. Crea un nuovo Google Sheet (sheets.new) col tuo account.
 * 2. Menu "Estensioni" → "Apps Script": si apre l'editor collegato al foglio.
 * 3. Cancella il contenuto di Code.gs e incolla questo file. Salva.
 * 4. "Esegui il deployment" (Deploy) → "Nuovo deployment" → tipo "App web":
 *    - Esegui come: "Me" (il tuo account)
 *    - Chi ha accesso: "Chiunque" (serve per le POST anonime dal browser)
 *    → Autorizza quando richiesto, poi copia l'URL che termina con /exec.
 * 5. Metti l'URL in ARENA_LOG_URL (src/config/constants.ts, via env
 *    VITE_ARENA_LOG_URL) oppure, senza rideploy, da console del browser:
 *    localStorage.setItem("didi_arena_log_url", "https://script.google.com/.../exec")
 *
 * DASHBOARD: dall'editor Apps Script seleziona la funzione `installTriggers` nella
 * tendina della toolbar e premi "Esegui" (autorizza quando richiesto). Da quel
 * momento il tab "dashboard" (KPI, classifica, scontri diretti, voti per giorno,
 * 3 grafici) si rigenera DA SOLO ogni 5 minuti tra le 8 e le 20, e solo quando sono
 * arrivati voti nuovi; di notte non gira nulla, salvo una passata a mezzanotte.
 * Controlla che il fuso del progetto sia Europe/Rome ("Impostazioni progetto").
 * `setupDashboard` resta per rigenerarla a mano quando serve.
 *
 * Perché serve un trigger: tutto è calcolato in Apps Script e scritto come valori,
 * non come formule Sheets (su locale italiano sia setFormula sia setFormulaR1C1
 * davano "Errore di analisi della formula" su riferimenti cross-sheet). I valori
 * non si ricalcolano da soli, quindi qualcuno deve riscriverli. Le righe di test
 * (vincitore non tra i tre bracci reali) restano escluse da conteggi e grafici.
 *
 * CHIUSURA DELLA FASE 1 (una volta sola): esegui `archivePhase1` dall'editor. Copia
 * `log` e `dashboard` nei tab congelati `log_fase1_3prompt` / `dashboard_fase1_3prompt`,
 * poi svuota `log`, così la fase 2 (attuale vs prof_agentic) riparte pulita. Ha una
 * guardia: se i tab d'archivio esistono già, si rifiuta di girare.
 *
 * NOTA: se modifichi doPost/doGet dopo il deploy, serve "Gestisci deployment" →
 * modifica → "Nuova versione", altrimenti l'URL continua a servire la vecchia.
 * Vale anche per il flag alzato da doPost: senza nuova versione, l'URL live continua
 * a eseguire il vecchio doPost e la dashboard non si accorgerà dei voti nuovi.
 * installTriggers/setupDashboard girano dall'editor e usano sempre il codice corrente.
 */

var HEADER = [
  "timestamp",
  "host",
  "utente",
  "paziente",
  "braccio_A",
  "braccio_B",
  "vincitore",
  "perdente",
  "domanda",
  "risposta_scelta",
  "risposta_scartata",
  "modello",
];

// I bracci del confronto (devono combaciare con src/lib/arena/arms.ts su didi-lovable-2).
// FASE 2, dal 10/07/2026: due bracci. "prof_computational" è stato ritirato dopo la fase
// a 3 bracci; i suoi voti sono archiviati nei tab log_fase1_3prompt / dashboard_fase1_3prompt
// (vedi archivePhase1). Non rimetterlo qui senza una nuova decisione.
var ARMS = ["attuale", "prof_agentic"];

// Flag "c'è almeno un voto nuovo dall'ultima ricostruzione della dashboard".
// Scritto da doPost, letto e azzerato dal trigger a tempo.
var DIRTY_KEY = "dashboardDirty";

// Ogni quanti minuti il trigger controlla se ci sono voti nuovi. Valori ammessi da
// Apps Script: 1, 5, 10, 15, 30. Il controllo a vuoto costa una lettura di property.
var REFRESH_EVERY_MINUTES = 5;

// Fascia oraria in cui il polling è attivo (ore intere, fuso del progetto Apps Script).
// Fuori fascia non gira nessun trigger a minuti: solo una passata a mezzanotte.
// Dimezza le esecuzioni giornaliere (≈144 invece di 288) e quindi la quota consumata.
var ACTIVE_FROM_HOUR = 8; // incluso
var ACTIVE_TO_HOUR = 20; // escluso

// Colori per-braccio dei grafici (palette categorical validata CVD-safe;
// stesso ordine di ARMS). Il blu è anche il colore delle serie singole.
var ARM_COLORS = ["#2a78d6", "#1baf7a", "#eda100"];

// Tab d'archivio della fase a 3 bracci: creati una volta da archivePhase1(), poi
// congelati. Nessuna funzione li tocca più.
var ARCHIVE_LOG = "log_fase1_3prompt";
var ARCHIVE_DASHBOARD = "dashboard_fase1_3prompt";

function ensureLogSheet_(ss) {
  var sheet = ss.getSheetByName("log") || ss.insertSheet("log");
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADER);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function doPost(e) {
  var data = JSON.parse(e.postData.contents);
  // Due POST ravvicinate (due medici che votano insieme) possono leggere lo stesso
  // "ultima riga" e sovrascriversi: il lock serializza l'append.
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sheet = ensureLogSheet_(SpreadsheetApp.getActiveSpreadsheet());
    sheet.appendRow([
      data.ts || new Date().toISOString(),
      data.host || "",
      data.userEmail || "",
      data.patientId || "",
      data.armA || "",
      data.armB || "",
      data.winner || "",
      data.loser || "",
      data.question || "",
      data.chosenText || "",
      data.rejectedText || "",
      data.model || "",
    ]);
    // Non ricostruiamo la dashboard qui: rigenerare valori e 3 grafici richiede
    // secondi, e il client posta fire-and-forget senza attendere. Marchiamo solo
    // che c'è un voto nuovo; ci pensa il trigger a tempo (vedi refreshDashboard).
    PropertiesService.getScriptProperties().setProperty(DIRTY_KEY, "1");
  } finally {
    lock.releaseLock();
  }
  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(
    ContentService.MimeType.JSON
  );
}

// GET di cortesia: aprire l'URL /exec nel browser mostra un riepilogo dei voti
// per braccio invece di un errore (utile per verificare che il deploy funzioni).
function doGet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("log");
  var counts = {};
  if (sheet && sheet.getLastRow() > 1) {
    var winners = sheet.getRange(2, 7, sheet.getLastRow() - 1, 1).getValues();
    winners.forEach(function (row) {
      var w = String(row[0]);
      counts[w] = (counts[w] || 0) + 1;
    });
  }
  return ContentService.createTextOutput(
    JSON.stringify({ ok: true, vittorie_per_braccio: counts })
  ).setMimeType(ContentService.MimeType.JSON);
}

// ────────────────────────────────────────────────────────────────────────────
// Aggiornamento automatico (solo di giorno)
//
// La dashboard è fatta di VALORI, non di formule (vedi nota sotto), quindi non si
// ricalcola da sola quando arriva un voto. Il giro è: doPost alza un flag, e un
// trigger a tempo — ogni REFRESH_EVERY_MINUTES minuti — ricostruisce SOLO se il flag
// è alzato. Ricostruire dentro doPost sarebbe più immediato ma pagherebbe secondi di
// grafici ad ogni voto, e due voti simultanei si pesterebbero i piedi.
//
// Apps Script non sa esprimere "ogni 5 minuti ma solo dalle 8 alle 20": un trigger a
// minuti gira 24h. Quindi due trigger GIORNALIERI fanno da interruttore — alle 8
// creano quello a minuti, alle 20 lo cancellano — più una passata a mezzanotte che
// recupera eventuali voti serali. Di notte non gira NIENTE: zero esecuzioni, zero
// quota consumata (il tetto è 90 min/giorno di runtime trigger su account gmail).
//
// ⚠️ Gli orari seguono il fuso del PROGETTO Apps Script, non il tuo browser:
// verifica in "Impostazioni progetto" → Fuso orario (deve essere Europe/Rome).
// ⚠️ I trigger giornalieri di Apps Script non sono puntuali al minuto: `atHour(8)`
// spara in una finestra intorno alle 8. Non è un problema qui, ma non aspettarti
// che parta alle 08:00:00 esatte.
//
// DA FARE UNA VOLTA SOLA: dall'editor Apps Script seleziona `installTriggers` nella
// tendina e premi "Esegui" (autorizza quando richiesto). Da lì in poi la dashboard
// si aggiorna da sola. `setupDashboard` resta per la rigenerazione a mano.
// ────────────────────────────────────────────────────────────────────────────

// Handler dei nostri trigger. Elencati qui perché uninstallTriggers deve poterli
// riconoscere tutti: un handler dimenticato resterebbe a girare per sempre.
var TRIGGER_HANDLERS = ["refreshDashboard", "startDaytimeRefresh", "stopDaytimeRefresh", "nightlyRefresh"];

// Installa (o reinstalla) i trigger. Idempotente: prima rimuove i nostri, così
// rieseguirla non ne accumula copie.
function installTriggers() {
  uninstallTriggers();

  ScriptApp.newTrigger("startDaytimeRefresh").timeBased().atHour(ACTIVE_FROM_HOUR).nearMinute(0).everyDays(1).create();
  ScriptApp.newTrigger("stopDaytimeRefresh").timeBased().atHour(ACTIVE_TO_HOUR).nearMinute(0).everyDays(1).create();
  ScriptApp.newTrigger("nightlyRefresh").timeBased().atHour(0).nearMinute(0).everyDays(1).create();

  // Se stiamo installando dentro la fascia diurna, accendi subito il trigger a minuti
  // invece di aspettare le 8 di domani.
  if (isDaytime_()) ensureMinuteTrigger_();

  // Prima ricostruzione subito, così non si aspetta il primo tick.
  buildDashboard_(SpreadsheetApp.getActiveSpreadsheet(), false);
}

function uninstallTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (TRIGGER_HANDLERS.indexOf(t.getHandlerFunction()) !== -1) ScriptApp.deleteTrigger(t);
  });
}

// Ora corrente nel fuso del progetto (non quello del server, che è altrove).
function currentHour_() {
  return Number(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "H"));
}

function isDaytime_() {
  var h = currentHour_();
  return h >= ACTIVE_FROM_HOUR && h < ACTIVE_TO_HOUR;
}

function ensureMinuteTrigger_() {
  var exists = ScriptApp.getProjectTriggers().some(function (t) {
    return t.getHandlerFunction() === "refreshDashboard";
  });
  if (!exists) {
    ScriptApp.newTrigger("refreshDashboard").timeBased().everyMinutes(REFRESH_EVERY_MINUTES).create();
  }
}

function deleteMinuteTrigger_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "refreshDashboard") ScriptApp.deleteTrigger(t);
  });
}

// Alle 8: accendi il polling a minuti e fai subito una passata.
function startDaytimeRefresh() {
  ensureMinuteTrigger_();
  refreshIfDirty_();
}

// Alle 20: ultima passata (i voti dell'ultimo quarto d'ora non restano fuori), poi
// spegni il polling. Ordine importante: prima si aggiorna, poi si spegne.
function stopDaytimeRefresh() {
  refreshIfDirty_();
  deleteMinuteTrigger_();
}

// A mezzanotte: unica esecuzione notturna, chiude la giornata con i numeri giusti
// anche se qualcuno ha votato dopo le 20.
function nightlyRefresh() {
  refreshIfDirty_();
}

// Handler del trigger a minuti. Doppia guardia: fuori fascia esce comunque (se per
// qualsiasi motivo `stopDaytimeRefresh` non fosse scattato, il trigger sopravvissuto
// non ricostruisce di notte) e poi esce se non sono arrivati voti.
function refreshDashboard() {
  if (!isDaytime_()) {
    deleteMinuteTrigger_();
    return;
  }
  refreshIfDirty_();
}

// Ricostruisce solo se c'è almeno un voto nuovo: la stragrande maggioranza dei tick
// non fa nulla e costa una lettura di property.
function refreshIfDirty_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty(DIRTY_KEY) !== "1") return;
  // Azzera PRIMA di ricostruire: un voto che arriva durante la ricostruzione rialza
  // il flag e verrà servito al tick successivo, invece di essere perso.
  props.deleteProperty(DIRTY_KEY);
  buildDashboard_(SpreadsheetApp.getActiveSpreadsheet(), false);
}

// ────────────────────────────────────────────────────────────────────────────
// Chiusura della fase a 3 bracci (da eseguire UNA VOLTA, a mano)
//
// Congela i risultati della fase 1 in due tab d'archivio e riazzera il tab `log`, così
// `log` e `dashboard` proseguono con i soli voti della fase 2 (attuale vs prof_agentic).
// I voti delle due fasi NON vanno mescolati: bracci diversi, e nel mezzo è cambiato anche
// il modello della chat.
//
// Eseguire DOPO aver portato ARMS a due voci e DOPO aver messo in produzione l'arena a
// 2 bracci su didi-lovable-2. Non è reversibile: le righe di `log` vengono cancellate,
// ma restano intatte nel tab d'archivio.
// ────────────────────────────────────────────────────────────────────────────

function archivePhase1() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  // Guardia: se l'archivio esiste già, la funzione è stata eseguita. Rieseguirla
  // cancellerebbe i voti della fase 2 senza archiviarli da nessuna parte.
  if (ss.getSheetByName(ARCHIVE_LOG) || ss.getSheetByName(ARCHIVE_DASHBOARD)) {
    throw new Error(
      "Archivio già presente (" + ARCHIVE_LOG + " / " + ARCHIVE_DASHBOARD + "). " +
        "archivePhase1 va eseguita UNA volta sola: per rifarla, rinomina o elimina prima i tab d'archivio."
    );
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    // La dashboard va archiviata PRIMA di svuotare il log: è calcolata sui dati del log.
    buildDashboardLocked_(ss, false);

    var db = ss.getSheetByName("dashboard");
    if (db) db.copyTo(ss).setName(ARCHIVE_DASHBOARD);

    var log = ensureLogSheet_(ss);
    log.copyTo(ss).setName(ARCHIVE_LOG);

    // Svuota le righe dati del log (l'header resta): la fase 2 parte pulita.
    var rows = log.getLastRow() - 1;
    if (rows > 0) log.deleteRows(2, rows);

    PropertiesService.getScriptProperties().deleteProperty(DIRTY_KEY);
    buildDashboardLocked_(ss, true);
  } finally {
    lock.releaseLock();
  }
}

// Rigenerazione manuale dall'editor (tendina funzioni → setupDashboard → Esegui).
// Idempotente. A differenza del refresh automatico, porta la dashboard in primo piano.
function setupDashboard() {
  PropertiesService.getScriptProperties().deleteProperty(DIRTY_KEY);
  buildDashboard_(SpreadsheetApp.getActiveSpreadsheet(), true);
}

// `activate`: solo la rigenerazione manuale sposta il foglio attivo. Il trigger NON
// deve farlo — ti sposterebbe la vista mentre stai leggendo il tab "log".
function buildDashboard_(ss, activate) {
  // Trigger a tempo e rigenerazione manuale possono partire insieme: due clear()
  // intrecciati lascerebbero la dashboard mezza vuota o con grafici duplicati.
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;
  try {
    buildDashboardLocked_(ss, activate);
  } finally {
    lock.releaseLock();
  }
}

function buildDashboardLocked_(ss, activate) {
  formatLogSheet_(ensureLogSheet_(ss));

  var db = ss.getSheetByName("dashboard");
  if (!db) {
    db = ss.insertSheet("dashboard", 0);
  } else {
    db.clear();
    db.getCharts().forEach(function (c) {
      db.removeChart(c);
    });
  }
  if (activate) {
    ss.setActiveSheet(db);
    ss.moveActiveSheet(1);
  }
  db.setHiddenGridlines(true);

  // ── Titolo ──
  db.getRange("A1").setValue("DiDi Arena — confronto prompt").setFontSize(16).setFontWeight("bold");
  // Timestamp esplicito: senza, guardando la dashboard non si distingue "nessun voto
  // nuovo" da "il trigger non sta girando".
  var tz = ss.getSpreadsheetTimeZone() || "Europe/Rome";
  var stamp = Utilities.formatDate(new Date(), tz, "dd/MM/yyyy HH:mm");
  db.getRange("A2")
    .setValue(
      "Dal tab \"log\", righe di test escluse — aggiornato il " +
        stamp +
        " (automatico ogni " +
        REFRESH_EVERY_MINUTES +
        " min tra le " +
        ACTIVE_FROM_HOUR +
        " e le " +
        ACTIVE_TO_HOUR +
        ", più una passata a mezzanotte)"
    )
    .setFontColor("#52514e")
    .setFontStyle("italic");

  // NOTA: niente formule Sheets in questa dashboard. Su questo spreadsheet
  // (locale italiano) sia setFormula() (si aspetta sintassi US e la traduce —
  // ma la traduzione non scattava per formule annidate) sia setFormulaR1C1()
  // (un riferimento cross-sheet come "log!C7:C7" viene comunque riletto in
  // notazione A1, non come colonna intera) davano "Errore di analisi della
  // formula". Più robusto: calcolare tutto qui in Apps Script sui dati letti
  // da `log` e scrivere solo valori. Prezzo: la dashboard non si ricalcola da sola
  // come farebbe con le formule — da qui il trigger a tempo (vedi installTriggers).

  var logSheet = ensureLogSheet_(ss);
  var logRows =
    logSheet.getLastRow() > 1
      ? logSheet.getRange(2, 1, logSheet.getLastRow() - 1, 8).getValues()
      : [];
  // Solo voti reali: vincitore tra i tre bracci (esclude righe di prova come
  // TEST_RIGA_DI_PROVA).
  var votes = logRows.filter(function (row) {
    return ARMS.indexOf(String(row[6])) !== -1;
  });

  // ── KPI ──
  var winCounts = {};
  ARMS.forEach(function (a) {
    winCounts[a] = 0;
  });
  votes.forEach(function (row) {
    winCounts[String(row[6])]++;
  });
  var totalVotes = votes.length;
  var leader = "—";
  if (totalVotes > 0) {
    leader = ARMS.reduce(function (best, a) {
      return winCounts[a] > winCounts[best] ? a : best;
    }, ARMS[0]);
  }
  db.getRange("A4").setValue("Voti totali").setFontWeight("bold");
  db.getRange("B4").setValue(totalVotes);
  db.getRange("A5").setValue("In testa").setFontWeight("bold");
  db.getRange("B5").setValue(leader);
  db.getRange("B4:B5").setHorizontalAlignment("left");

  // ── Classifica (vittorie per braccio) ──
  db.getRange("A8:C8").setValues([["braccio", "vittorie", "% vittorie"]]).setFontWeight("bold");
  db.getRange(9, 1, ARMS.length, 3).setValues(
    ARMS.map(function (a) {
      var pct = totalVotes > 0 ? winCounts[a] / totalVotes : "";
      return [a, winCounts[a], pct];
    })
  );
  db.getRange("C9:C11").setNumberFormat("0.0%");

  // ── Scontri diretti (una colonna per braccio → colori coerenti nel grafico) ──
  var duelCounts = {}; // "arm1|arm2" -> count di vittorie di arm1 su arm2
  votes.forEach(function (row) {
    var winner = String(row[6]);
    var loser = String(row[7]);
    var key = winner + "|" + loser;
    duelCounts[key] = (duelCounts[key] || 0) + 1;
  });
  // Tabella degli scontri diretti, generica sul numero di bracci: con 2 bracci c'è una
  // sola coppia, con 3 ce n'erano tre. Larghezza = 1 colonna etichetta + una per braccio.
  var nCols = 1 + ARMS.length;
  var header = ["confronto"].concat(ARMS);
  db.getRange(14, 1, 1, nCols).setValues([header]).setFontWeight("bold");
  var duels = [];
  for (var i = 0; i < ARMS.length; i++) {
    for (var j = i + 1; j < ARMS.length; j++) duels.push([ARMS[i], ARMS[j]]);
  }
  var duelRows = duels.map(function (pair) {
    var x = pair[0];
    var y = pair[1];
    var row = [x + "  vs  " + y];
    for (var c = 0; c < ARMS.length; c++) row.push("");
    ARMS.forEach(function (arm, c) {
      if (arm === x) row[1 + c] = duelCounts[x + "|" + y] || 0;
      else if (arm === y) row[1 + c] = duelCounts[y + "|" + x] || 0;
    });
    return row;
  });
  db.getRange(15, 1, duelRows.length, nCols).setValues(duelRows);
  var duelRangeA1 = db.getRange(14, 1, 1 + duelRows.length, nCols).getA1Notation();

  // ── Voti per giorno ──
  db.getRange("A19:B19").setValues([["giorno", "voti"]]).setFontWeight("bold");
  var byDay = {};
  votes.forEach(function (row) {
    var day = String(row[0] || "").slice(0, 10);
    byDay[day] = (byDay[day] || 0) + 1;
  });
  var days = Object.keys(byDay).sort();
  if (days.length > 0) {
    db.getRange(20, 1, days.length, 2).setValues(
      days.map(function (d) {
        return [d, byDay[d]];
      })
    );
  }

  db.getRange("A:A").setNumberFormat("@"); // le date ISO restano testo
  db.setColumnWidth(1, 260);
  db.setColumnWidths(2, 3, 130);

  // ── Grafici (a destra delle tabelle, colonna F) ──
  // 1. Vittorie per braccio: misura singola su categorie → un solo colore.
  db.insertChart(
    db
      .newChart()
      .setChartType(Charts.ChartType.COLUMN)
      .addRange(db.getRange("A8:B11"))
      .setNumHeaders(1)
      .setPosition(4, 6, 0, 0)
      .setOption("title", "Vittorie per braccio")
      .setOption("legend", { position: "none" })
      .setOption("colors", [ARM_COLORS[0]])
      .setOption("backgroundColor", "#ffffff")
      .build()
  );
  // 2. Scontri diretti: una serie per braccio, colore fisso per braccio. Il range segue
  // il numero di bracci (con 2 bracci la vecchia A14:D17 avrebbe letto colonne vuote).
  db.insertChart(
    db
      .newChart()
      .setChartType(Charts.ChartType.COLUMN)
      .addRange(db.getRange(duelRangeA1))
      .setNumHeaders(1)
      .setPosition(23, 6, 0, 0)
      .setOption("title", "Scontri diretti (vittorie per confronto)")
      .setOption("legend", { position: "top" })
      .setOption("colors", ARM_COLORS.slice(0, ARMS.length))
      .setOption("backgroundColor", "#ffffff")
      .build()
  );
  // 3. Andamento raccolta voti nel tempo.
  db.insertChart(
    db
      .newChart()
      .setChartType(Charts.ChartType.COLUMN)
      .addRange(db.getRange("A19:B40"))
      .setNumHeaders(1)
      .setPosition(42, 6, 0, 0)
      .setOption("title", "Voti raccolti per giorno")
      .setOption("legend", { position: "none" })
      .setOption("colors", [ARM_COLORS[0]])
      .setOption("backgroundColor", "#ffffff")
      .build()
  );
}

// Formattazione del tab log: header, larghezze colonna, righe alternate.
function formatLogSheet_(sheet) {
  var header = sheet.getRange(1, 1, 1, HEADER.length);
  header
    .setFontWeight("bold")
    .setBackground("#eef3fb")
    .setFontColor("#0b0b0b")
    .setVerticalAlignment("middle");
  sheet.setFrozenRows(1);
  sheet.setRowHeight(1, 32);

  var widths = [170, 150, 170, 130, 130, 130, 150, 150, 280, 320, 320, 130];
  for (var i = 0; i < widths.length; i++) sheet.setColumnWidth(i + 1, widths[i]);

  // Testi lunghi (domanda/risposte) troncati alla cella, non a capo.
  var maxRows = Math.max(sheet.getMaxRows(), 2);
  sheet.getRange(1, 1, maxRows, HEADER.length).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);

  // Righe alternate (banding); rimuove eventuali banding precedenti per idempotenza.
  sheet.getBandings().forEach(function (b) {
    b.remove();
  });
  sheet
    .getRange(1, 1, maxRows, HEADER.length)
    .applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, true, false);
}
