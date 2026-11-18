import { Home, Shield, Library as LibraryIcon, Settings, LogOut, Brain } from "lucide-react";
import type { User } from "@/types";
import { ddsSerif } from "@/lib/utils/fonts";

export function Header({
  user,
  patientName,
  isAdmin,
  onLogout,
  onSettings,
  onGoHome,
  onShowAdminDashboard,
  onShowLibrary,
  saveStatus = null,
  onRetrySave,
}: {
  user: User;
  patientName: string;
  isAdmin: boolean;
  onLogout: () => void;
  onSettings: () => void;
  onGoHome: () => void;
  onShowAdminDashboard: () => void;
  onShowLibrary: () => void;
  /** Stato di salvataggio della sessione aperta (null = niente da mostrare). */
  saveStatus?: "saving" | "saved" | "error" | null;
  onRetrySave?: () => void;
}) {
  // Le fasi della sessione non sono più mostrate qui: vivono nel tracker della
  // Sidebar (vedi Addendum 2 dello spec di migrazione).
  void user;

  return (
    <header className="h-[60px] flex items-stretch shrink-0 bg-background border-b border-border relative z-[100]">
      {/* Logo — larghezza allineata alla sidebar, stessa banda bg-sidebar */}
      <button
        onClick={onGoHome}
        className="w-[264px] shrink-0 flex items-center px-[18px] gap-2.5 bg-sidebar border-r border-sidebar-border cursor-pointer select-none"
      >
        <div className="w-8 h-8 rounded-[10px] bg-primary flex items-center justify-center text-white shrink-0">
          <Brain className="w-4 h-4" />
        </div>
        <span className="text-[17px] font-semibold text-sidebar-foreground tracking-tight" style={ddsSerif}>DiDi</span>
        <span className="text-[9px] font-bold tracking-wide bg-primary text-white px-2 py-0.5 rounded-full">CLOUD</span>
      </button>

      <div className="flex-1 flex items-center px-5 gap-2.5 min-w-0">
        {/* Breadcrumb: Home › <nome paziente corrente> */}
        <button
          onClick={onGoHome}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[13px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors shrink-0"
        >
          <Home className="w-3 h-3" /> Pazienti
        </button>
        {patientName && (
          <>
            <span className="text-muted-foreground/40 shrink-0">›</span>
            <span className="text-[13px] font-semibold text-foreground truncate">{patientName}</span>
          </>
        )}
        {patientName && saveStatus && (
          <span role="status" aria-live="polite" className="ml-2 shrink-0 text-[12px]">
            {saveStatus === "saving" && <span className="text-muted-foreground">Salvataggio…</span>}
            {saveStatus === "saved" && <span className="text-muted-foreground">Salvato</span>}
            {saveStatus === "error" && (
              <button type="button" onClick={onRetrySave} className="text-destructive font-medium underline underline-offset-2">
                Errore nel salvataggio – riprova
              </button>
            )}
          </span>
        )}
      </div>

      <div className="flex items-center gap-1.5 px-3.5 shrink-0">
        {isAdmin && (
          <button
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[12px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
            onClick={onShowAdminDashboard}
            title="Dashboard Admin"
          >
            <Shield className="w-3.5 h-3.5" /> Admin
          </button>
        )}

        <button
          className="p-2 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
          onClick={onShowLibrary}
          title="Libreria"
        >
          <LibraryIcon className="w-3.5 h-3.5" />
        </button>

        <button
          className="p-2 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
          onClick={onSettings}
          title="Impostazioni"
        >
          <Settings className="w-3.5 h-3.5" />
        </button>

        <button
          className="p-2 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
          onClick={onLogout}
          title="Esci"
        >
          <LogOut className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
}
