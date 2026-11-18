// Accesso: solo Google (T7.10). Il primo accesso crea l'account; l'approvazione è gestita da AccessGate.
//
import { AlertCircle, Brain } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { ddsSerif } from "@/lib/utils/fonts";

// Logo Google "G" multicolore ufficiale (SVG inline, nessuna dipendenza esterna)
function GoogleLogo() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path fill="#4285F4" d="M17.64 9.205c0-.639-.057-1.253-.164-1.841H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.715v2.258h2.908c1.702-1.567 2.684-3.874 2.684-6.613Z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.583-5.036-3.71H.957v2.332A8.997 8.997 0 0 0 9 18Z" />
      <path fill="#FBBC05" d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332Z" />
      <path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58Z" />
    </svg>
  );
}

export function AuthGate({ auth }: { auth: ReturnType<typeof useAuth> }) {
  return (
    <div className="dds min-h-screen flex bg-background">
      {/* Left branding panel — decorative only, real copy, hidden below lg */}
      <div className="hidden lg:flex w-[42%] flex-col justify-center px-14 py-12 bg-foreground relative overflow-hidden">
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute top-0 right-0 w-[420px] h-[420px] rounded-full bg-white/[0.03] translate-x-1/3 -translate-y-1/3" />
          <div className="absolute bottom-0 left-0 w-80 h-80 rounded-full bg-white/[0.03] -translate-x-1/3 translate-y-1/3" />
        </div>
        <div className="relative">
          <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center mb-10">
            <Brain className="w-5 h-5 text-white" />
          </div>
          <h1 className="text-white text-[2.75rem] font-semibold leading-[1.1] mb-4" style={ddsSerif}>
            NeReDi <em className="font-normal text-white/60">MSK</em>
          </h1>
          <p className="text-white/50 text-[15px] leading-relaxed max-w-[300px]">
            Clinical MSK Reasoning — partner dialogico per fisioterapisti
          </p>
        </div>
      </div>

      {/* Right panel — interactive content */}
      <div className="flex-1 flex items-center justify-center px-6 py-10 overflow-y-auto">
        <div className="w-full max-w-[380px]">
          <div className="mb-8 text-center lg:hidden">
            <div className="w-12 h-12 rounded-xl bg-accent flex items-center justify-center mx-auto mb-3">
              <Brain className="w-6 h-6 text-primary" />
            </div>
            <h1 className="text-[20px] font-semibold text-foreground" style={ddsSerif}>
              NeReDi MSK
            </h1>
            <p className="text-[13px] text-muted-foreground mt-1">Clinical MSK Reasoning — partner dialogico per fisioterapisti</p>
          </div>

          <div className="space-y-5">
            {auth.authError && (
              <div className="flex items-start gap-2 bg-destructive/5 border border-destructive/20 text-destructive rounded-xl px-4 py-3 text-[13px]">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{auth.authError}</span>
              </div>
            )}

            <button
              type="button"
              disabled={auth.authLoading}
              className="w-full flex items-center justify-center gap-2 py-3 border border-border bg-card rounded-xl text-[14px] font-medium text-foreground hover:bg-secondary/50 active:scale-[0.99] transition-all disabled:opacity-50 shadow-sm"
              onClick={() => auth.signInWithGoogle()}
              title="Accesso o registrazione con Google"
              aria-label="Continua con Google"
            >
              <GoogleLogo />
              Continua con Google
            </button>

            <p className="text-[12px] text-center text-muted-foreground/60 leading-relaxed">
              L'account viene creato automaticamente al primo accesso.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
