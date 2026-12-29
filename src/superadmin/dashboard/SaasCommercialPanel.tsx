import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Ban,
  Building2,
  CheckCircle2,
  Play,
  RefreshCw,
  Search,
  TrendingUp,
} from 'lucide-react';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { formatDateFr, formatDateTimeFr, formatFcfa } from '../../utils/format';
import {
  SAAS_STATUS_LABELS,
  SAAS_SUBSCRIPTION_STATUSES,
  type SaasSubscriptionStatus,
} from '../../shared/saasBilling';

interface SaasDashboardPayload {
  kpis: {
    mrrXof: number;
    arrXof: number;
    totalSubscribers: number;
    organizationsCount: number;
    activeSubscribers: number;
    trialSubscribers: number;
    expiringSoonCount: number;
    conversionRate: number;
    churnRate: number;
    collectedRevenueXof: number;
    pendingRevenueXof: number;
    failedRevenueXof: number;
  };
  statusBreakdown: Record<SaasSubscriptionStatus, number>;
  planBreakdown: Array<{ planCode: string; planName: string; count: number; mrrXof: number }>;
  recentTransactions: Array<{
    id: string;
    invoiceId?: string | null;
    provider: string;
    paymentMethod: string;
    amountXof: number;
    status: string;
    restaurantName?: string | null;
    createdAt: string;
  }>;
  recentWebhookEvents: Array<{
    id: string;
    provider: string;
    targetType: string;
    status: string;
    amountXof: number | null;
    errorMessage?: string | null;
    createdAt: string;
  }>;
}

interface SubscriberRow {
  id: string;
  restaurantId: string;
  restaurantName: string;
  organizationName?: string | null;
  planName: string;
  billingCycle: string;
  status: SaasSubscriptionStatus;
  currentPeriodEnd: string | null;
  maxEstablishments: number;
  maxRooms: number;
  maxUsers: number;
  usage: {
    establishmentsCount: number;
    roomsCount: number;
    usersCount: number;
  };
}

