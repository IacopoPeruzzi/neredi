import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';

// Dopo un nuovo deploy gli asset con hash cambiano nome: una index.html ancora in
// cache può chiedere un chunk lazy (es. WikiForceGraph-*.js) che non esiste più →
// "Failed to fetch dynamically imported module". Vite emette `vite:preloadError`:
// ricarichiamo UNA volta (guardia in sessionStorage anti-loop) per prendere la
// index.html fresca con i nuovi nomi.
const RELOAD_FLAG = 'didi_chunk_reloaded';
function handleChunkLoadError() {
  if (sessionStorage.getItem(RELOAD_FLAG)) return; // già ricaricato: non loopare
  sessionStorage.setItem(RELOAD_FLAG, '1');
  window.location.reload();
}
window.addEventListener('vite:preloadError', (e) => {
  e.preventDefault();
  handleChunkLoadError();
});
// Fallback: alcune versioni non emettono vite:preloadError per import() falliti.
window.addEventListener('unhandledrejection', (e) => {
  const msg = String(e?.reason?.message ?? e?.reason ?? '');
  if (/dynamically imported module|Failed to fetch dynamically|Importing a module script failed/i.test(msg)) {
    handleChunkLoadError();
  }
});
// Caricamento ok: azzera il flag così un futuro deploy può ricaricare di nuovo.
window.addEventListener('load', () => sessionStorage.removeItem(RELOAD_FLAG));

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root element not found');

ReactDOM.createRoot(rootEl).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
