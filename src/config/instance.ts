// Dove sta il backend di QUESTA installazione di NeReDi: progetto Supabase (URL) e chiave pubblica (publishable, pensata per stare nel bundle).
// È l'UNICO punto da cambiare per un'altra installazione. Non vengono da `.env` di proposito: Lovable inietta le proprie VITE_SUPABASE_* (vedi external.ts).
// Il progetto è stato creato il 18/11/2026 ed è ancora VUOTO: migrazioni, Edge Function e secret vanno applicati a mano (vedi CLAUDE.md).
export const SUPABASE_URL = 'https://pmgdvnnfnibvirhetqsn.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_Y7K3Tvgld6dqKnk6nTNrjQ_NyfPqBin';