export function SaasCommercialPanel() {
  const { notify } = useToast();
  const [dashboard, setDashboard] = useState<SaasDashboardPayload | null>(null);
  const [subscribers, setSubscribers] = useState<SubscriberRow[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [runningCron, setRunningCron] = useState(false);
  const [txStatusFilter, setTxStatusFilter] = useState('');
  const [txProviderFilter, setTxProviderFilter] = useState('');
  const [filteredTransactions, setFilteredTransactions] = useState<SaasDashboardPayload['recentTransactions'] | null>(null);
  const [allWebhooks, setAllWebhooks] = useState<SaasDashboardPayload['recentWebhookEvents'] | null>(null);
  const [loadingTx, setLoadingTx] = useState(false);
  const [loadingWebhooks, setLoadingWebhooks] = useState(false);

  const load = useCallback(async () => {
    try {
      const [dash, subs] = await Promise.all([
        apiFetch<SaasDashboardPayload>('/api/superadmin/saas/dashboard'),
        apiFetch<{ subscribers: SubscriberRow[] }>(
          `/api/superadmin/saas/subscribers?status=${encodeURIComponent(statusFilter)}&search=${encodeURIComponent(search)}`,
        ),
      ]);
      setDashboard(dash);
      setSubscribers(subs.subscribers || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur chargement commercial SaaS.', 'error');
    }
  }, [notify, statusFilter, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadTransactions = useCallback(async (status: string, provider: string) => {
    setLoadingTx(true);
    try {
      const qs = new URLSearchParams();
      if (status) qs.set('status', status);
      if (provider) qs.set('provider', provider);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      const res = await apiFetch<{ transactions: SaasDashboardPayload['recentTransactions'] }>(
        `/api/superadmin/saas/transactions${suffix}`,
      );
      setFilteredTransactions(res.transactions || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur chargement transactions.', 'error');
    } finally {
      setLoadingTx(false);
    }
  }, [notify]);

  const loadAllWebhooks = useCallback(async () => {
    setLoadingWebhooks(true);
    try {
      const res = await apiFetch<{ events: SaasDashboardPayload['recentWebhookEvents'] }>(
        '/api/superadmin/saas/webhook-events',
      );
      setAllWebhooks(res.events || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur chargement webhooks.', 'error');
    } finally {
      setLoadingWebhooks(false);
    }
  }, [notify]);

  useEffect(() => {
    if (txStatusFilter || txProviderFilter) {
      void loadTransactions(txStatusFilter, txProviderFilter);
    } else {
      setFilteredTransactions(null);
    }
  }, [txStatusFilter, txProviderFilter, loadTransactions]);

  const handleTransition = async (subId: string, action: 'suspend' | 'reactivate' | 'cancel' | 'expire') => {
    setBusyId(subId);
    try {
      await apiFetch(`/api/superadmin/saas/subscriptions/${subId}/${action}`, {
        method: 'POST',
        body: JSON.stringify({ reason: `Action administrative : ${action}` }),
      });
      notify(`Abonnement mis à jour (${action}).`, 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur transition abonnement.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleRunLifecycle = async () => {
    setRunningCron(true);
    try {
      const res = await apiFetch<{
        pastDueCount: number;
        graceCount: number;
        expiredCount: number;
        notificationsCreated: number;
      }>('/api/superadmin/saas/notifications/run', { method: 'POST' });
      notify(
        `Cycle exécuté : ${res.notificationsCreated} alerte(s), ${res.pastDueCount + res.graceCount} grâce/retard, ${res.expiredCount} expiré(s).`,
        'success',
      );
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur cycle de vie.', 'error');
    } finally {
      setRunningCron(false);
    }
  };

  if (!dashboard) return null;

  return (
    <div className="space-y-6 mt-6">
      {/* Header + Action */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[var(--rm-ink)] flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-[#1F6F5C] dark:text-[#56C0A6]" />
            Commercialisation SaaS & Cycle de vie
          </h2>
          <p className="text-xs text-[var(--rm-ink-muted)]">
            Pilotage MRR/ARR, conversion des essais, administration des abonnés multi-établissements et webhooks de paiement.
          </p>
        </div>
        <button
          type="button"
          disabled={runningCron}
          onClick={() => void handleRunLifecycle()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1F6F5C] text-white text-xs font-semibold hover:bg-[#18594A] cursor-pointer disabled:opacity-60"
        >
          <Play className="w-3.5 h-3.5" />
          {runningCron ? 'Exécution...' : 'Exécuter cycle de vie & alertes'}
        </button>
      </div>

      {/* Commercial KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'MRR', value: formatFcfa(dashboard.kpis.mrrXof), sub: `ARR : ${formatFcfa(dashboard.kpis.arrXof)}` },
          { label: 'Conversion essai → payant', value: `${dashboard.kpis.conversionRate} %`, sub: `Churn : ${dashboard.kpis.churnRate} %` },
          { label: 'Organisations & Abonnés', value: `${dashboard.kpis.organizationsCount} / ${dashboard.kpis.totalSubscribers}`, sub: `Échéances ≤ 7j : ${dashboard.kpis.expiringSoonCount}` },
          { label: 'CA Encaissé', value: formatFcfa(dashboard.kpis.collectedRevenueXof), sub: `En attente : ${formatFcfa(dashboard.kpis.pendingRevenueXof)} · Échecs : ${formatFcfa(dashboard.kpis.failedRevenueXof)}` },
        ].map((k) => (
          <div key={k.label} className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--rm-ink-muted)]">{k.label}</p>
            <p className="text-xl font-bold text-[var(--rm-ink)] mt-1">{k.value}</p>
            <p className="text-[11px] text-[var(--rm-ink-muted)] mt-1">{k.sub}</p>
          </div>
        ))}
      </div>

      {/* 7-State Breakdown */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
        {SAAS_SUBSCRIPTION_STATUSES.map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(statusFilter === st ? 'ALL' : st)}
            className={`rounded-xl border p-2.5 text-left transition-colors cursor-pointer ${
              statusFilter === st
                ? 'border-[#1F6F5C] bg-[#1F6F5C]/10'
                : 'border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[var(--rm-border-input)]'
            }`}
          >
            <p className="text-[10px] font-semibold text-[var(--rm-ink-muted)] truncate">{SAAS_STATUS_LABELS[st]}</p>
            <p className="text-lg font-bold text-[var(--rm-ink)]">{dashboard.statusBreakdown[st] || 0}</p>
          </button>
        ))}
      </div>

      {/* Subscribers Admin Table */}
      <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-[var(--rm-ink)] flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#1F6F5C] dark:text-[#56C0A6]" />
            Administration des abonnés ({subscribers.length})
          </h3>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--rm-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Rechercher organisation / établissement..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8 pr-3 py-1.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs text-[var(--rm-ink)] w-64"
            />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[var(--rm-ink-muted)] border-b border-[var(--rm-border)]">
                <th className="py-2 pr-3">Organisation / Site</th>
                <th className="py-2 pr-3">Formule</th>
                <th className="py-2 pr-3">Statut</th>
                <th className="py-2 pr-3">Quotas (Sites/Ch./Util.)</th>
                <th className="py-2 pr-3">Échéance</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {subscribers.map((s) => (
                <tr key={s.id} className="border-b border-[var(--rm-border)]/60">
                  <td className="py-2.5 pr-3">
                    <p className="font-semibold text-[var(--rm-ink)]">{s.organizationName || s.restaurantName}</p>
                    <p className="text-[11px] text-[var(--rm-ink-muted)]">{s.restaurantName}</p>
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className="font-semibold text-[var(--rm-ink)]">{s.planName}</span>
                    <span className="text-[var(--rm-ink-muted)]"> · {s.billingCycle === 'YEARLY' ? 'Annuel' : 'Mensuel'}</span>
                  </td>
                  <td className="py-2.5 pr-3 font-semibold">{SAAS_STATUS_LABELS[s.status] || s.status}</td>
                  <td className="py-2.5 pr-3 text-[var(--rm-ink-muted)]">
                    {s.usage.establishmentsCount}/{s.maxEstablishments} · {s.usage.roomsCount}/{s.maxRooms} · {s.usage.usersCount}/{s.maxUsers}
                  </td>
                  <td className="py-2.5 pr-3 text-[var(--rm-ink-muted)]">
                    {s.currentPeriodEnd ? formatDateFr(s.currentPeriodEnd) : '—'}
                  </td>
                  <td className="py-2.5 text-right whitespace-nowrap space-x-2">
                    {s.status !== 'ACTIVE' && (
                      <button
                        type="button"
                        disabled={busyId === s.id}
                        onClick={() => void handleTransition(s.id, 'reactivate')}
                        className="inline-flex items-center gap-1 text-[#2E8A73] dark:text-[#56C0A6] font-semibold hover:underline cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" /> Réactiver
                      </button>
                    )}
                    {s.status !== 'SUSPENDED' && (
                      <button
                        type="button"
                        disabled={busyId === s.id}
                        onClick={() => void handleTransition(s.id, 'suspend')}
                        className="inline-flex items-center gap-1 text-[#C24B4B] font-semibold hover:underline cursor-pointer"
                      >
                        <Ban className="w-3 h-3" /> Suspendre
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recent Payment Transactions & Webhooks */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[var(--rm-ink)] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#2E8A73] dark:text-[#56C0A6]" />
              Transactions SaaS
            </h3>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <select
                aria-label="Filtrer par statut transaction"
                value={txStatusFilter}
                onChange={(e) => setTxStatusFilter(e.target.value)}
                className="px-2 py-1 rounded-md border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
              >
                <option value="">Tous statuts</option>
                <option value="SUCCEEDED">SUCCEEDED</option>
                <option value="PAID">PAID</option>
                <option value="PENDING">PENDING</option>
                <option value="FAILED">FAILED</option>
              </select>
              <select
                aria-label="Filtrer par fournisseur transaction"
                value={txProviderFilter}
                onChange={(e) => setTxProviderFilter(e.target.value)}
                className="px-2 py-1 rounded-md border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
              >
                <option value="">Tous fournisseurs</option>
                <option value="WAVE">WAVE</option>
                <option value="ORANGE_MONEY">ORANGE_MONEY</option>
                <option value="MTN_MOMO">MTN_MOMO</option>
                <option value="CARD">CARD</option>
                <option value="UNIVERSAL_API">UNIVERSAL_API</option>
                <option value="SANDBOX">SANDBOX</option>
              </select>
              <button
                type="button"
                disabled={loadingTx}
                onClick={() => void loadTransactions(txStatusFilter, txProviderFilter)}
                title="Actualiser toutes les transactions"
                className="p-1.5 rounded-md border border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingTx ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>
          <div className="space-y-2 max-h-60 overflow-y-auto text-xs">
            {(() => {
              const txList = filteredTransactions ?? dashboard.recentTransactions;
              if (txList.length === 0) {
                return <p className="text-[var(--rm-ink-muted)]">Aucune transaction.</p>;
              }
              return txList.map((tx) => (
                <div key={tx.id} className="flex items-center justify-between border-b border-[var(--rm-border)]/60 pb-2">
                  <div>
                    <p className="font-semibold text-[var(--rm-ink)]">{tx.restaurantName || 'Organisation'} · {tx.provider}</p>
                    <p className="text-[10px] text-[var(--rm-ink-muted)]">{formatDateTimeFr(tx.createdAt)}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-bold text-[var(--rm-ink)]">{formatFcfa(tx.amountXof)}</p>
                    <p className="text-[10px] font-semibold text-[var(--rm-ink-muted)]">{tx.status}</p>
                  </div>
                </div>
              ));
            })()}
          </div>
        </div>
        <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[var(--rm-ink)] flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#1F6F5C] dark:text-[#56C0A6]" />
              Journal des webhooks signés
            </h3>
            <button
              type="button"
              disabled={loadingWebhooks}
              onClick={() => void loadAllWebhooks()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--rm-border)] text-[11px] font-semibold text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${loadingWebhooks ? 'animate-spin' : ''}`} />
              <span>{allWebhooks ? 'Actualiser' : 'Voir tout'}</span>
            </button>
          </div>
          <div className="space-y-2 max-h-60 overflow-y-auto text-xs">
            {(() => {
              const evList = allWebhooks ?? dashboard.recentWebhookEvents;
              if (evList.length === 0) {
                return <p className="text-[var(--rm-ink-muted)]">Aucun webhook reçu.</p>;
              }
              return evList.map((ev) => (
                <div key={ev.id} className="flex items-center justify-between border-b border-[var(--rm-border)]/60 pb-2">
                  <div>
                    <p className="font-semibold text-[var(--rm-ink)]">{ev.provider} · {ev.targetType}</p>
                    <p className="text-[10px] text-[var(--rm-ink-muted)]">{formatDateTimeFr(ev.createdAt)}</p>
                    {ev.errorMessage && <p className="text-[10px] text-[#C24B4B]">{ev.errorMessage}</p>}
                  </div>
                  <span className="font-bold text-[10px] text-[var(--rm-ink-muted)]">{ev.status}</span>
                </div>
              ));
            })()}
          </div>
        </div>
      </div>
    </div>
  );
}
