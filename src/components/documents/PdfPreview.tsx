import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Document, Page, pdfjs } from 'react-pdf';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import 'react-pdf/dist/Page/TextLayer.css';
import { PDF_WORKER_URL } from '../../lib/pdf/pdfWorker';
import { ZoomIn, ZoomOut, Maximize, ChevronLeft, ChevronRight, AlertTriangle } from 'lucide-react';

pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL;

// Hard timeout (ms) for pdf.js to parse the document. If it doesn't resolve in time
// we assume the worker is stuck on a corrupt/broken PDF and surface an error instead
// of leaving the user with an infinite spinner.
const PDF_PARSE_TIMEOUT_MS = 25_000;

interface PdfPreviewProps {
  fileUrl?: string;
  fileData?: string; // base64 fallback when fileUrl is unavailable
  mimeType?: string;
  fileName?: string;
  // Pagina iniziale (1-based). Usato dalle citazioni cliccabili per navigare direttamente.
  initialPage?: number;
  // Ref callback per esporre goToPage al parent (per citazioni cliccabili).
  registerGoToPage?: (fn: (page: number) => void) => void;
  // Link Google Drive: fallback "Apri su Drive" quando l'anteprima inline non è disponibile.
  driveWebViewLink?: string;
}

type LoadState = 'idle' | 'loading' | 'ready' | 'error';

function classifyPdfError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const msg = raw.toLowerCase();
  if (msg.includes('worker was terminated') || msg.includes('worker')) {
    return 'Il motore di anteprima PDF si è interrotto su questo file (probabilmente corrotto o non standard).';
  }
  if (msg.includes('invalid object') || msg.includes('invalid object ref') || msg.includes('xref')) {
    return 'Questo PDF contiene riferimenti interni non validi e non può essere visualizzato.';
  }
  if (msg.includes('password')) {
    return 'Questo PDF è protetto da password e non può essere aperto in anteprima.';
  }
  if (msg.includes('timeout')) {
    return 'L\'anteprima del PDF ha impiegato troppo tempo ed è stata interrotta.';
  }
  if (msg.includes('invalid pdf') || msg.includes('missing pdf') || msg.includes('unexpectedresponse')) {
    return 'Il file non sembra essere un PDF valido.';
  }
  return 'Impossibile analizzare questo PDF, prova con un altro file o una versione diversa.';
}

