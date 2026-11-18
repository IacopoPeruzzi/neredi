import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useUI } from "./useUI";
import { useSettings } from "./useSettings";
import { useProfile } from "./useProfile";
import { fake } from "../test/fakeSupabase";
import { MODEL_CHAT } from "../config/constants";

afterEach(() => vi.useRealTimers());

describe("useUI", () => {
  it("sidebar: default e persistenza in localStorage", () => {
    const { result } = renderHook(() => useUI());
    expect(result.current.isRightSidebarOpen).toBe(false);
    expect(result.current.isLeftSidebarOpen).toBe(true);
    act(() => result.current.toggleRightSidebar());
    act(() => result.current.toggleLeftSidebar());
    expect(localStorage.getItem("didi_right_sidebar_open")).toBe("true");
    expect(localStorage.getItem("didi_left_sidebar_open")).toBe("false");
    expect(renderHook(() => useUI()).result.current.isRightSidebarOpen).toBe(true);
  });

  it("larghezza sidebar: default 360, valore salvato, spazzatura ignorata", () => {
    expect(renderHook(() => useUI()).result.current.rightSidebarWidth).toBe(360);
    localStorage.setItem("didi_right_sidebar_width", "480");
    expect(renderHook(() => useUI()).result.current.rightSidebarWidth).toBe(480);
    localStorage.setItem("didi_right_sidebar_width", "abc");
    expect(renderHook(() => useUI()).result.current.rightSidebarWidth).toBe(360);
  });

  it("toast: massimo 5 visibili, spariscono dopo 4 s, rimovibili a mano", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useUI());
    act(() => {
      for (let i = 0; i < 7; i++) result.current.addToast(`t${i}`, "error");
    });
    expect(result.current.toasts.map((t) => t.message)).toEqual(["t2", "t3", "t4", "t5", "t6"]);
    act(() => result.current.removeToast(result.current.toasts[0].id));
    expect(result.current.toasts).toHaveLength(4);
    act(() => vi.advanceTimersByTime(4000));
    expect(result.current.toasts).toEqual([]);
  });

  it("dialogo di conferma e notifica temporanea", () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn();
    const { result } = renderHook(() => useUI());
    act(() => result.current.showConfirm("Elimina", "Sicuro?", onConfirm));
    expect(result.current.confirmDialog).toMatchObject({ open: true, title: "Elimina", onConfirm });
    act(() => result.current.closeConfirm());
    expect(result.current.confirmDialog).toBeNull();

    act(() => result.current.showNotification("Salvato", "warning"));
    expect(result.current.notification).toMatchObject({ message: "Salvato", type: "warning" });
    act(() => vi.advanceTimersByTime(5000));
    expect(result.current.notification).toBeNull();
  });
});

describe("useSettings", () => {
  it("default: modello chat, nessuna query al database", () => {
    const { result } = renderHook(() => useSettings());
    expect(result.current).toMatchObject({ selectedModel: MODEL_CHAT });
    expect(result.current).not.toHaveProperty("apiKey");
    expect(result.current).not.toHaveProperty("geminiMode");
    expect(fake.queries).toEqual([]);
  });

  it("un modello salvato non più offerto torna al default", () => {
    localStorage.setItem("didi_selected_model", "gemini-2.5-flash-lite");
    expect(renderHook(() => useSettings()).result.current.selectedModel).toBe(MODEL_CHAT);
  });

  it("salva il modello in localStorage", () => {
    const { result } = renderHook(() => useSettings());
    act(() => result.current.saveModel(MODEL_CHAT));
    expect(localStorage.getItem("didi_selected_model")).toBe(MODEL_CHAT);
  });

  // #14: chiave Gemini personale e «modalità Gemini» non hanno più alcun effetto: all'avvio si ripuliscono dallo storage, senza query di sincronizzazione.
  it("ripulisce le vecchie chiavi dello storage e non sincronizza nulla col profilo", () => {
    localStorage.setItem("didi_gemini_api_key", "vecchia-chiave");
    localStorage.setItem("didi_gemini_mode", "oauth");
    localStorage.setItem("didi_selected_model", MODEL_CHAT);
    renderHook(() => useSettings());
    expect(localStorage.getItem("didi_gemini_api_key")).toBeNull();
    expect(localStorage.getItem("didi_gemini_mode")).toBeNull();
    expect(localStorage.getItem("didi_selected_model")).toBe(MODEL_CHAT); // le altre preferenze restano
    expect(fake.queries).toEqual([]);
  });

  it("uno storage che lancia non rompe l'avvio", () => {
    const spy = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw new Error("storage bloccato"); });
    expect(() => renderHook(() => useSettings())).not.toThrow();
    spy.mockRestore();
  });

  it("openSettings precompila i campi temporanei", () => {
    const { result } = renderHook(() => useSettings());
    act(() => result.current.openSettings("Dr. Rossi", "F"));
    expect(result.current).toMatchObject({ showSettings: true, tempSettingsName: "Dr. Rossi", tempSettingsGender: "F" });
    act(() => result.current.closeSettings());
    expect(result.current.showSettings).toBe(false);
  });
});

describe("useProfile", () => {
  const user = { id: "user-1", email: "a@b.it" } as Parameters<typeof useProfile>[0];

  it("aggiorna nome e genere del profilo dell'utente", async () => {
    const { result } = renderHook(() => useProfile(user));
    let ok = false;
    await act(async () => {
      ok = await result.current.updateProfile({ display_name: "Anna", gender: "F" });
    });
    expect(ok).toBe(true);
    expect(fake.queries[0]).toMatchObject({ table: "profiles", op: "update", payload: { display_name: "Anna", gender: "F" }, filters: [["eq", "id", "user-1"]] });
    expect(result.current.isSaving).toBe(false);
  });

  it("errore DB → false; senza utente → false senza query", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fake.respond = () => ({ error: { message: "rls" } });
    expect(await renderHook(() => useProfile(user)).result.current.updateProfile({})).toBe(false);
    expect(await renderHook(() => useProfile(null)).result.current.updateProfile({})).toBe(false);
    expect(fake.queries).toHaveLength(1);
  });
});
