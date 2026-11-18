// Dove sta il backend di QUESTA installazione di DiDi: progetto Supabase (URL) e chiave pubblica (publishable, pensata per stare nel bundle).
// È l'UNICO punto da cambiare per una seconda installazione (es. una «seconda produzione» su un altro progetto Lovable/Supabase): il ramo di
// quell'installazione modifica solo queste due righe. Non vengono da `.env` di proposito: Lovable inietta le proprie VITE_SUPABASE_* che puntano
// al suo Cloud, non a questo Supabase (vedi external.ts).
export const SUPABASE_URL = 'https://iydnkedpgsmsjlylvgjv.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_H3Iqo3Nl-KLI0EeTTCjwGw_ShpO3IUr';
