# Integrazione Google Drive

## Panoramica

I file dei pazienti vivono su Google Drive, mai nel DB. Tutte le operazioni passano da
edge functions sul Supabase esterno (il client non parla mai con Drive direttamente):

| Edge function | Ruolo |
|---|---|
| `drive-upload` | Upload multipart, crea struttura cartelle `/DiDi_Next/{userId}/{patientId}/` |
| `drive-download` | Stream del file (con ownership check) |
| `drive-delete` | Cancellazione file |

Lato client tutto è in `src/hooks/useDocuments.ts`:

- `uploadToDrive(fileData, patientId, documentId)` → `{ fileId, webViewLink }`
- `downloadFromDrive(driveFileId, fileName)` → download nel browser (anchor click)
- `fetchDriveFileBase64(driveFileId)` → base64 **in-app** (per preview/export/analisi)
- `deleteFromDrive(driveFileId, patientId?, documentId?)` → Drive + record DB

I metadati Drive stanno su `patient_documents`: `drive_file_id`, `drive_web_view_link`,
`drive_mime_type`, `drive_size_bytes`.

## Lazy-load del base64 (decisione chiave, §53)

Le sessioni NON persistono più il base64 dei file (`stripPersistedFileBytes` in
`usePatientsAndSessions.ts` svuota `data` e `previewUrl` prima del save). Motivo:
dimensione DB e egress. Conseguenze:

- Chi ha bisogno dei byte li ri-scarica on-demand con `fetchDriveFileBase64` e reidrata
  lo stato (`setFiles`) per i click successivi.
- Punti che reidratano: preview citazioni (`openCitation`), export ZIP
  (`handleExportSession`), re-analisi documento.
- Un file senza `driveFileId` (es. import ZIP) conserva il suo base64 in sessione.

## Dedup

Per **contenuto** (SHA-256 in `content_hash`), scoped **per paziente**: stesso hash sullo
stesso paziente = duplicato reale → dialog (sovrascrivi/salta). Pazienti diversi con file
identici NON sono duplicati. Il re-upload con overwrite riusa lo stesso `documentId` →
il file su Drive viene sovrascritto, non duplicato.

## Fallimenti e logging

Tutte le operazioni loggano `console.warn` con lo status HTTP in caso di errore
("Drive upload failed:", "Drive fetch (base64) failed:", …). Se un sintomo "sembra Drive"
ma la console è pulita → probabilmente la chiamata non è mai partita (vedi il caso
citazioni in [LESSONS](../LESSONS.md)).

## Trappole note

- **Parser multipart di `drive-upload`**: bug storico di corruzione nomi file/cartelle,
  fixato in `0c77013`. Se tocchi il parsing multipart, testa con nomi contenenti
  underscore, spazi e caratteri non-ASCII.
- Il popup della cartella Drive nell'Admin va aperto PRIMA del fetch asincrono
  (blocco popup browser, commit `78174af`).
- La cartella Drive dell'admin è **find-only**: mai crearla se non esiste
  (`admin-conversations`, scope `drive-folder`).
- Auth: ogni chiamata edge richiede il Bearer token della sessione Supabase; senza token
  le funzioni ritornano subito `null`/`false` (silenzioso lato UI).
