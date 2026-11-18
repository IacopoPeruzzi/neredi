// Hook: autenticazione (solo Google OAuth, logout, collegamento identità Google).
// Chiama direttamente supabase.auth — nessuno shim Firestore.

import { useState, useCallback, useEffect } from "react";
import { supabase } from "@/integrations/supabase/external";
import type { User as SupabaseUser } from "@supabase/supabase-js";
import type { User } from "@/types";

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [supabaseUser, setSupabaseUser] = useState<SupabaseUser | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Google linking
  const [isLinkingGoogle, setIsLinkingGoogle] = useState(false);

  // Carica il profilo dalla tabella profiles per un utente autenticato.
  // SELECT con colonne esplicite (no SELECT *, vedi AGENT_INSTRUCTIONS §2.2).
  //
  // Auto-recovery: il trigger handle_new_user crea il profilo al signup, ma il suo
  // EXCEPTION handler può inghiottire un errore (profilo mai creato) e gli utenti
  // OAuth Google precedenti al trigger non hanno una riga. Se il profilo manca per
  // un utente autenticato, lo ricreiamo dai metadata della sessione (come farebbe il
  // trigger) e rileggiamo. La policy RLS "insert own profile" (auth.uid() = id) lo
  // permette. Realizza la "auto-recovery lato client" citata nella migration.
  const loadProfile = useCallback(
    async (sbUser: SupabaseUser): Promise<User | null> => {
      const userId = sbUser.id;
      const cols = "id,email,display_name,role,gender,created_at,updated_at";

      const fetchProfile = () =>
        supabase.from("profiles").select(cols).eq("id", userId).maybeSingle();

      let { data, error } = await fetchProfile();

      // Errore reale (rete, RLS, ecc.): non tentare il recovery, segnala e basta.
      if (error) {
        console.warn("Profile load failed:", error);
        return null;
      }

      // Nessun errore ma nessuna riga: profilo mancante -> ricrea da metadata sessione.
      if (!data) {
        const meta = sbUser.user_metadata ?? {};
        const displayName =
          (meta.display_name as string) ||
          (meta.full_name as string) ||
          (meta.name as string) ||
          (sbUser.email ? sbUser.email.split("@")[0] : null);
        const gender = (meta.gender as string) || null;

        const { error: upsertError } = await supabase.from("profiles").upsert(
          {
            id: userId,
            email: sbUser.email ?? null,
            display_name: displayName,
            role: "fisioterapista",
            gender,
          },
          { onConflict: "id" },
        );
        if (upsertError) {
          console.warn("Profile auto-recovery failed:", upsertError);
          return null;
        }
        ({ data, error } = await fetchProfile());
        if (error || !data) {
          console.warn("Profile reload after recovery failed:", error);
          return null;
        }
      }

      if (!data) return null;

      // L'app è solo per fisioterapisti: un profilo con un altro ruolo (account creati in passato) non entra.
      if (data.role !== "fisioterapista") {
        // Accesso revocato SUBITO nello stato dell'app; il logout vero parte dopo, fuori dalla callback di
        // onAuthStateChange (attenderlo qui dentro può bloccarsi sul lock del client) e un suo errore non riapre l'accesso.
        setUser(null);
        setSupabaseUser(null);
        setAuthError("Questo account non è abilitato all'accesso.");
        setTimeout(() => void supabase.auth.signOut().catch(() => {}), 0);
        return null;
      }

      return {
        id: data.id,
        email: data.email ?? undefined,
        display_name: data.display_name ?? undefined,
        role: "fisioterapista",
        gender: data.gender ?? undefined,
        created_at: data.created_at ?? undefined,
        updated_at: data.updated_at ?? undefined,
      };
    },
    [],
  );

  // Initialize auth state
  useEffect(() => {
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (session?.user) {
        setSupabaseUser(session.user);
        const profile = await loadProfile(session.user);
        if (profile) setUser(profile);
      }
      setIsAuthLoading(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (_event, session) => {
        // Reset auth action loading su QUALSIASI cambio di stato: sicurezza contro
        // spinner appesi dopo OAuth Google che reindirizza senza tornare al branch
        // esplicito di setAuthLoading(false) (es. fallback PKCE, popup chiusi).
        setAuthLoading(false);
        if (session?.user) {
          setSupabaseUser(session.user);
          const profile = await loadProfile(session.user);
          if (profile) setUser(profile);
        } else {
          setUser(null);
          setSupabaseUser(null);
        }
      },
    );
    return () => subscription?.unsubscribe();
  }, [loadProfile]);

  // Aggiorna in memoria i campi del profilo appena salvati (nome, genere): riaprendo le Impostazioni si vedono i dati nuovi senza ricaricare.
  // Si applica solo all'utente a cui appartiene il salvataggio: una risposta tardiva dell'account precedente non tocca quello nuovo.
  const patchUser = useCallback((userId: string, updates: Partial<User>) => setUser((prev) => (prev && prev.id === userId ? { ...prev, ...updates } : prev)), []);

  const logout = useCallback(async () => {
    await supabase.auth.signOut();
    setUser(null);
    setSupabaseUser(null);
  }, []);

  // Login/registrazione con Google via Supabase OAuth.
  // Una sola chiamata gestisce sia login che signup: se l'utente non esiste
  // viene creato automaticamente. Il trigger handle_new_user crea il profilo
  // con display_name da raw_user_meta_data.full_name e role='fisioterapista' come default.
  const signInWithGoogle = useCallback(async () => {
    setAuthLoading(true);
    setAuthError(null);

    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: window.location.origin,
          queryParams: {
            access_type: "offline",
            prompt: "consent",
          },
        },
      });
      if (error) {
        // Messaggio generico: gli errori Supabase OAuth non sono tipizzati
        // e il testo cambia tra versioni (es. "popup blocked" vs "user
        // cancelled"). Generico è più affidabile in italiano.
        setAuthError(
          "Accesso con Google annullato o non riuscito. Riprova.",
        );
        setAuthLoading(false);
        return false;
      }
      // OAuth reindirizza a Google tramite window.location.href (pagina intera):
      // lo stato React viene resettato al ritorno. onAuthStateChange fa da
      // safety net per scenari edge (PKCE, popup blocked, network).
      return true;
    } catch {
      setAuthError("Accesso con Google annullato o non riuscito. Riprova.");
      setAuthLoading(false);
      return false;
    }
  }, []);

  // Collega l'identità Google a un account esistente (account linking).
  // Richiede che "Manual linking" sia abilitato nel progetto Supabase.
  const linkGoogleIdentity = useCallback(async () => {
    setIsLinkingGoogle(true);
    setAuthError(null);
    try {
      const { error } = await supabase.auth.linkIdentity({
        provider: "google",
        options: { redirectTo: window.location.origin },
      });
      if (error) {
        setAuthError("Collegamento dell'account Google non riuscito. Riprova.");
        setIsLinkingGoogle(false);
        return false;
      }
      // linkIdentity reindirizza a Google (pagina intera): lo stato verrà ricaricato al ritorno.
      return true;
    } catch {
      setAuthError("Collegamento dell'account Google non riuscito. Riprova.");
      setIsLinkingGoogle(false);
      return false;
    }
  }, []);

  return {
    user,
    supabaseUser,
    isAuthLoading,
    authLoading,
    authError,
    setAuthError,
    isLinkingGoogle,
    logout,
    patchUser,
    signInWithGoogle,
    linkGoogleIdentity,
  };
}