export function PdfPreview({ fileUrl, fileData, mimeType = 'application/pdf', fileName, initialPage, registerGoToPage, driveWebViewLink }: PdfPreviewProps) {
  const [numPages, setNumPages] = useState<number>();
  const [currentPage, setCurrentPage] = useState<number>(initialPage ?? 1);
  const [containerWidth, setContainerWidth] = useState<number>(800);
  const [scale, setScale] = useState<number>(1);
  const containerRef = useRef<HTMLDivElement>(null);
  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [loadState, setLoadState] = useState<LoadState>('idle');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pageInputRef = useRef<HTMLInputElement>(null);

  // Global safety net: pdf.js can reject inside its worker without bubbling
  // to react-pdf's onLoadError (e.g. "Worker was terminated"). We catch those
  // unhandled rejections and clear the loading state so the user is never
  // stuck on a spinner.
  useEffect(() => {
    const onUnhandled = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const msg = (reason instanceof Error ? reason.message : String(reason ?? '')).toLowerCase();
      if (
        msg.includes('worker was terminated') ||
        msg.includes('invalid object') ||
        msg.includes('invalid pdf') ||
        msg.includes('xref')
      ) {
        console.error('[PdfPreview] unhandled pdf.js rejection', {
          file: fileName,
          reason,
        });
        setLoadState(prev => (prev === 'ready' ? prev : 'error'));
        setErrorMessage(prevMsg => prevMsg || classifyPdfError(reason));
        event.preventDefault();
      }
    };
    window.addEventListener('unhandledrejection', onUnhandled);
    return () => window.removeEventListener('unhandledrejection', onUnhandled);
  }, [fileName]);

  useEffect(() => {
    // Only http(s)/data URLs survive a reload. blob: URLs from a previous
    // session are dead and cause "Not allowed to load local resource: blob:".
    // Prefer rebuilding from base64 (fileData) whenever available.
    const isUsable = fileUrl && (
      fileUrl.startsWith('http') ||
      fileUrl.startsWith('data:') ||
      (fileUrl.startsWith('blob:') && !fileData)
    );

    setErrorMessage('');
    setNumPages(undefined);

    let cancelled = false;
    let created = ''; // blob URL creato da questa esecuzione dell'effetto

    if (isUsable) {
      setResolvedUrl(fileUrl!);
      setLoadState('loading');
    } else if (fileData) {
      // OPTIMIZATION 20/06/2026: decode async per non bloccare il main thread.
      // Per PDF da 10MB il loop sincrono atob+charCodeAt causava freeze di 200-500ms.
      (async () => {
        try {
          // Converti base64 → bytes in modo async via fetch(data:URL).
          // Più veloce e non blocca il main thread del loop charCodeAt.
          const dataUrl = `data:${mimeType};base64,${fileData}`;
          const resp = await fetch(dataUrl);
          if (cancelled) {
            resp.body?.cancel();
            return;
          }
          const blob = await resp.blob();
          if (cancelled) return;
          const url = URL.createObjectURL(blob);
          if (cancelled) {
            URL.revokeObjectURL(url);
            return;
          }
          created = url;
          setResolvedUrl(url);
          setLoadState('loading');
        } catch (e) {
          if (cancelled) return;
          console.error('[PdfPreview] base64 decode failed', { file: fileName, error: e });
          setResolvedUrl('');
          setLoadState('error');
          setErrorMessage('Dati del PDF non leggibili (decoding fallito).');
        }
      })();
    } else {
      setResolvedUrl('');
      setLoadState('idle');
    }

    // Cleanup REALE (T6.4): una decodifica ancora in corso viene scartata (non può più impostare l'anteprima) e l'URL creato da
    // QUESTA esecuzione viene revocato. Prima il flag `cancelled` non veniva mai alzato: due decodifiche sovrapposte potevano
    // mostrare il documento vecchio e lasciare URL non revocati.
    return () => {
      cancelled = true;
      if (created) {
        URL.revokeObjectURL(created);
        created = '';
      }
    };
  }, [fileUrl, fileData, mimeType, fileName]);

  // Watchdog: if parsing doesn't complete within PDF_PARSE_TIMEOUT_MS, fail fast.
  useEffect(() => {
    if (loadState !== 'loading' || !resolvedUrl) return;
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => {
      console.error('[PdfPreview] parse timeout', {
        file: fileName,
        timeoutMs: PDF_PARSE_TIMEOUT_MS,
      });
      setLoadState('error');
      setErrorMessage(classifyPdfError(new Error('timeout')));
    }, PDF_PARSE_TIMEOUT_MS);
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };
  }, [loadState, resolvedUrl, fileName]);

  useEffect(() => {
    const observer = new ResizeObserver((entries) => {
      for (let entry of entries) {
        if (entry.contentRect.width > 0) {
          setContainerWidth(entry.contentRect.width - 40);
        }
      }
    });
    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  function onDocumentLoadSuccess({ numPages }: { numPages: number }): void {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    setNumPages(numPages);
    // Clamp initialPage al range valido
    setCurrentPage((prev) => {
      const target = initialPage ?? 1;
      if (target < 1) return 1;
      if (target > numPages) return numPages;
      return target;
    });
    setLoadState('ready');
  }

  function onDocumentLoadError(error: Error): void {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    // Structured log so problematic PDFs can be triaged. pdf.js often carries
    // file/page/offset/ref info inside the message — we keep the raw message
    // to preserve those details.
    console.error('[PdfPreview] onLoadError', {
      file: fileName,
      mimeType,
      rawMessage: error?.message,
      name: error?.name,
    });
    setLoadState('error');
    setErrorMessage(classifyPdfError(error));
  }

  const handleZoomIn = () => setScale(s => s + 0.2);
  const handleZoomOut = () => setScale(s => Math.max(0.2, s - 0.2));
  const handleResetZoom = () => setScale(1);

  // ── Page navigation ─────────────────────────────────────────────────────
  const goToPage = useCallback((page: number) => {
    setCurrentPage((prev) => {
      if (!numPages) return prev;
      if (page < 1) return 1;
      if (page > numPages) return numPages;
      return page;
    });
  }, [numPages]);

  // Espone goToPage al parent (per citazioni cliccabili)
  useEffect(() => {
    if (registerGoToPage) {
      registerGoToPage(goToPage);
    }
  }, [registerGoToPage, goToPage]);

  // Sync initialPage se cambia dopo il load
  useEffect(() => {
    if (initialPage && numPages && initialPage >= 1 && initialPage <= numPages) {
      setCurrentPage(initialPage);
    }
  }, [initialPage, numPages]);

  // Keyboard shortcuts (←/→/Home/End) quando il container ha focus
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        goToPage(currentPage - 1);
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        goToPage(currentPage + 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        goToPage(1);
      } else if (e.key === 'End') {
        e.preventDefault();
        goToPage(numPages ?? 1);
      }
    };
    container.addEventListener('keydown', onKey);
    return () => container.removeEventListener('keydown', onKey);
  }, [currentPage, numPages, goToPage]);

  if (!resolvedUrl && loadState !== 'error') {
    // Se l'anteprima inline non è disponibile ma esiste un link Drive, offriamo
    // l'apertura diretta su Google Drive invece di un messaggio muto.
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-3 p-6 text-center text-slate-400 text-sm">
        <div>Anteprima non disponibile.</div>
        {driveWebViewLink && (
          <a
            href={driveWebViewLink}
            target="_blank"
            rel="noreferrer"
            className="text-xs font-medium text-blue-600 hover:underline"
          >
            Apri su Google Drive ↗
          </a>
        )}
      </div>
    );
  }

  if (loadState === 'error') {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-3 p-6 text-center">
        <AlertTriangle className="text-amber-500" size={28} />
        <div className="text-sm font-medium text-slate-700">
          {errorMessage || 'Impossibile analizzare questo PDF.'}
        </div>
        <div className="text-xs text-slate-500 max-w-sm">
          Il documento originale resta disponibile per l'elaborazione AI. Solo l'anteprima visiva non può essere mostrata.
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-full relative" ref={containerRef} tabIndex={0}>
      {/* Controlli zoom (in alto a destra) */}
      <div className="absolute top-4 right-4 z-10 flex flex-col gap-2 bg-white/90 backdrop-blur-sm p-1 rounded-lg shadow-md border border-slate-200">
        <button onClick={handleZoomIn} className="p-1.5 hover:bg-slate-100 rounded text-slate-600" title="Zoom In">
          <ZoomIn size={16} />
        </button>
        <button onClick={handleZoomOut} className="p-1.5 hover:bg-slate-100 rounded text-slate-600" title="Zoom Out">
          <ZoomOut size={16} />
        </button>
        <button onClick={handleResetZoom} className="p-1.5 hover:bg-slate-100 rounded text-slate-600" title="Adatta in larghezza">
          <Maximize size={16} />
        </button>
      </div>

      {/* Page navigator (in alto al centro) — visibile solo se numPages è noto */}
      {numPages !== undefined && numPages > 0 && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1 bg-white/90 backdrop-blur-sm px-2 py-1 rounded-lg shadow-md border border-slate-200">
          <button
            onClick={() => goToPage(currentPage - 1)}
            disabled={currentPage <= 1}
            className="p-1 hover:bg-slate-100 rounded text-slate-600 disabled:opacity-30 disabled:cursor-not-allowed"
            title="Pagina precedente (←)"
          >
            <ChevronLeft size={16} />
          </button>
          <input
            ref={pageInputRef}
            aria-label="Numero di pagina"
            type="number"
            min={1}
            max={numPages}
            value={currentPage}
            onChange={(e) => {
              const v = parseInt(e.target.value, 10);
              if (!isNaN(v)) goToPage(v);
            }}
            onBlur={(e) => {
              // Reset al valore valido se fuori range
              const v = parseInt(e.target.value, 10);
              if (isNaN(v) || v < 1 || v > numPages) {
                e.target.value = String(currentPage);
              }
            }}
            className="w-12 text-center text-sm font-medium text-slate-700 bg-transparent outline-none border-none focus:bg-slate-100 rounded px-1"
          />
          <span className="text-xs text-slate-500 mx-1">/ {numPages}</span>
          <button
            onClick={() => goToPage(currentPage + 1)}
            disabled={currentPage >= numPages}
            className="p-1 hover:bg-slate-100 rounded text-slate-600 disabled:opacity-30 disabled:cursor-not-allowed"
            title="Pagina successiva (→)"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      )}

      {/* Singola pagina renderizzata (OTTIMIZZATO: prima renderizzava TUTTE le pagine) */}
      <div className="w-full h-full overflow-auto bg-slate-200/50 flex flex-col items-center py-4">
        <Document
          file={resolvedUrl}
          onLoadSuccess={onDocumentLoadSuccess}
          onLoadError={onDocumentLoadError}
          onSourceError={onDocumentLoadError}
          loading={<div className="p-4 text-slate-500">Caricamento PDF...</div>}
          error={
            <div className="p-4 text-sm text-red-600 text-center max-w-sm">
              {errorMessage || 'Errore nel caricamento del PDF.'}
            </div>
          }
        >
          {numPages !== undefined && numPages > 0 && currentPage >= 1 && currentPage <= numPages && (
            <div key={`page_${currentPage}_${scale}`} className="mb-4 shadow-lg border border-slate-300">
              <Page
                pageNumber={currentPage}
                renderTextLayer={false}
                renderAnnotationLayer={false}
                width={containerWidth * scale}
                onRenderError={(err) => {
                  console.error('[PdfPreview] page render error', {
                    file: fileName,
                    page: currentPage,
                    rawMessage: err?.message,
                  });
                }}
              />
            </div>
          )}
        </Document>
      </div>
    </div>
  );
}
