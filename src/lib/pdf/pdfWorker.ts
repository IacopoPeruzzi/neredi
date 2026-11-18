// Worker di pdf.js incluso nel bundle (T5.11): prima si scaricava da unpkg.com a ogni sessione (dipendenza di rete esterna,
// versione non fissata dal lockfile, e fallisce se unpkg è irraggiungibile). Vite lo copia fra gli asset con hash.
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

export const PDF_WORKER_URL: string = workerUrl;
