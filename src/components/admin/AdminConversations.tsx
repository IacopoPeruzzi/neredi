import { useState, useEffect, useMemo, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowLeft, Search, RefreshCw, ChevronRight, FolderOpen,
  User, Bot, MessageSquare, FileWarning,
} from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { supabase as supabaseClient } from '@/integrations/supabase/external';
import type { AdminUser } from '@/types/admin';
import type { Message } from '@/types/chat';
import { extractPersona } from '@/lib/chat/persona';
import { ddsSerif, ddsMono } from '@/lib/utils/fonts';
import { plural } from "@/lib/utils/format";

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

interface AdminPatient {
  id: string;
  patient_name?: string;
  first_name?: string;
  last_name?: string;
  anonymizer_patient_id?: string;
  created_at?: string;
  updated_at?: string;
  archived_at?: string | null;
  sessionsCount: number;
}

interface AdminSessionSummary {
  id: string;
  session_name?: string;
  patient_name?: string;
  created_at?: string;
  updated_at?: string;
}

interface AdminSessionFull extends AdminSessionSummary {
  messages?: Message[];
}

interface Props {
  supabaseUrl: string;
  users: AdminUser[];
}

async function callAdminConversations(supabaseUrl: string, params: Record<string, string>) {
  const { data: { session } } = await supabaseClient.auth.getSession();
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${supabaseUrl}/functions/v1/admin-conversations?${qs}`, {
    headers: { Authorization: `Bearer ${session?.access_token || ''}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Errore di rete');
  return data;
}

function DriveFolderButton({ supabaseUrl, userId, patientId, label }: {
  supabaseUrl: string; userId: string; patientId?: string; label: string;
}) {
  const [state, setState] = useState<'idle' | 'loading' | 'none'>('idle');

  const handleClick = useCallback(async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (state === 'loading') return;
    setState('loading');
    // Apri la tab SUBITO (sincrono, dentro il gesture click) e naviga dopo il fetch:
    // se si apre window.open() solo dopo l'await, i browser la bloccano come popup
    // (silenziosamente, senza errori in console) perché non è più nel gesture utente.
    const popup = window.open('about:blank', '_blank');
    try {
      const data = await callAdminConversations(supabaseUrl, {
        scope: 'drive-folder', userId, ...(patientId ? { patientId } : {}),
      });
      if (data.folder?.webViewLink) {
        if (popup) popup.location.href = data.folder.webViewLink;
        setState('idle');
      } else {
        popup?.close();
        setState('none');
        setTimeout(() => setState('idle'), 2500);
      }
    } catch (err) {
      console.error('[AdminConversations] lookup cartella Drive fallito:', err);
      popup?.close();
      setState('none');
      setTimeout(() => setState('idle'), 2500);
    }
  }, [supabaseUrl, userId, patientId, state]);

  return (
    <button
      onClick={handleClick}
      title={label}
      className={cn(
        "flex items-center gap-1.5 px-2 py-1 rounded-lg text-[10px] font-semibold border transition shrink-0",
        state === 'none'
          ? "border-amber-300 bg-amber-50 text-amber-700"
          : "border-border bg-secondary/60 text-muted-foreground hover:text-foreground hover:border-emerald-400/60 hover:bg-emerald-50",
      )}
    >
      {state === 'loading' ? (
        <RefreshCw size={11} className="animate-spin" />
      ) : state === 'none' ? (
        <FileWarning size={11} />
      ) : (
        <FolderOpen size={11} />
      )}
      {state === 'none' ? 'Nessuna cartella' : 'Drive'}
    </button>
  );
}

function ReadOnlyChatMessage({ message }: { message: Message }) {
  const isUser = message.role === 'user';
  const { persona, body } = useMemo(
    () => (isUser ? { persona: null, body: message.text } : extractPersona(message.text)),
    [isUser, message.text],
  );

  return (
    <div className={cn("flex gap-2.5", isUser ? "justify-end" : "justify-start")}>
      {!isUser && (
        <div className="w-6 h-6 rounded-full bg-accent border border-primary/30 text-primary flex items-center justify-center shrink-0 mt-0.5">
          <Bot size={12} />
        </div>
      )}
      <div className={cn("max-w-[75%] rounded-2xl px-4 py-2.5 text-[13px] leading-relaxed", isUser
        ? "bg-primary text-primary-foreground rounded-tr-sm"
        : "bg-card text-foreground border border-border rounded-tl-sm")}
      >
        {persona && (
          <div className="text-[9px] uppercase font-bold tracking-wider text-primary mb-1">{persona}</div>
        )}
        <div className="[&_p]:my-1.5 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_ul]:list-disc [&_ul]:pl-4 [&_ul]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-4 [&_ol]:my-1.5 [&_li]:my-0.5 [&_strong]:font-bold [&_a]:underline [&_a]:underline-offset-2 [&_code]:bg-black/10 [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:text-[12px] [&_table]:w-full [&_table]:text-[12px] [&_table]:border-collapse [&_th]:border [&_th]:border-border [&_th]:px-1.5 [&_th]:py-1 [&_td]:border [&_td]:border-border [&_td]:px-1.5 [&_td]:py-1">
          <ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={['img']} unwrapDisallowed>{body}</ReactMarkdown>
        </div>
      </div>
      {isUser && (
        <div className="w-6 h-6 rounded-full bg-secondary text-foreground flex items-center justify-center shrink-0 mt-0.5">
          <User size={12} />
        </div>
      )}
    </div>
  );
}

