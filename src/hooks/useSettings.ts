// Hook: impostazioni utente (modello, preferenze). Persistenza in localStorage.

import { useStable } from "./useStable";
import { useState, useCallback, useEffect } from "react";
import {
  MODEL_CHAT,
  MODEL_PDF_TEXT,
  MODEL_PDF_IMAGE,
  MODEL_FALLBACK_FULL,
  CHAT_FALLBACK_MODEL,
  CHAT_FULL_MODEL,
} from "@/config/constants";

// Modelli offerti all'utente nelle impostazioni. La chat gira su gemini-3.1-flash-lite;
// gemini-2.5-flash-lite resta ai task meccanici (PDF/OCR) e non è una scelta utente.
const SELECTABLE_MODELS = [{ value: MODEL_CHAT, label: `${MODEL_CHAT} (default)` }];

// Chiavi di localStorage di impostazioni che non esistono più (chiave Gemini personale e «modalità Gemini»: non avevano alcun effetto): si ripuliscono.
const OBSOLETE_KEYS = ["didi_gemini_api_key", "didi_gemini_mode"];

export function useSettings() {
  useEffect(() => {
    try {
      for (const k of OBSOLETE_KEYS) localStorage.removeItem(k);
    } catch { /* lo storage può lanciare (modalità privata): niente da ripulire */ }
  }, []);
  const [selectedModel, setSelectedModel] = useState(() => {
    try {
      // Un modello salvato da una versione precedente (es. gemini-2.5-flash-lite,
      // quando era il default della chat) non deve sopravvivere al cambio di default:
      // si accetta solo se è ancora fra quelli offerti.
      const saved = localStorage.getItem("didi_selected_model");
      return saved && SELECTABLE_MODELS.some((m) => m.value === saved) ? saved : MODEL_CHAT;
    } catch {
      return MODEL_CHAT;
    }
  });
  const [showSettings, setShowSettings] = useState(false);
  const [patientAcFocus, setPatientAcFocus] = useState(true);

  // Temporary fields for the settings modal
  const [tempSelectedModel, setTempSelectedModel] = useState(selectedModel);
  const [tempSettingsName, setTempSettingsName] = useState("");
  const [tempSettingsGender, setTempSettingsGender] = useState("");
  const [tempSettingsTitlePref, setTempSettingsTitlePref] = useState("");

  const availableModels = SELECTABLE_MODELS;

  const saveModel = useCallback((model: string) => {
    setSelectedModel(model);
    try {
      localStorage.setItem("didi_selected_model", model);
    } catch { /* noop */ }
  }, []);

  const openSettings = useCallback(
    (currentName?: string, currentGender?: string) => {
      setTempSelectedModel(selectedModel);
      setTempSettingsName(currentName || "");
      setTempSettingsGender(currentGender || "");
      setShowSettings(true);
    },
    [selectedModel],
  );

  const closeSettings = useCallback(() => setShowSettings(false), []);

  return useStable({
    selectedModel,
    saveModel,
    showSettings,
    openSettings,
    closeSettings,
    patientAcFocus,
    setPatientAcFocus,
    tempSelectedModel,
    setTempSelectedModel,
    tempSettingsName,
    setTempSettingsName,
    tempSettingsGender,
    setTempSettingsGender,
    tempSettingsTitlePref,
    setTempSettingsTitlePref,
    availableModels,
    MODEL_CHAT,
    MODEL_PDF_TEXT,
    MODEL_PDF_IMAGE,
    MODEL_FALLBACK_FULL,
    CHAT_FALLBACK_MODEL,
    CHAT_FULL_MODEL,
  });
}
