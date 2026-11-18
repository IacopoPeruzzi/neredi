import { useState } from "react";
import { Settings, X, User as UserIcon, Shield, Key, Loader2, Save } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import type { useSettings } from "@/hooks/useSettings";
import type { useProfile } from "@/hooks/useProfile";
import type { User as AppUser } from "@/types";
import { ddsSerif } from "@/lib/utils/fonts";
import { useDialogA11y } from "@/hooks/useDialogA11y";

const btnGhostSm = "inline-flex items-center justify-center gap-1.5 text-xs font-semibold rounded-full px-3.5 h-[30px] text-muted-foreground border border-transparent hover:bg-secondary hover:text-foreground hover:border-border transition-all active:scale-[0.97]";
const btnOutMd = "inline-flex items-center justify-center gap-2 text-[13.5px] font-semibold rounded-full px-[18px] h-[38px] bg-transparent text-foreground border border-border hover:bg-secondary transition-all active:scale-[0.97] disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none";
const btnPriMd = "inline-flex items-center justify-center gap-2 text-[13.5px] font-semibold rounded-full px-[18px] h-[38px] bg-primary text-primary-foreground shadow-sm hover:brightness-105 transition-all active:scale-[0.97] disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none";
const inputCls = "bg-card border border-border rounded-lg px-3.5 py-2.5 text-sm text-foreground outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20 w-full placeholder:text-muted-foreground";
const lblCls = "block text-xs font-bold text-muted-foreground mb-1.5";
const roleBtn = "flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold transition-all text-muted-foreground";
const roleBtnActive = "bg-primary text-primary-foreground shadow-sm";

export function SettingsModal({
  settings,
  user,
  profile,
  onClose,
  onLinkGoogle,
  isLinkingGoogle,
}: {
  settings: ReturnType<typeof useSettings>;
  user: AppUser;
  profile: ReturnType<typeof useProfile>;
  onClose: () => void;
  onLinkGoogle: () => Promise<boolean>;
  isLinkingGoogle: boolean;
}) {
  const dlg = useDialogA11y(onClose);
  const [tab, setTab] = useState<"profile" | "advanced">("profile");
  // Salvataggio: tutto o niente. La finestra si chiude SOLO se il profilo è stato salvato; altrimenti resta aperta con l'errore.
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const save = async () => {
    if (saving) return; // doppio clic: una sola scrittura
    setSaving(true);
    setSaveError(null);
    try {
      const ok = await profile.updateProfile({ display_name: settings.tempSettingsName, gender: settings.tempSettingsGender });
      if (!ok) {
        setSaveError("Non sono riuscito a salvare il profilo: riprova.");
        return;
      }
      settings.saveModel(settings.tempSelectedModel);
      onClose();
    } catch {
      setSaveError("Non sono riuscito a salvare il profilo: riprova.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[300] bg-black/40 backdrop-blur-sm flex items-center justify-center p-5" onClick={onClose}>
      <div {...dlg.panelProps} className="bg-card border border-border rounded-2xl shadow-xl overflow-hidden outline-none" style={{ width: 540 }} onClick={(e) => e.stopPropagation()}>
        <div className="px-6 py-5 border-b border-border flex items-center gap-3">
          <Settings className="w-5 h-5 text-primary" />
          <h2 id={dlg.titleId} className="font-bold text-lg flex-1 text-foreground" style={ddsSerif}>Impostazioni</h2>
          <button className={btnGhostSm} onClick={onClose}>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6">
          {/* Tabs */}
          <div className="flex bg-secondary border border-border rounded-full p-[3px] gap-0.5 mb-4">
            <button onClick={() => setTab("profile")} className={cn(roleBtn, "flex-1 justify-center", tab === "profile" && roleBtnActive)}>
              <UserIcon className="w-3.5 h-3.5" /> Profilo
            </button>
            <button onClick={() => setTab("advanced")} className={cn(roleBtn, "flex-1 justify-center", tab === "advanced" && roleBtnActive)}>
              <Shield className="w-3.5 h-3.5" /> Avanzate
            </button>
          </div>

          {tab === "profile" && (
            <>
              <div>
                <label htmlFor="settings-name" className={lblCls}>Nome visualizzato</label>
                <input
                  id="settings-name"
                  type="text"
                  className={inputCls}
                  value={settings.tempSettingsName}
                  onChange={(e) => settings.setTempSettingsName(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="settings-gender" className={lblCls}>Genere</label>
                <select
                  id="settings-gender"
                  className={inputCls}
                  value={settings.tempSettingsGender}
                  onChange={(e) => settings.setTempSettingsGender(e.target.value)}
                >
                  <option value="">Non specificato</option>
                  <option value="M">M</option>
                  <option value="F">F</option>
                  <option value="NB">NB</option>
                  <option value="NS">Preferisco non specificare</option>
                </select>
              </div>
              <div className="text-xs mt-1 text-muted-foreground/70">
                Email: {user.email}
              </div>
            </>
          )}

          {tab === "advanced" && (
            <>
              <div className="text-sm text-muted-foreground">
                <div className="font-bold mb-1 text-foreground">Stato utente</div>
                <div className="mt-2">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full bg-accent text-primary">{user.role}</span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full bg-secondary text-muted-foreground border border-border">{user.email}</span>
                </div>
              </div>
              <div className="h-px bg-border my-4" />
              <div>
                <div className="font-bold text-sm mb-1 text-foreground">Account Google</div>
                <p className="text-xs mb-2 text-muted-foreground/70">
                  Collega il tuo account Google per accedere anche con un click.
                </p>
                <button
                  className={btnOutMd}
                  disabled={isLinkingGoogle}
                  onClick={() => onLinkGoogle()}
                >
                  {isLinkingGoogle ? <Loader2 className="w-4 h-4 animate-spin" /> : <Key className="w-4 h-4" />}
                  Collega account Google
                </button>
              </div>
              <div className="h-px bg-border my-4" />
              <div className="text-xs text-muted-foreground/70">
                <div>User ID: <code>{user.id}</code></div>
                <div className="mt-1">Modello attivo: <code>{settings.selectedModel}</code></div>
              </div>
            </>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-border bg-secondary/40 flex items-center justify-end gap-2">
          {saveError && (
            <p role="alert" className="mr-auto text-xs font-semibold text-destructive">
              {saveError}
            </p>
          )}
          <button className={btnOutMd} onClick={onClose}>
            Annulla
          </button>
          <button className={btnPriMd} onClick={save} disabled={saving}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Salva
          </button>
        </div>
      </div>
    </div>
  );
}
