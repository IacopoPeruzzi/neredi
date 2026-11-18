import { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft, Users, Activity, Brain, Search, RefreshCw,
  ChevronRight, BarChart2, DollarSign, Zap, TrendingUp,
  FileText, MessageSquare, ShieldAlert, X, UserCheck,
  Key, ExternalLink,
} from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { supabase as supabaseClient } from '@/integrations/supabase/external';
import AdminConversations from './AdminConversations';
import AdminAccess from './AdminAccess';
import { ddsSerif, ddsMono } from '@/lib/utils/fonts';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

interface AdminUser {
  uid: string;
  email: string;
  displayName: string;
  createdAt: string;
  patientsCount: number;
  chatsCount: number;
  documentsCount: number;
  geminiCallCount: number;
  totalTokens: number;
  spentMoney: number;
  geminiCalls: {
    model: string;
    inputTokens: number;
    outputTokens: number;
    cost: number;
    success: boolean;
    timestamp: string;
    keyType: string;
  }[];
}

interface AdminStats {
  summary: {
    totalMoneySpent: number;
    totalCalls: number;
    successfulCalls: number;
    failedCalls: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    registeredUsersCount: number;
  };
  apiKeys?: {
    free: {
      today: number;
      month: number;
      monthProjection: number;
      dailyLimit: number;
      daysUntilLimit: number | null;
      cost: number;
    };
    billing: {
      today: number;
      month: number;
      monthProjection: number;
      cost: number;
      costProjection: number;
      gdpCreditUsd: number;
      gdpCreditRemainingUsd: number;
    };
  };
  modelStats: { model: string; calls: number; input: number; output: number; cost: number }[];
  users: AdminUser[];
}

interface Props {
  onBack: () => void;
  supabaseUrl: string;
  /** Solo per i test: limite di tempo delle chiamate a admin-access (default 15 s). */
  accessTimeoutMs?: number;
  /** Solo per i test: tempo di assestamento dopo una scrittura senza conferma (default 20 s). */
  accessSettleMs?: number;
}

