// External Supabase client — punta al progetto Supabase esterno (dati/auth/edge functions
// dell'app), NON al Supabase di Lovable Cloud. Cloud è usato solo dal bridge server-side
// `llm-gateway`, chiamato a sua volta da `ai-proxy` sul Supabase esterno.
//
// Le chiavi qui sotto sono publishable → possono stare in chiaro nel bundle.
// storageKey distinto da quello del client Cloud per evitare collisioni in localStorage.

import { createClient } from '@supabase/supabase-js';
import { installEgressMeterIfEnabled } from '@/lib/utils/egressMeter';

// Il tipo `Database` generato in ./types viene rigenerato da Lovable Cloud e
// riflette lo schema del progetto Cloud (vuoto), non quello del Supabase esterno
// dove vivono davvero le tabelle. Usiamo `any` per non bloccare i type-check;
// i tipi di dominio sono già definiti in src/types/*.
type Database = any;

// URL e chiave pubblica stanno in src/config/instance.ts (un solo punto per cambiare installazione).
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '@/config/instance';
export { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY };

// Misura dell'egress (solo sviluppo, spenta di default): vedi src/lib/utils/egressMeter.ts.
function egressMeterEnabled(): boolean {
  try {
    return localStorage.getItem('didi_egress_meter') === '1';
  } catch {
    return false;
  }
}
installEgressMeterIfEnabled(SUPABASE_URL, import.meta.env.DEV && egressMeterEnabled());

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith('sb_publishable_') || value.startsWith('sb_secret_');
}

function createSupabaseFetch(supabaseKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }
    if (isNewSupabaseApiKey(supabaseKey) && headers.get('Authorization') === `Bearer ${supabaseKey}`) {
      headers.delete('Authorization');
    }
    headers.set('apikey', supabaseKey);
    return fetch(input, { ...init, headers });
  };
}

export const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  global: {
    fetch: createSupabaseFetch(SUPABASE_PUBLISHABLE_KEY),
  },
  auth: {
    storage: localStorage,
    persistSession: true,
    autoRefreshToken: true,
    storageKey: 'sb-iydnkedpgsmsjlylvgjv-auth-token',
  },
});
