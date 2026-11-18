import { useStable } from "./useStable";
// Hook: profilo utente (display_name, role, gender).
// Chiama direttamente la tabella Supabase profiles.

import { useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/external";
import type { User } from "@/types";

export function useProfile(user: User | null, onSaved?: (userId: string, updates: Partial<Pick<User, "display_name" | "gender">>) => void) {
  const [isSaving, setIsSaving] = useState(false);

  const updateProfile = useCallback(
    async (updates: Partial<Pick<User, "display_name" | "gender">>) => {
      if (!user) return false;
      setIsSaving(true);
      const { error } = await supabase
        .from("profiles")
        .update({
          display_name: updates.display_name,
          gender: updates.gender,
        })
        .eq("id", user.id);
      setIsSaving(false);
      if (error) {
        console.warn("Profile update failed:", error);
        return false;
      }
      onSaved?.(user.id, updates);
      return true;
    },
    [user, onSaved],
  );

  return useStable({ updateProfile, isSaving });
}