export default function AdminPage({ onBack, supabaseUrl, accessTimeoutMs, accessSettleMs }: Props) {
  const [activeTab, setActiveTab] = useState<'overview' | 'users' | 'access' | 'conversations' | 'models'>('overview');
  const [pendingAccess, setPendingAccess] = useState<number | null>(null);
  const [accessOpen, setAccessOpen] = useState(false);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [selectedUser, setSelectedUser] = useState<AdminUser | null>(null);
  const [adminEmail, setAdminEmail] = useState('');

  useEffect(() => {
    async function load() {
      setLoading(true);
      setError('');
      try {
        // L'identità admin è verificata server-side dal JWT di sessione.
        const { data: { session } } = await supabaseClient.auth.getSession();
        setAdminEmail(session?.user?.email || '');
        const res = await fetch(
          `${supabaseUrl}/functions/v1/admin-stats`,
          { headers: { Authorization: `Bearer ${session?.access_token || ''}` } }
        );
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Errore caricamento statistiche');
        setStats(data);
      } catch (err: any) {
        setError(err.message || 'Errore sconosciuto');
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [supabaseUrl]);

  const filteredUsers = useMemo(() => {
    if (!stats) return [];
    const q = search.toLowerCase();
    return stats.users.filter(u =>
      !q || u.email.toLowerCase().includes(q) || (u.displayName || '').toLowerCase().includes(q)
    );
  }, [stats, search]);

  const successRate = stats
    ? stats.summary.totalCalls > 0
      ? ((stats.summary.successfulCalls / stats.summary.totalCalls) * 100).toFixed(1)
      : '0'
    : '0';

  return (
    <div className="fixed inset-0 z-[100] bg-background text-foreground flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-card shrink-0">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="p-1.5 rounded-lg hover:bg-secondary text-muted-foreground hover:text-foreground transition"
          >
            <ArrowLeft size={16} />
          </button>
          <div className="p-2 bg-accent text-primary rounded-xl border border-primary/20">
            <ShieldAlert size={20} />
          </div>
          <div>
            <h2 className="text-sm font-bold tracking-tight text-foreground" style={ddsSerif}>Pannello Amministrazione</h2>
            <p className="text-xs text-muted-foreground">Statistiche e monitoraggio utenti NeReDi</p>
          </div>
        </div>
        <button
          onClick={onBack}
          className="p-1.5 hover:bg-secondary rounded-full text-muted-foreground hover:text-foreground transition"
        >
          <X size={18} />
        </button>
      </div>

      <div className="flex-1 flex overflow-hidden">
        {/* Sidebar tabs */}
        <div className="w-48 border-r border-border bg-secondary/40 p-4 flex flex-col gap-1.5 shrink-0">
          {([
            { id: 'overview', label: 'Panoramica', icon: Activity },
            { id: 'users', label: `Utenti (${stats?.summary.registeredUsersCount ?? '…'})`, icon: Users },
            { id: 'access', label: `Accessi${pendingAccess ? ` (${pendingAccess} in attesa)` : ''}${accessOpen ? ' · APERTO' : ''}`, icon: UserCheck },
            { id: 'conversations', label: 'Conversazioni', icon: MessageSquare },
            { id: 'models', label: 'Modelli', icon: Brain },
          ] as const).map(tab => (
            <button
              key={tab.id}
              onClick={() => { setActiveTab(tab.id); setSelectedUser(null); }}
              className={cn(
                "flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold transition text-left",
                activeTab === tab.id
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground hover:bg-secondary"
              )}
            >
              <tab.icon size={13} />
              {tab.label}
            </button>
          ))}

          <div className="mt-auto p-3 bg-card/60 border border-border rounded-xl">
            <div className="text-[10px] uppercase font-bold tracking-wider text-primary mb-1">Admin</div>
            <div className="text-[10px] text-muted-foreground font-medium">{adminEmail}</div>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {loading ? (
            <div className="flex flex-col items-center justify-center h-full gap-3">
              <RefreshCw size={32} className="animate-spin text-primary" />
              <span className="text-xs text-muted-foreground font-semibold">Caricamento statistiche…</span>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center h-full gap-3 text-center">
              <ShieldAlert size={32} className="text-destructive" />
              <p className="text-sm font-semibold text-destructive">{error}</p>
              <button
                onClick={() => window.location.reload()}
                className="mt-2 px-4 py-2 text-xs font-semibold bg-secondary hover:bg-muted text-foreground rounded-lg transition"
              >
                Riprova
              </button>
            </div>
          ) : !stats ? null : (
            <>
              {/* OVERVIEW */}
              {activeTab === 'overview' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    {[
                      { label: 'Costo stimato', value: `€ ${stats.summary.totalMoneySpent.toFixed(5)}`, sub: 'Tariffe standard Google API', color: 'text-indigo-600', icon: DollarSign },
                      { label: 'Chiamate riuscite', value: `${stats.summary.successfulCalls} / ${stats.summary.totalCalls}`, sub: `Tasso successo: ${successRate}%`, color: 'text-emerald-600', icon: TrendingUp },
                      { label: 'Token totali', value: stats.summary.totalTokens.toLocaleString('it-IT'), sub: `In: ${stats.summary.inputTokens.toLocaleString('it-IT')} | Out: ${stats.summary.outputTokens.toLocaleString('it-IT')}`, color: 'text-cyan-600', icon: Zap },
                      { label: 'Utenti registrati', value: stats.summary.registeredUsersCount, sub: 'Professionisti attivati', color: 'text-primary', icon: Users },
                    ].map(card => (
                      <div key={card.label} className="p-5 bg-card border border-border rounded-2xl flex flex-col gap-2">
                        <div className="flex items-center gap-2">
                          <card.icon size={12} className={card.color} />
                          <span className={cn("text-[10px] font-bold uppercase tracking-widest", card.color)}>{card.label}</span>
                        </div>
                        <div className="text-2xl font-black text-foreground leading-none" style={ddsMono}>{card.value}</div>
                        <div className="text-[10px] text-muted-foreground font-medium">{card.sub}</div>
                      </div>
                    ))}
                  </div>

                  {/* API Keys & Usage */}
                  {stats.apiKeys && (
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3 flex items-center gap-2">
                        <Key size={12} className="text-amber-600" />
        API Keys & Usage
                      </h3>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {/* Free tier */}
                        <div className="p-5 bg-gradient-to-br from-blue-50 to-card border border-blue-200 rounded-2xl">
                          <div className="flex items-center justify-between mb-3">
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-bold uppercase tracking-widest text-blue-700">Free Tier</span>
                              <span className="text-[9px] bg-blue-100 text-blue-800 px-1.5 py-0.5 rounded">AI Studio</span>
                            </div>
                            <span className="text-[10px] text-muted-foreground">Limite: {stats.apiKeys.free.dailyLimit} RPD</span>
                          </div>
                          <div className="text-3xl font-black text-foreground mb-1" style={ddsMono}>
                            {stats.apiKeys.free.today}
                            <span className="text-sm text-muted-foreground font-bold"> / {stats.apiKeys.free.dailyLimit}</span>
                          </div>
                          <div className="w-full bg-secondary rounded-full h-2 mb-3 overflow-hidden">
                            <div
                              className={cn(
                                "h-2 rounded-full transition-all",
                                stats.apiKeys.free.today >= stats.apiKeys.free.dailyLimit
                                  ? "bg-red-500"
                                  : stats.apiKeys.free.today >= stats.apiKeys.free.dailyLimit * 0.8
                                    ? "bg-amber-500"
                                    : "bg-blue-500",
                              )}
                              style={{ width: `${Math.min(100, (stats.apiKeys.free.today / stats.apiKeys.free.dailyLimit) * 100)}%` }}
                            />
                          </div>
                          <div className="space-y-1 text-[11px]">
                            <div className="flex justify-between text-muted-foreground">
                              <span>Questo mese:</span>
                              <span className="text-foreground font-bold" style={ddsMono}>{stats.apiKeys.free.month.toLocaleString('it-IT')}</span>
                            </div>
                            <div className="flex justify-between text-muted-foreground">
                              <span>Proiezione mensile:</span>
                              <span className="text-blue-700 font-bold" style={ddsMono}>{stats.apiKeys.free.monthProjection.toLocaleString('it-IT')}</span>
                            </div>
                            {stats.apiKeys.free.daysUntilLimit !== null && (
                              <div className="flex justify-between text-muted-foreground">
                                <span>Stima giorni al limite:</span>
                                <span className={cn(
                                  "font-bold",
                                  stats.apiKeys.free.daysUntilLimit <= 3 ? "text-destructive" : "text-amber-600",
                                )}>
                                  {stats.apiKeys.free.daysUntilLimit === 0
                                    ? "raggiunto oggi!"
                                    : `~${stats.apiKeys.free.daysUntilLimit} giorni`}
                                </span>
                              </div>
                            )}
                            <div className="flex justify-between text-muted-foreground pt-1 border-t border-border">
                              <span>Costo:</span>
                              <span className="text-emerald-600 font-bold">€ 0,00 (free tier)</span>
                            </div>
                          </div>
                        </div>

                        {/* Billed */}
                        <div className="p-5 bg-gradient-to-br from-amber-50 to-card border border-amber-200 rounded-2xl">
                          <div className="flex items-center justify-between mb-3">
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-bold uppercase tracking-widest text-amber-700">Billed</span>
                              <span className="text-[9px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">FleedAI</span>
                            </div>
                            <span className="text-[10px] text-emerald-600">GDP credits: ${stats.apiKeys.billing.gdpCreditUsd}/mese</span>
                          </div>
                          <div className="text-3xl font-black text-foreground mb-1" style={ddsMono}>
                            {stats.apiKeys.billing.today}
                            <span className="text-sm text-muted-foreground font-bold"> chiamate oggi</span>
                          </div>
                          <div className="text-[11px] text-muted-foreground mb-3">
                            {stats.apiKeys.billing.month.toLocaleString('it-IT')} questo mese
                            <span className="text-muted-foreground/60"> · proiezione </span>
                            <span className="text-amber-700 font-bold" style={ddsMono}>{stats.apiKeys.billing.monthProjection.toLocaleString('it-IT')}</span>
                          </div>
                          <div className="space-y-1 text-[11px]">
                            <div className="flex justify-between text-muted-foreground">
                              <span>Costo questo mese:</span>
                              <span className="text-amber-700 font-bold" style={ddsMono}>${stats.apiKeys.billing.cost.toFixed(4)}</span>
                            </div>
                            <div className="flex justify-between text-muted-foreground">
                              <span>Proiezione costo mensile:</span>
                              <span className="text-amber-700 font-bold" style={ddsMono}>${stats.apiKeys.billing.costProjection.toFixed(2)}</span>
                            </div>
                            <div className="flex justify-between text-muted-foreground pt-1 border-t border-border">
                              <span>Crediti rimanenti (stima):</span>
                              <span className={cn(
                                "font-bold",
                                stats.apiKeys.billing.gdpCreditRemainingUsd < 1
                                  ? "text-destructive"
                                  : "text-emerald-600",
                              )} style={ddsMono}>
                                ${stats.apiKeys.billing.gdpCreditRemainingUsd.toFixed(2)}
                              </span>
                            </div>
                            <div className="text-[10px] text-muted-foreground pt-1">
                              Quando i crediti finiscono, ogni chiamata va sulla tua carta (~€0.001/call).
                            </div>
                          </div>
                        </div>
                      </div>
                      <a
                        href="https://console.cloud.google.com/billing/0178A1-CBD414-00AD6A/credits/all?project=fleedai"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-3 flex items-center justify-center gap-2 bg-secondary hover:bg-muted border border-border rounded-xl px-4 py-2.5 text-xs text-foreground transition"
                      >
                        <ExternalLink size={12} />
        Apri Billing Dashboard GCP
                      </a>
                    </div>
                  )}

                  {/* Leaderboard */}
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3">Classifica Attività</h3>
                    <div className="bg-card border border-border rounded-2xl overflow-hidden">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="text-muted-foreground font-bold border-b border-border">
                            <th className="px-4 py-3">Utente</th>
                            <th className="px-4 py-3 text-center">Paz.</th>
                            <th className="px-4 py-3 text-center">Chat</th>
                            <th className="px-4 py-3 text-center">Doc</th>
                            <th className="px-4 py-3 text-right">Costo</th>
                            <th className="px-4 py-3 text-right">Chiamate</th>
                          </tr>
                        </thead>
                        <tbody>
                          {stats.users.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="text-center py-8 text-muted-foreground">Nessun utente ha ancora registrato attività.</td>
                            </tr>
                          ) : stats.users.map(u => (
                            <tr key={u.uid} className="border-b border-border hover:bg-secondary/40 transition">
                              <td className="px-4 py-3">
                                <div className="font-bold text-foreground leading-tight" style={ddsSerif}>{u.displayName || '—'}</div>
                                <div className="text-[10px] text-muted-foreground">{u.email}</div>
                              </td>
                              <td className="px-4 py-3 text-center font-bold text-foreground" style={ddsMono}>{u.patientsCount}</td>
                              <td className="px-4 py-3 text-center font-bold text-foreground" style={ddsMono}>{u.chatsCount}</td>
                              <td className="px-4 py-3 text-center font-bold text-foreground" style={ddsMono}>{u.documentsCount}</td>
                              <td className="px-4 py-3 text-right font-bold text-primary" style={ddsMono}>€ {u.spentMoney.toFixed(5)}</td>
                              <td className="px-4 py-3 text-right font-bold text-foreground" style={ddsMono}>{u.geminiCallCount}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* USERS */}
              {activeTab === 'users' && (
                <div className="space-y-4">
                  {selectedUser ? (
                    <div className="space-y-4">
                      <button
                        onClick={() => setSelectedUser(null)}
                        className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition"
                      >
                        <ArrowLeft size={12} /> Torna alla lista
                      </button>
                      <div className="bg-card border border-border rounded-2xl p-5">
                        <div className="flex items-start justify-between mb-4">
                          <div>
                            <h3 className="text-base font-bold text-foreground mt-2 leading-tight" style={ddsSerif}>{selectedUser.displayName || '—'}</h3>
                            <p className="text-xs text-muted-foreground">{selectedUser.email}</p>
                            <p className="text-[10px] text-muted-foreground/70 mt-1">Registrato il {new Date(selectedUser.createdAt).toLocaleDateString('it-IT')}</p>
                          </div>
                          <div className="text-right">
                            <div className="text-[10px] text-muted-foreground font-bold uppercase">Costo totale</div>
                            <div className="text-lg font-black text-primary" style={ddsMono}>€ {selectedUser.spentMoney.toFixed(5)}</div>
                          </div>
                        </div>

                        <div className="grid grid-cols-4 gap-3 mb-5">
                          {[
                            { l: 'Pazienti', v: selectedUser.patientsCount, icon: Users },
                            { l: 'Chat', v: selectedUser.chatsCount, icon: MessageSquare },
                            { l: 'Documenti', v: selectedUser.documentsCount, icon: FileText },
                            { l: 'Chiamate AI', v: selectedUser.geminiCallCount, icon: BarChart2 },
                          ].map(item => (
                            <div key={item.l} className="bg-secondary/50 border border-border rounded-xl p-3 text-center">
                              <item.icon size={13} className="text-muted-foreground mx-auto mb-1" />
                              <div className="text-base font-black text-foreground" style={ddsMono}>{item.v}</div>
                              <div className="text-[10px] text-muted-foreground font-bold uppercase">{item.l}</div>
                            </div>
                          ))}
                        </div>

                        {selectedUser.geminiCalls.length > 0 && (
                          <div>
                            <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-2">Ultime chiamate Gemini</h4>
                            <div className="bg-secondary/40 rounded-xl overflow-hidden">
                              <table className="w-full text-xs border-collapse">
                                <thead>
                                  <tr className="text-muted-foreground border-b border-border">
                                    <th className="px-3 py-2 text-left">Modello</th>
                                    <th className="px-3 py-2 text-center">Token In</th>
                                    <th className="px-3 py-2 text-center">Token Out</th>
                                    <th className="px-3 py-2 text-center">Tipo chiave</th>
                                    <th className="px-3 py-2 text-right">Costo</th>
                                    <th className="px-3 py-2 text-right">Data</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {selectedUser.geminiCalls.slice(0, 20).map((call, i) => (
                                    <tr key={i} className="border-b border-border/60">
                                      <td className="px-3 py-1.5 text-foreground font-mono text-[10px]" style={ddsMono}>{call.model}</td>
                                      <td className="px-3 py-1.5 text-center text-muted-foreground" style={ddsMono}>{call.inputTokens?.toLocaleString('it-IT')}</td>
                                      <td className="px-3 py-1.5 text-center text-muted-foreground" style={ddsMono}>{call.outputTokens?.toLocaleString('it-IT')}</td>
                                      <td className="px-3 py-1.5 text-center">
                                        <span className={cn(
                                          "text-[9px] uppercase font-bold px-1.5 py-0.5 rounded",
                                          call.keyType === 'oauth' ? "bg-emerald-100 text-emerald-700" :
                                          call.keyType === 'custom' ? "bg-amber-100 text-amber-700" :
                                          "bg-blue-100 text-blue-700"
                                        )}>
                                          {call.keyType || 'free'}
                                        </span>
                                      </td>
                                      <td className="px-3 py-1.5 text-right text-primary" style={ddsMono}>€ {(call.cost || 0).toFixed(6)}</td>
                                      <td className="px-3 py-1.5 text-right text-muted-foreground/70">{new Date(call.timestamp).toLocaleDateString('it-IT')}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <>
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
                          <button
                            key={u.uid}
                            onClick={() => setSelectedUser(u)}
                            className="p-4 bg-card hover:bg-secondary/40 border border-border hover:border-primary/40 rounded-2xl text-left transition flex flex-col gap-3 group"
                          >
                            <div className="flex items-start justify-between">
                              <div>
                                <div className="text-sm font-bold text-foreground mt-1.5 leading-tight" style={ddsSerif}>{u.displayName || '—'}</div>
                                <div className="text-xs text-muted-foreground">{u.email}</div>
                              </div>
                              <ChevronRight size={14} className="text-muted-foreground group-hover:text-primary transition mt-1" />
                            </div>
                            <div className="grid grid-cols-3 gap-2 text-center border-t border-border pt-3">
                              <div>
                                <div className="text-[10px] text-muted-foreground font-bold uppercase">Paz.</div>
                                <div className="text-sm font-black text-foreground" style={ddsMono}>{u.patientsCount}</div>
                              </div>
                              <div>
                                <div className="text-[10px] text-muted-foreground font-bold uppercase">Chat</div>
                                <div className="text-sm font-black text-foreground" style={ddsMono}>{u.chatsCount}</div>
                              </div>
                              <div>
                                <div className="text-[10px] text-muted-foreground font-bold uppercase">Costo</div>
                                <div className="text-sm font-black text-primary" style={ddsMono}>€ {u.spentMoney.toFixed(4)}</div>
                              </div>
                            </div>
                          </button>
                        ))}
                        {filteredUsers.length === 0 && (
                          <div className="col-span-2 text-center py-12 text-muted-foreground text-sm">Nessun utente trovato.</div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* CONVERSATIONS */}
              {/* Sempre montata (nascosta fuori dalla scheda): così il conteggio e l'etichetta «APERTO» sulla linguetta ci sono subito.
                  Costo: una richiesta (admin-access list) all'apertura del pannello, solo per gli admin. */}
              <div hidden={activeTab !== 'access'}>
                <AdminAccess supabaseUrl={supabaseUrl} onChanged={setPendingAccess} onOpenChange={setAccessOpen} timeoutMs={accessTimeoutMs} settleMs={accessSettleMs} />
              </div>

              {activeTab === 'conversations' && (
                <AdminConversations supabaseUrl={supabaseUrl} users={stats.users} />
              )}

              {/* MODELS */}
              {activeTab === 'models' && (
                <div className="space-y-4">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Statistiche per modello Gemini</h3>
                  <div className="bg-card border border-border rounded-2xl overflow-hidden">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="text-muted-foreground font-bold border-b border-border">
                          <th className="px-4 py-3">Modello</th>
                          <th className="px-4 py-3 text-center">Chiamate</th>
                          <th className="px-4 py-3 text-center">Token Input</th>
                          <th className="px-4 py-3 text-center">Token Output</th>
                          <th className="px-4 py-3 text-right">Costo totale</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stats.modelStats.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="text-center py-8 text-muted-foreground">Nessuna chiamata registrata.</td>
                          </tr>
                        ) : stats.modelStats.sort((a, b) => b.cost - a.cost).map(m => (
                          <tr key={m.model} className="border-b border-border hover:bg-secondary/40 transition">
                            <td className="px-4 py-3 font-mono text-foreground font-semibold text-[11px]" style={ddsMono}>{m.model}</td>
                            <td className="px-4 py-3 text-center text-foreground font-bold" style={ddsMono}>{m.calls}</td>
                            <td className="px-4 py-3 text-center text-muted-foreground" style={ddsMono}>{m.input.toLocaleString('it-IT')}</td>
                            <td className="px-4 py-3 text-center text-muted-foreground" style={ddsMono}>{m.output.toLocaleString('it-IT')}</td>
                            <td className="px-4 py-3 text-right font-bold text-primary" style={ddsMono}>€ {m.cost.toFixed(5)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
