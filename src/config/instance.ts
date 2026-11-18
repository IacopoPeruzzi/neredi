// Dove sta il backend di QUESTA installazione di NeReDi: progetto Supabase (URL) e chiave pubblica (publishable, pensata per stare nel bundle).
// SEGNAPOSTO: il database di NeReDi non è ancora stato creato (decisione del 18/11/2026). Finché non lo è, l'app NON deve parlare con il backend di DiDi:
// questi valori NON puntano a nessun progetto reale. Quando il progetto Supabase di NeReDi esisterà, si cambiano solo queste due righe.
// Non vengono da `.env` di proposito: Lovable inietta le proprie VITE_SUPABASE_* (vedi external.ts).
export const SUPABASE_URL = 'https://neredidaconfigurare.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_DA_CONFIGURARE';