export default function AdminConversations({ supabaseUrl, users }: Props) {
  const [search, setSearch] = useState('');
  const [selectedUser, setSelectedUser] = useState<AdminUser | null>(null);
  const [patients, setPatients] = useState<AdminPatient[] | null>(null);
  const [patientsLoading, setPatientsLoading] = useState(false);
  const [patientsError, setPatientsError] = useState('');

  const [selectedPatient, setSelectedPatient] = useState<AdminPatient | null>(null);
  const [sessions, setSessions] = useState<AdminSessionSummary[] | null>(null);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState('');

  const [selectedSession, setSelectedSession] = useState<AdminSessionFull | null>(null);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [sessionError, setSessionError] = useState('');

  const filteredUsers = useMemo(() => {
    const q = search.toLowerCase();
    return users.filter(u =>
      !q || u.email.toLowerCase().includes(q) || (u.displayName || '').toLowerCase().includes(q)
    );
  }, [users, search]);

  useEffect(() => {
    if (!selectedUser) return;
    setPatients(null);
    setPatientsError('');
    setPatientsLoading(true);
    callAdminConversations(supabaseUrl, { scope: 'patients', userId: selectedUser.uid })
      .then(data => setPatients(data.patients ?? []))
      .catch(err => setPatientsError(err.message || 'Errore caricamento pazienti'))
      .finally(() => setPatientsLoading(false));
  }, [supabaseUrl, selectedUser]);

  useEffect(() => {
    if (!selectedPatient) return;
    setSessions(null);
    setSessionsError('');
    setSessionsLoading(true);
    callAdminConversations(supabaseUrl, { scope: 'sessions', patientId: selectedPatient.id })
      .then(data => setSessions(data.sessions ?? []))
      .catch(err => setSessionsError(err.message || 'Errore caricamento sessioni'))
      .finally(() => setSessionsLoading(false));
  }, [supabaseUrl, selectedPatient]);

  const openSession = useCallback((s: AdminSessionSummary) => {
    setSelectedSession({ ...s, messages: undefined });
    setSessionError('');
    setSessionLoading(true);
    callAdminConversations(supabaseUrl, { scope: 'session', sessionId: s.id })
      .then(data => setSelectedSession(data.session))
      .catch(err => setSessionError(err.message || 'Errore caricamento conversazione'))
      .finally(() => setSessionLoading(false));
  }, [supabaseUrl]);

  // ── Livello 4: conversazione aperta ──
  if (selectedSession) {
    return (
      <div className="flex flex-col h-full">
        <button
          onClick={() => setSelectedSession(null)}
          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition mb-3 shrink-0"
        >
          <ArrowLeft size={12} /> Torna alle sessioni
        </button>
        <div className="mb-3 shrink-0">
          <h3 className="text-sm font-bold text-foreground" style={ddsSerif}>{selectedSession.session_name || 'Sessione senza nome'}</h3>
          <p className="text-[11px] text-muted-foreground">
            {selectedSession.patient_name} · aggiornata il {selectedSession.updated_at ? new Date(selectedSession.updated_at).toLocaleString('it-IT') : '—'}
          </p>
        </div>
        <div className="flex-1 overflow-y-auto bg-secondary/30 border border-border rounded-2xl p-4 space-y-3">
          {sessionLoading ? (
            <div className="flex items-center justify-center h-full gap-2 text-muted-foreground text-xs">
              <RefreshCw size={16} className="animate-spin" /> Caricamento conversazione…
            </div>
          ) : sessionError ? (
            <div className="text-center py-8 text-destructive text-xs">{sessionError}</div>
          ) : !selectedSession.messages || selectedSession.messages.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground text-xs">Nessun messaggio in questa sessione.</div>
          ) : (
            selectedSession.messages.map((m, i) => <ReadOnlyChatMessage key={i} message={m} />)
          )}
        </div>
      </div>
    );
  }

  // ── Livello 3: sessioni del paziente ──
  if (selectedPatient && selectedUser) {
    return (
      <div className="space-y-4">
        <button
          onClick={() => setSelectedPatient(null)}
          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition"
        >
          <ArrowLeft size={12} /> Torna ai pazienti di {selectedUser.displayName || selectedUser.email}
        </button>
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-foreground" style={ddsSerif}>
            {selectedPatient.patient_name || selectedPatient.anonymizer_patient_id || 'Paziente'}
          </h3>
          <DriveFolderButton
            supabaseUrl={supabaseUrl}
            userId={selectedUser.uid}
            patientId={selectedPatient.id}
            label="Apri cartella Drive del paziente"
          />
        </div>
        {sessionsLoading ? (
          <div className="flex items-center justify-center py-12 gap-2 text-muted-foreground text-xs">
            <RefreshCw size={16} className="animate-spin" /> Caricamento sessioni…
          </div>
        ) : sessionsError ? (
          <div className="text-center py-8 text-destructive text-xs">{sessionsError}</div>
        ) : !sessions || sessions.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground text-sm">Nessuna sessione per questo paziente.</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {sessions.map(s => (
              <button
                key={s.id}
                onClick={() => openSession(s)}
                className="p-4 bg-card hover:bg-secondary/40 border border-border hover:border-primary/40 rounded-2xl text-left transition flex items-center justify-between gap-3 group"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <MessageSquare size={12} />
                    <span className="text-sm font-bold text-foreground truncate" style={ddsSerif}>{s.session_name || 'Sessione senza nome'}</span>
                  </div>
                  <div className="text-[10px] text-muted-foreground mt-1">
                    Aggiornata il {s.updated_at ? new Date(s.updated_at).toLocaleString('it-IT') : '—'}
                  </div>
                </div>
                <ChevronRight size={14} className="text-muted-foreground group-hover:text-primary transition shrink-0" />
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // ── Livello 2: pazienti dell'utente ──
  if (selectedUser) {
    return (
      <div className="space-y-4">
        <button
          onClick={() => setSelectedUser(null)}
          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition"
        >
          <ArrowLeft size={12} /> Torna alla lista utenti
        </button>
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-foreground" style={ddsSerif}>{selectedUser.displayName || '—'}</h3>
            <p className="text-xs text-muted-foreground">{selectedUser.email}</p>
          </div>
          <DriveFolderButton
            supabaseUrl={supabaseUrl}
            userId={selectedUser.uid}
            label="Apri cartella Drive dell'utente"
          />
        </div>
        {patientsLoading ? (
          <div className="flex items-center justify-center py-12 gap-2 text-muted-foreground text-xs">
            <RefreshCw size={16} className="animate-spin" /> Caricamento pazienti…
          </div>
        ) : patientsError ? (
          <div className="text-center py-8 text-destructive text-xs">{patientsError}</div>
        ) : !patients || patients.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground text-sm">Nessun paziente per questo utente.</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {patients.map(p => (
              <button
                key={p.id}
                onClick={() => setSelectedPatient(p)}
                className="p-4 bg-card hover:bg-secondary/40 border border-border hover:border-primary/40 rounded-2xl text-left transition flex items-center justify-between gap-3 group"
              >
                <div className="min-w-0">
                  <div className="text-sm font-bold text-foreground truncate" style={ddsSerif}>
                    {p.patient_name || p.anonymizer_patient_id || 'Paziente'}
                  </div>
                  <div className="text-[10px] text-muted-foreground mt-1">
                    {p.sessionsCount} {plural(p.sessionsCount, "sessione", "sessioni")} · aggiornato il {p.updated_at ? new Date(p.updated_at).toLocaleDateString('it-IT') : '—'}
                  </div>
                </div>
                <ChevronRight size={14} className="text-muted-foreground group-hover:text-primary transition shrink-0" />
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // ── Livello 1: lista utenti ──
  return (
    <div className="space-y-4">
      <div className="relative">
        <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <input
          value={search}
          aria-label="Cerca utente"
          onChange={e => setSearch(e.target.value)}
          placeholder="Cerca utente per nome o email…"
          className="w-full bg-card border border-border rounded-xl pl-8 pr-4 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:border-primary transition"
        />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filteredUsers.map(u => (
          <div
            key={u.uid}
            role="button"
            tabIndex={0}
            onClick={() => setSelectedUser(u)}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') setSelectedUser(u); }}
            className="p-4 bg-card hover:bg-secondary/40 border border-border hover:border-primary/40 rounded-2xl text-left transition flex flex-col gap-3 group cursor-pointer"
          >
            <div className="flex items-start justify-between">
              <div>
                <div className="text-sm font-bold text-foreground leading-tight" style={ddsSerif}>{u.displayName || '—'}</div>
                <div className="text-xs text-muted-foreground">{u.email}</div>
              </div>
              <ChevronRight size={14} className="text-muted-foreground group-hover:text-primary transition mt-1 shrink-0" />
            </div>
            <div className="flex items-center justify-between border-t border-border pt-3">
              <div className="text-[11px] text-muted-foreground">
                <span className="font-bold text-foreground" style={ddsMono}>{u.patientsCount}</span> {plural(u.patientsCount, "paziente", "pazienti")} ·{' '}
                <span className="font-bold text-foreground" style={ddsMono}>{u.chatsCount}</span> {plural(u.chatsCount, "sessione", "sessioni")}
              </div>
              <DriveFolderButton supabaseUrl={supabaseUrl} userId={u.uid} label="Apri cartella Drive dell'utente" />
            </div>
          </div>
        ))}
        {filteredUsers.length === 0 && (
          <div className="col-span-2 text-center py-12 text-muted-foreground text-sm">Nessun utente trovato.</div>
        )}
      </div>
    </div>
  );
}
