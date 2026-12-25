import { useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Building2,
  CheckCircle2,
  Plus,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { formatDateTimeFr, formatFcfa } from '../../utils/format';
import {
  SAAS_STATUS_DESCRIPTIONS,
  SAAS_STATUS_LABELS,
  type SaasPaymentProviderId,
  type SaasQuotaCheckResult,
  type SaasQuotaMetric,
  type SaasSubscriptionStatus,
} from '../../shared/saasBilling';

interface SaasOrgPanelProps {
  portal: {
    organization?: {
      id: string;
      name: string;
      billingEmail?: string | null;
      country?: string;
    } | null;
    establishments?: Array<{
      id: string;
      name: string;
      city?: string;
      status: string;
    }>;
    effectiveSubscription?: {
      subscriptionId: string | null;
      effectiveStatus: SaasSubscriptionStatus;
      accessAllowed: boolean;
      daysRemaining: number | null;
      cancelAtPeriodEnd: boolean;
      gracePeriodEndsAt: string | null;
      planName: string | null;
    };
    quotaChecks?: Record<SaasQuotaMetric, SaasQuotaCheckResult>;
    notifications?: Array<{
      id: string;
      type: string;
      title: string;
      message: string;
      sentAt: string;
      readAt: string | null;
    }>;
    transactions?: Array<{
      id: string;
      invoiceId?: string | null;
      provider: string;
      providerReference?: string | null;
      paymentMethod: string;
      amountXof: number;
      status: string;
      failureReason?: string | null;
      verifiedServerSide: boolean;
      createdAt: string;
    }>;
    providers?: Array<{
      id: SaasPaymentProviderId;
      name: string;
      region: string;
      typicalFees: string;
      strengths: string;
      webhookHeader: string;
    }>;
  };
  canWrite: boolean;
  onRefresh: () => void;
}

const QUOTA_META: Array<{ key: SaasQuotaMetric; label: string }> = [
  { key: 'establishments', label: 'Établissements' },
  { key: 'rooms', label: 'Chambres' },
  { key: 'users', label: 'Utilisateurs actifs' },
  { key: 'tables', label: 'Tables' },
  { key: 'menuItems', label: 'Articles au menu' },
  { key: 'storageMb', label: 'Stockage (Mo)' },
];

export function SaasOrganizationPanel({ portal, canWrite, onRefresh }: SaasOrgPanelProps) {
  const { notify } = useToast();
  const [showAddModal, setShowAddModal] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [estForm, setEstForm] = useState({ name: '', city: 'Abidjan', phone: '', address: '' });
  const [cancelReason, setCancelReason] = useState('');
  const [cancelImmediate, setCancelImmediate] = useState(false);
  const [busy, setBusy] = useState(false);

  const eff = portal.effectiveSubscription;
  const status: SaasSubscriptionStatus = eff?.effectiveStatus || 'TRIAL';
  const isBlocked = eff ? !eff.accessAllowed : false;
  const isWarning = status === 'PAST_DUE' || status === 'GRACE_PERIOD' || Boolean(eff?.cancelAtPeriodEnd);

  const statusClasses = isBlocked
    ? 'border-[#C24B4B]/40 bg-[#C24B4B]/10 text-[#C24B4B]'
    : isWarning
      ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
      : 'border-[#2E8A73]/40 bg-[#2E8A73]/10 text-[#1F6F5C] dark:text-[#56C0A6]';

  const handleAddEstablishment = async () => {
    if (estForm.name.trim().length < 2) {
      notify('Nom d’établissement requis (min. 2 caractères).', 'error');
      return;
    }
    setBusy(true);
    try {
      await apiFetch('/api/restaurant/organization/establishments', {
        method: 'POST',
        body: JSON.stringify(estForm),
      });
      notify('Nouvel établissement rattaché à votre organisation.', 'success');
      setShowAddModal(false);
      setEstForm({ name: '', city: 'Abidjan', phone: '', address: '' });
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur création établissement.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelSubscription = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/restaurant/subscription/cancel', {
        method: 'POST',
        body: JSON.stringify({
          reason: cancelReason || 'Résiliation demandée depuis le portail client',
          immediate: cancelImmediate,
        }),
      });
      notify(cancelImmediate ? 'Abonnement résilié.' : 'Résiliation programmée en fin de période.', 'success');
      setShowCancelModal(false);
      setCancelReason('');
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur lors de la résiliation.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReactivate = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/restaurant/subscription/reactivate', {
        method: 'POST',
        body: JSON.stringify({ paymentMethod: 'WAVE' }),
      });
      notify('Demande de réactivation traitée.', 'success');
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur lors de la réactivation.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkNotifRead = async (id: string) => {
    try {
      await apiFetch(`/api/restaurant/subscription/notifications/${id}/read`, { method: 'POST' });
      onRefresh();
    } catch {
      // silent
    }
  };

  return (
    <div className="space-y-6 mt-6">
      {/* 7-State Lifecycle Status Banner */}
      <div className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-4 ${statusClasses}`}>
        <div className="flex items-start gap-3">
          {isBlocked || isWarning ? (
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
          ) : (
            <ShieldCheck className="w-5 h-5 shrink-0 mt-0.5" />
          )}
          <div>
            <p className="text-sm font-bold">
              Cycle de vie : {SAAS_STATUS_LABELS[status]}
              {eff?.daysRemaining !== null && eff?.daysRemaining !== undefined && eff.accessAllowed
                ? ` · ${eff.daysRemaining} jour${eff.daysRemaining > 1 ? 's' : ''} restant${eff.daysRemaining > 1 ? 's' : ''}`
                : ''}
            </p>
            <p className="text-xs opacity-90 mt-0.5">
              {eff?.cancelAtPeriodEnd
                ? 'Résiliation programmée à la fin de la période en cours.'
                : SAAS_STATUS_DESCRIPTIONS[status]}
            </p>
          </div>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-2">
            {(isBlocked || eff?.cancelAtPeriodEnd) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleReactivate()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1F6F5C] text-white text-xs font-semibold hover:bg-[#18594A] cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Réactiver
              </button>
            )}
            {!isBlocked && !eff?.cancelAtPeriodEnd && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowCancelModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-current text-xs font-semibold hover:opacity-80 cursor-pointer disabled:opacity-60"
              >
                <XCircle className="w-3.5 h-3.5" />
                Résilier
              </button>
            )}
          </div>
        )}
      </div>

      {/* Quotas Overview */}
      {portal.quotaChecks && (
        <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-[var(--rm-ink)]">
                Quotas de l’organisation {portal.organization?.name ? `— ${portal.organization.name}` : ''}
              </h3>
              <p className="text-xs text-[var(--rm-ink-muted)]">
                Consommation consolidée sur l’ensemble des établissements rattachés à votre abonnement.
              </p>
            </div>
            {canWrite && (
              <button
                type="button"
                onClick={() => setShowAddModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1F6F5C] text-white text-xs font-semibold hover:bg-[#18594A] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Ajouter un établissement
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {QUOTA_META.map(({ key, label }) => {
              const q = portal.quotaChecks![key];
              const pct = Math.min(100, q.percentUsed);
              const danger = pct >= 90;
              return (
                <div key={key} className="rounded-xl border border-[var(--rm-border)] p-3 bg-[var(--rm-surface-muted)]/30">
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="font-semibold text-[var(--rm-ink)]">{label}</span>
                    <span className={`font-bold ${danger ? 'text-[#C24B4B]' : 'text-[var(--rm-ink-muted)]'}`}>
                      {q.current} / {q.limit}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[var(--rm-border)] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${danger ? 'bg-[#C24B4B]' : 'bg-[#2E8A73]'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Establishments under same org */}
          {portal.establishments && portal.establishments.length > 0 && (
            <div className="pt-2 border-t border-[var(--rm-border)]">
              <p className="text-xs font-bold text-[var(--rm-ink-muted)] uppercase tracking-wider mb-2">
                Établissements couverts ({portal.establishments.length})
              </p>
              <div className="flex flex-wrap gap-2">
                {portal.establishments.map((est) => (
                  <div
                    key={est.id}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-muted)]/40 text-xs"
                  >
                    <Building2 className="w-3.5 h-3.5 text-[#1F6F5C] dark:text-[#56C0A6]" />
                    <span className="font-semibold text-[var(--rm-ink)]">{est.name}</span>
                    <span className="text-[var(--rm-ink-muted)]">{est.city || ''}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Notifications & Transactions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#1F6F5C] dark:text-[#56C0A6]" />
            <h3 className="text-sm font-bold text-[var(--rm-ink)]">Notifications d’échéance</h3>
          </div>
          {!portal.notifications || portal.notifications.length === 0 ? (
            <p className="text-xs text-[var(--rm-ink-muted)]">Aucune alerte récente.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {portal.notifications.slice(0, 8).map((n) => (
                <div
                  key={n.id}
                  className={`rounded-xl border p-3 text-xs ${
                    n.readAt
                      ? 'border-[var(--rm-border)] opacity-75'
                      : 'border-[#2E8A73]/40 bg-[#2E8A73]/5'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-bold text-[var(--rm-ink)]">{n.title}</p>
                    {!n.readAt && (
                      <button
                        type="button"
                        onClick={() => void handleMarkNotifRead(n.id)}
                        className="text-[10px] font-semibold text-[#1F6F5C] dark:text-[#56C0A6] hover:underline cursor-pointer shrink-0"
                      >
                        Marquer lu
                      </button>
                    )}
                  </div>
                  <p className="text-[var(--rm-ink-muted)] mt-0.5">{n.message}</p>
                  <p className="text-[10px] text-[var(--rm-ink-muted)] mt-1">{formatDateTimeFr(n.sentAt)}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 space-y-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#2E8A73] dark:text-[#56C0A6]" />
            <h3 className="text-sm font-bold text-[var(--rm-ink)]">Transactions vérifiées</h3>
          </div>
          {!portal.transactions || portal.transactions.length === 0 ? (
            <p className="text-xs text-[var(--rm-ink-muted)]">Aucune transaction enregistrée.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {portal.transactions.slice(0, 10).map((tx) => (
                <div key={tx.id} className="rounded-xl border border-[var(--rm-border)] p-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-semibold text-[var(--rm-ink)]">
                      {tx.provider} · {tx.paymentMethod}
                    </p>
                    <p className="text-[var(--rm-ink-muted)]">
                      {formatDateTimeFr(tx.createdAt)} {tx.verifiedServerSide ? '· Vérifié serveur' : '· En attente'}
                    </p>
                    {tx.failureReason && (
                      <p className="text-[#C24B4B] mt-0.5">{tx.failureReason}</p>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-bold text-[var(--rm-ink)]">{formatFcfa(tx.amountXof)}</p>
                    <p className={`text-[10px] font-bold ${tx.status === 'VERIFIED' ? 'text-[#2E8A73]' : tx.status === 'FAILED' ? 'text-[#C24B4B]' : 'text-amber-600'}`}>
                      {tx.status}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* West Africa Providers Info */}
      {portal.providers && portal.providers.length > 0 && (
        <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 space-y-3">
          <h3 className="text-sm font-bold text-[var(--rm-ink)]">
            Moyens de paiement Afrique de l’Ouest & Côte d’Ivoire
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {portal.providers.filter((p) => p.id !== 'UNIVERSAL_API').map((p) => (
              <div key={p.id} className="rounded-xl border border-[var(--rm-border)] p-3 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[var(--rm-ink)]">{p.name}</span>
                  <span className="text-[10px] text-[#1F6F5C] dark:text-[#56C0A6] font-semibold">{p.typicalFees}</span>
                </div>
                <p className="text-[var(--rm-ink-muted)]">{p.strengths}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modal: Add Establishment */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[var(--rm-ink)]">Ajouter un établissement</h3>
              <button type="button" onClick={() => setShowAddModal(false)} className="text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--rm-ink-muted)]">
              Le nouvel établissement partagera l’abonnement et les quotas de votre organisation.
            </p>
            <div className="space-y-3 text-xs">
              <input
                type="text"
                placeholder="Nom de l’établissement *"
                value={estForm.name}
                onChange={(e) => setEstForm((f) => ({ ...f, name: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
              />
              <input
                type="text"
                placeholder="Ville (ex: Abidjan)"
                value={estForm.city}
                onChange={(e) => setEstForm((f) => ({ ...f, city: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
              />
              <input
                type="text"
                placeholder="Téléphone"
                value={estForm.phone}
                onChange={(e) => setEstForm((f) => ({ ...f, phone: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
              />
              <input
                type="text"
                placeholder="Adresse"
                value={estForm.address}
                onChange={(e) => setEstForm((f) => ({ ...f, address: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowAddModal(false)} className="px-4 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer">
                Annuler
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAddEstablishment()}
                className="px-4 py-2 rounded-lg bg-[#1F6F5C] text-white text-xs font-semibold hover:bg-[#18594A] cursor-pointer disabled:opacity-60"
              >
                {busy ? 'Création...' : 'Créer'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Cancel Subscription */}
      {showCancelModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[var(--rm-ink)]">Résilier l’abonnement</h3>
              <button type="button" onClick={() => setShowCancelModal(false)} className="text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              rows={3}
              placeholder="Motif de la résiliation (optionnel)"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs text-[var(--rm-ink)]"
            />
            <label className="flex items-center gap-2 text-xs text-[var(--rm-ink)] cursor-pointer">
              <input
                type="checkbox"
                checked={cancelImmediate}
                onChange={(e) => setCancelImmediate(e.target.checked)}
              />
              Résilier immédiatement (sinon à la fin de la période payée)
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowCancelModal(false)} className="px-4 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer">
                Retour
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCancelSubscription()}
                className="px-4 py-2 rounded-lg bg-[#C24B4B] text-white text-xs font-semibold hover:opacity-90 cursor-pointer disabled:opacity-60"
              >
                {busy ? 'Traitement...' : 'Confirmer la résiliation'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
