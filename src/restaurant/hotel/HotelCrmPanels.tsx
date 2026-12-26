import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BellRing,
  Building2,
  CheckCircle2,
  Megaphone,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { formatFcfa } from '../../utils/format';
import {
  HOTEL_CAMPAIGN_SEGMENT_LABELS,
  HOTEL_COMPLAINT_CATEGORY_LABELS,
  HOTEL_COMPLAINT_SEVERITY_LABELS,
  HOTEL_COMPLAINT_STATUS_LABELS,
  HOTEL_CONTRACT_STATUS_LABELS,
  HOTEL_GUEST_ACCESS_TYPE_LABELS,
  HOTEL_LOYALTY_TIER_LABELS,
  HOTEL_LOYALTY_TX_LABELS,
  HOTEL_MESSAGE_EVENT_LABELS,
  HOTEL_STAY_STATUS_LABELS,
  type HotelCampaignSegment,
  type HotelCompanyDetail360,
  type HotelComplaintCategory,
  type HotelComplaintSeverity,
  type HotelComplaintStatus,
  type HotelContractStatus,
  type HotelCrmAutomationRule,
  type HotelCrmCampaign,
  type HotelGuest,
  type HotelGuestAccessLog,
  type HotelGuestComplaint,
  type HotelLoyaltyTransaction,
  type HotelMessageChannel,
  type HotelMessageEventType,
  type HotelMessageLog,
  type HotelNegotiatedRate,
  type HotelRoomType,
} from '../../shared/hotel';

// =========================================================================
// 1. MODALE DÉTAIL ENTREPRISE 360° & CONTRATS NÉGOCIÉS
// =========================================================================

export function CompanyDetailModal({
  companyId,
  roomTypes,
  canManage,
  onClose,
  onChanged,
}: {
  companyId: string;
  roomTypes: HotelRoomType[];
  canManage: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { notify } = useToast();
  const [detail, setDetail] = useState<HotelCompanyDetail360 | null>(null);
  const [loading, setLoading] = useState(true);
  const [showContractForm, setShowContractForm] = useState(false);
  const [contractForm, setContractForm] = useState({
    reference: '',
    title: '',
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10),
    discountPercent: 10,
    creditLimitXof: 500000,
    paymentTermsDays: 30,
    status: 'ACTIVE' as HotelContractStatus,
    notes: '',
    negotiatedRates: [] as HotelNegotiatedRate[],
  });
  const [confirmDeleteContractId, setConfirmDeleteContractId] = useState<string | null>(null);
  const [deletingContract, setDeletingContract] = useState(false);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiFetch<{ detail: HotelCompanyDetail360 }>(
        `/api/restaurant/hotel/companies/${companyId}/detail`,
      );
      setDetail(res.detail);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur chargement entreprise.', 'error');
    } finally {
      setLoading(false);
    }
  }, [companyId, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const addRateLine = () => {
    const firstType = roomTypes[0];
    if (!firstType) return;
    setContractForm((p) => ({
      ...p,
      negotiatedRates: [
        ...p.negotiatedRates,
        { roomTypeId: firstType.id, negotiatedRateXof: Math.round(firstType.baseRateXof * 0.9), minNights: 1 },
      ],
    }));
  };

  const handleSaveContract = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/restaurant/hotel/companies/${companyId}/contracts`, {
        method: 'POST',
        body: JSON.stringify(contractForm),
      });
      notify('Contrat entreprise enregistré.', 'success');
      setShowContractForm(false);
      setContractForm((p) => ({ ...p, reference: '', title: '', notes: '', negotiatedRates: [] }));
      await load();
      onChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur création contrat.', 'error');
    }
  };

  const handleDeleteContract = async () => {
    if (!confirmDeleteContractId) return;
    setDeletingContract(true);
    try {
      await apiFetch(
        `/api/restaurant/hotel/companies/${companyId}/contracts/${confirmDeleteContractId}`,
        { method: 'DELETE' },
      );
      notify('Contrat supprimé.', 'success');
      setConfirmDeleteContractId(null);
      await load();
      onChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur suppression contrat.', 'error');
    } finally {
      setDeletingContract(false);
    }
  };

  const comp = detail?.company;
  const creditRatio =
    comp && comp.creditLimitXof > 0
      ? Math.min(100, Math.round(((comp.outstandingBalanceXof || 0) / comp.creditLimitXof) * 100))
      : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-5">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] shadow-2xl">
        <div className="flex items-start justify-between border-b border-[var(--rm-border)] px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--rm-ink)]">
              <Building2 className="h-5 w-5 text-[#2E8A73]" />
              {comp?.name || 'Compte entreprise'}
            </h2>
            {comp && (
              <p className="mt-0.5 text-xs text-[var(--rm-ink-muted)]">
                Contact : {comp.contactName || '—'} · {comp.phone || '—'} · {comp.email || '—'}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[var(--rm-border)] p-2 text-[var(--rm-ink-muted)] hover:bg-[var(--rm-surface-soft)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {loading || !detail || !comp ? (
            <div className="py-10 text-center text-sm text-[var(--rm-ink-muted)]">
              <RefreshCw className="mx-auto mb-2 h-5 w-5 animate-spin" />
              Chargement…
            </div>
          ) : (
            <>
              {/* Credit utilization */}
              <div
                className={`rounded-xl border p-4 ${
                  comp.creditExceeded
                    ? 'border-rose-300 bg-rose-50'
                    : 'border-[var(--rm-border)] bg-[var(--rm-surface-muted)]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[var(--rm-ink)]">
                    Encours crédit : {formatFcfa(comp.outstandingBalanceXof || 0)}
                    {comp.creditLimitXof > 0 ? ` / ${formatFcfa(comp.creditLimitXof)}` : ' (sans plafond)'}
                  </span>
                  <span className="text-[var(--rm-ink-muted)]">
                    Total facturé : {formatFcfa(comp.totalBilledXof || 0)} · Remise : {comp.discountPercent}% · Délai : {comp.paymentTermsDays ?? 30} j
                  </span>
                </div>
                {comp.creditLimitXof > 0 && (
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white">
                    <div
                      className={`h-full rounded-full ${comp.creditExceeded ? 'bg-rose-600' : 'bg-[#2E8A73]'}`}
                      style={{ width: `${creditRatio}%` }}
                    />
                  </div>
                )}
                {comp.creditExceeded && (
                  <p className="mt-2 flex items-center gap-1 text-xs font-semibold text-rose-700">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Plafond dépassé — les nouvelles réservations à crédit requièrent une dérogation manager.
                  </p>
                )}
              </div>

              {/* Contracts */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[var(--rm-ink)]">
                    Contrats & tarifs négociés ({detail.contracts.length})
                  </h3>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => setShowContractForm((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#2E8A73] px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Nouveau contrat
                    </button>
                  )}
                </div>

                {showContractForm && (
                  <form
                    onSubmit={handleSaveContract}
                    className="mb-3 space-y-3 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-4 text-xs"
                  >
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        required
                        value={contractForm.reference}
                        onChange={(e) => setContractForm((p) => ({ ...p, reference: e.target.value }))}
                        placeholder="Référence (ex: CTR-2026-01)"
                        className="rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] px-2.5 py-2"
                      />
                      <input
                        required
                        value={contractForm.title}
                        onChange={(e) => setContractForm((p) => ({ ...p, title: e.target.value }))}
                        placeholder="Intitulé du contrat"
                        className="rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] px-2.5 py-2"
                      />
                      <input
                        type="date"
                        required
                        value={contractForm.startDate}
                        onChange={(e) => setContractForm((p) => ({ ...p, startDate: e.target.value }))}
                        className="rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] px-2.5 py-2"
                      />
                      <input
                        type="date"
                        required
                        value={contractForm.endDate}
                        onChange={(e) => setContractForm((p) => ({ ...p, endDate: e.target.value }))}
                        className="rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] px-2.5 py-2"
                      />
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={contractForm.discountPercent}
                        onChange={(e) =>
                          setContractForm((p) => ({ ...p, discountPercent: Number(e.target.value || 0) }))
                        }
                        placeholder="Remise %"
                        className="rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] px-2.5 py-2"
                      />
                      <input
                        type="number"
                        min={0}
                        value={contractForm.creditLimitXof}
                        onChange={(e) =>
                          setContractForm((p) => ({ ...p, creditLimitXof: Number(e.target.value || 0) }))
                        }
                        placeholder="Plafond crédit FCFA"
                        className="rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] px-2.5 py-2"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-medium">Tarifs nuitées négociés par type de chambre</span>
                        {roomTypes.length > 0 && (
                          <button
                            type="button"
                            onClick={addRateLine}
                            className="text-xs font-semibold text-[#2E8A73] hover:underline"
                          >
                            + Ajouter un tarif
                          </button>
                        )}
                      </div>
                      {contractForm.negotiatedRates.map((nr, idx) => (
                        <div key={idx} className="flex flex-wrap items-center gap-2">
                          <select
                            value={nr.roomTypeId}
                            onChange={(e) =>
                              setContractForm((p) => ({
                                ...p,
                                negotiatedRates: p.negotiatedRates.map((item, i) =>
                                  i === idx ? { ...item, roomTypeId: e.target.value } : item,
                                ),
                              }))
                            }
                            className="flex-1 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] px-2 py-1.5"
                          >
                            {roomTypes.map((rt) => (
                              <option key={rt.id} value={rt.id}>
                                {rt.name} ({formatFcfa(rt.baseRateXof)})
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            min={0}
                            value={nr.negotiatedRateXof}
                            onChange={(e) =>
                              setContractForm((p) => ({
                                ...p,
                                negotiatedRates: p.negotiatedRates.map((item, i) =>
                                  i === idx ? { ...item, negotiatedRateXof: Number(e.target.value || 0) } : item,
                                ),
                              }))
                            }
                            className="w-32 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] px-2 py-1.5"
                            placeholder="FCFA/nuit"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setContractForm((p) => ({
                                ...p,
                                negotiatedRates: p.negotiatedRates.filter((_, i) => i !== idx),
                              }))
                            }
                            className="text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowContractForm(false)}
                        className="rounded-lg border border-[var(--rm-border)] px-3 py-1.5"
                      >
                        Annuler
                      </button>
                      <button
                        type="submit"
                        className="rounded-lg bg-[#2E8A73] px-3 py-1.5 font-semibold text-white"
                      >
                        Enregistrer
                      </button>
                    </div>
                  </form>
                )}

                {detail.contracts.length === 0 ? (
                  <p className="rounded-xl border border-[var(--rm-border)] p-4 text-center text-xs text-[var(--rm-ink-muted)]">
                    Aucun contrat enregistré.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {detail.contracts.map((ct) => (
                      <div key={ct.id} className="rounded-xl border border-[var(--rm-border)] p-3 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-semibold text-[var(--rm-ink)]">
                              {ct.reference} — {ct.title}
                              <span className="ml-2 rounded-full bg-[#E8F5F1] px-2 py-0.5 text-[10px] font-semibold text-[#1E6655]">
                                {HOTEL_CONTRACT_STATUS_LABELS[ct.status]}
                              </span>
                            </p>
                            <p className="mt-0.5 text-[11px] text-[var(--rm-ink-muted)]">
                              {ct.startDate} → {ct.endDate} · Remise : {ct.discountPercent}% · Plafond :{' '}
                              {formatFcfa(ct.creditLimitXof)}
                            </p>
                            {ct.negotiatedRates.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {ct.negotiatedRates.map((nr, i) => (
                                  <span
                                    key={i}
                                    className="rounded-lg bg-[var(--rm-surface-muted)] px-2 py-0.5 text-[11px]"
                                  >
                                    {nr.roomTypeName || nr.roomTypeId} :{' '}
                                    <strong>{formatFcfa(nr.negotiatedRateXof)}</strong>/nuit
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteContractId(ct.id)}
                              aria-label="Supprimer ce contrat"
                              className="rounded-lg p-1 text-rose-600 hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Linked guests & stays */}
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-[var(--rm-border)] p-4">
                  <h4 className="text-sm font-semibold text-[var(--rm-ink)]">
                    Collaborateurs rattachés ({detail.guests.length})
                  </h4>
                  <div className="mt-2 space-y-1.5 text-xs">
                    {detail.guests.length === 0 ? (
                      <p className="text-[var(--rm-ink-muted)]">Aucun client lié.</p>
                    ) : (
                      detail.guests.map((g) => (
                        <div key={g.id} className="flex justify-between rounded-lg bg-[var(--rm-surface-muted)] px-2.5 py-1.5">
                          <span className="font-medium">{g.fullName}</span>
                          <span className="text-[var(--rm-ink-muted)]">{g.phone || g.email || '—'}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
                <div className="rounded-xl border border-[var(--rm-border)] p-4">
                  <h4 className="text-sm font-semibold text-[var(--rm-ink)]">
                    Séjours facturés ({detail.stays.length})
                  </h4>
                  <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto text-xs">
                    {detail.stays.length === 0 ? (
                      <p className="text-[var(--rm-ink-muted)]">Aucun séjour lié.</p>
                    ) : (
                      detail.stays.map((s) => (
                        <div key={s.id} className="flex justify-between rounded-lg bg-[var(--rm-surface-muted)] px-2.5 py-1.5">
                          <div>
                            <p className="font-semibold">{s.reference} · {s.guestName}</p>
                            <p className="text-[11px] text-[var(--rm-ink-muted)]">
                              {s.checkInDate} · {HOTEL_STAY_STATUS_LABELS[s.status]}
                            </p>
                          </div>
                          <span className="font-semibold">{formatFcfa(s.balanceDueXof)}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmDeleteContractId)}
        title="Supprimer ce contrat entreprise ?"
        description="Le contrat et ses tarifs négociés associés seront définitivement retirés."
        confirmLabel="Supprimer"
        busy={deletingContract}
        onCancel={() => setConfirmDeleteContractId(null)}
        onConfirm={() => void handleDeleteContract()}
      />
    </div>
  );
}

// =========================================================================
// 2. PANNEAU RÉCLAMATIONS
// =========================================================================

export function ComplaintsPanel({
  guests,
  canWrite,
  onChanged,
}: {
  guests: HotelGuest[];
  canWrite: boolean;
  onChanged: () => void;
}) {
  const { notify } = useToast();
  const [complaints, setComplaints] = useState<HotelGuestComplaint[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [openForm, setOpenForm] = useState(false);
  const [form, setForm] = useState({
    guestId: '',
    category: 'SERVICE' as HotelComplaintCategory,
    severity: 'MEDIUM' as HotelComplaintSeverity,
    subject: '',
    description: '',
    compensationXof: 0,
  });

  const load = useCallback(async () => {
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const res = await apiFetch<{ complaints: HotelGuestComplaint[] }>(
        `/api/restaurant/hotel/crm/complaints${qs}`,
      );
      setComplaints(res.complaints || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur chargement réclamations.', 'error');
    }
  }, [statusFilter, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/hotel/crm/complaints', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      notify('Réclamation enregistrée.', 'success');
      setOpenForm(false);
      setForm({ guestId: '', category: 'SERVICE', severity: 'MEDIUM', subject: '', description: '', compensationXof: 0 });
      await load();
      onChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur création réclamation.', 'error');
    }
  };

  const handleStatus = async (id: string, status: HotelComplaintStatus) => {
    try {
      await apiFetch(`/api/restaurant/hotel/crm/complaints/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify('Statut mis à jour.', 'success');
      await load();
      onChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur mise à jour.', 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-2 text-xs font-medium"
        >
          <option value="">Tous statuts</option>
          {Object.entries(HOTEL_COMPLAINT_STATUS_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        {canWrite && (
          <button
            type="button"
            onClick={() => setOpenForm((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#2E8A73] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#23725E]"
          >
            <Plus className="h-3.5 w-3.5" />
            Nouvelle réclamation
          </button>
        )}
      </div>

      {openForm && (
        <form
          onSubmit={handleCreate}
          className="grid gap-3 rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4 text-xs sm:grid-cols-3"
        >
          <select
            required
            value={form.guestId}
            onChange={(e) => setForm((p) => ({ ...p, guestId: e.target.value }))}
            className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-2"
          >
            <option value="">Sélectionner un client…</option>
            {guests
              .filter((g) => !g.anonymizedAt)
              .map((g) => (
                <option key={g.id} value={g.id}>
                  {g.fullName}
                </option>
              ))}
          </select>
          <select
            value={form.category}
            onChange={(e) => setForm((p) => ({ ...p, category: e.target.value as HotelComplaintCategory }))}
            className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-2"
          >
            {Object.entries(HOTEL_COMPLAINT_CATEGORY_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <select
            value={form.severity}
            onChange={(e) => setForm((p) => ({ ...p, severity: e.target.value as HotelComplaintSeverity }))}
            className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-2"
          >
            {Object.entries(HOTEL_COMPLAINT_SEVERITY_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <input
            required
            value={form.subject}
            onChange={(e) => setForm((p) => ({ ...p, subject: e.target.value }))}
            placeholder="Objet de la réclamation"
            className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-2 sm:col-span-2"
          />
          <input
            type="number"
            min={0}
            value={form.compensationXof}
            onChange={(e) => setForm((p) => ({ ...p, compensationXof: Number(e.target.value || 0) }))}
            placeholder="Compensation FCFA"
            className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-2"
          />
          <textarea
            value={form.description}
            onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
            rows={2}
            placeholder="Description…"
            className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-2 sm:col-span-3"
          />
          <div className="flex justify-end gap-2 sm:col-span-3">
            <button
              type="button"
              onClick={() => setOpenForm(false)}
              className="rounded-xl border border-[var(--rm-border)] px-3 py-1.5"
            >
              Annuler
            </button>
            <button type="submit" className="rounded-xl bg-[#2E8A73] px-3 py-1.5 font-semibold text-white">
              Enregistrer
            </button>
          </div>
        </form>
      )}

      <div className="overflow-hidden rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)]">
        {complaints.length === 0 ? (
          <p className="p-8 text-center text-sm text-[var(--rm-ink-muted)]">Aucune réclamation trouvée.</p>
        ) : (
          <div className="divide-y divide-[var(--rm-border)]">
            {complaints.map((c) => (
              <div key={c.id} className="flex flex-wrap items-start justify-between gap-3 p-4 text-xs">
                <div>
                  <p className="font-semibold text-[var(--rm-ink)]">
                    {c.subject}
                    <span className="ml-2 rounded-full bg-[var(--rm-surface-muted)] px-2 py-0.5 text-[10px]">
                      {HOTEL_COMPLAINT_CATEGORY_LABELS[c.category]}
                    </span>
                    <span
                      className={`ml-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        c.severity === 'CRITICAL' || c.severity === 'HIGH'
                          ? 'bg-rose-100 text-rose-700'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {HOTEL_COMPLAINT_SEVERITY_LABELS[c.severity]}
                    </span>
                  </p>
                  <p className="mt-1 text-[var(--rm-ink-muted)]">
                    Client : <strong>{c.guestName || c.guestId}</strong> · {c.reportedAt.slice(0, 10)}
                    {c.compensationXof > 0 ? ` · Geste : ${formatFcfa(c.compensationXof)}` : ''}
                  </p>
                  {c.description && <p className="mt-1 text-[var(--rm-ink)]">{c.description}</p>}
                </div>
                {canWrite && (
                  <select
                    value={c.status}
                    onChange={(e) => handleStatus(c.id, e.target.value as HotelComplaintStatus)}
                    className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-2.5 py-1.5 text-xs font-medium"
                  >
                    {Object.entries(HOTEL_COMPLAINT_STATUS_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// =========================================================================
// 3. PANNEAU PROGRAMME DE FIDÉLITÉ
// =========================================================================

export function LoyaltyPanel({ guests }: { guests: HotelGuest[] }) {
  const { notify } = useToast();
  const [txs, setTxs] = useState<HotelLoyaltyTransaction[]>([]);

  useEffect(() => {
    void apiFetch<{ transactions: HotelLoyaltyTransaction[] }>('/api/restaurant/hotel/crm/loyalty/transactions')
      .then((res) => setTxs(res.transactions || []))
      .catch((err) => notify(err instanceof Error ? err.message : 'Erreur chargement fidélité.', 'error'));
  }, [notify]);

  const activeGuests = guests.filter((g) => !g.anonymizedAt);
  const topMembers = [...activeGuests]
    .sort((a, b) => (b.loyaltyPoints || 0) - (a.loyaltyPoints || 0))
    .slice(0, 8);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--rm-ink)]">
          <Award className="h-4 w-4 text-[#2E8A73]" />
          Meilleurs clients fidèles
        </h3>
        <div className="mt-3 space-y-2 text-xs">
          {topMembers.length === 0 ? (
            <p className="text-[var(--rm-ink-muted)]">Aucun membre.</p>
          ) : (
            topMembers.map((g) => (
              <div key={g.id} className="flex items-center justify-between rounded-xl bg-[var(--rm-surface-muted)] px-3 py-2">
                <div>
                  <p className="font-semibold text-[var(--rm-ink)]">{g.fullName}</p>
                  <p className="text-[11px] text-[var(--rm-ink-muted)]">
                    Palier {HOTEL_LOYALTY_TIER_LABELS[g.loyaltyTier || 'BRONZE']} · {g.staysCount || 0} séjour(s)
                  </p>
                </div>
                <span className="font-bold text-[#1E6655]">{g.loyaltyPoints || 0} pts</span>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
        <h3 className="text-sm font-semibold text-[var(--rm-ink)]">Derniers mouvements de points</h3>
        <div className="mt-3 max-h-80 space-y-2 overflow-y-auto text-xs">
          {txs.length === 0 ? (
            <p className="text-[var(--rm-ink-muted)]">
              Aucun mouvement enregistré (attribution automatique : 1 pt / 1 000 FCFA encaissés au départ).
            </p>
          ) : (
            txs.map((t) => (
              <div key={t.id} className="flex items-center justify-between rounded-xl bg-[var(--rm-surface-muted)] px-3 py-2">
                <div>
                  <p className="font-medium text-[var(--rm-ink)]">
                    {t.guestName || t.guestId} — {t.reason}
                  </p>
                  <p className="text-[11px] text-[var(--rm-ink-muted)]">
                    {HOTEL_LOYALTY_TX_LABELS[t.txType]} · {t.createdAt.slice(0, 10)}
                  </p>
                </div>
                <span className={`font-bold ${t.pointsDelta >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                  {t.pointsDelta >= 0 ? `+${t.pointsDelta}` : t.pointsDelta} pts
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

// =========================================================================
// 4. CAMPAGNES, NOTIFICATIONS AUTOMATIQUES & HISTORIQUE DES COMMUNICATIONS
// =========================================================================

const DEFAULT_AUTOMATION_EVENTS: HotelMessageEventType[] = [
  'BOOKING_CONFIRM',
  'PRE_ARRIVAL',
  'CHECK_IN_WELCOME',
  'CHECK_OUT_RECEIPT',
  'LOYALTY_UPGRADE',
];

export function CampaignsPanel({ canManage }: { canManage: boolean }) {
  const { notify } = useToast();
  const [campaigns, setCampaigns] = useState<HotelCrmCampaign[]>([]);
  const [rules, setRules] = useState<HotelCrmAutomationRule[]>([]);
  const [messages, setMessages] = useState<HotelMessageLog[]>([]);
  const [campForm, setCampForm] = useState({
    name: '',
    channel: 'WHATSAPP' as HotelMessageChannel,
    targetSegment: 'CONSENTED_ONLY' as HotelCampaignSegment,
    subject: '',
    body: '',
  });
  const [editingRule, setEditingRule] = useState<HotelMessageEventType>('BOOKING_CONFIRM');
  const [ruleDraft, setRuleDraft] = useState({
    channel: 'WHATSAPP' as HotelMessageChannel,
    enabled: true,
    requireMarketingConsent: false,
    subjectTemplate: '',
    bodyTemplate: 'Bonjour {{nom}}, votre séjour {{reference}} en chambre {{chambre}} est confirmé.',
  });

  const load = useCallback(async () => {
    try {
      const [cRes, aRes, mRes] = await Promise.all([
        apiFetch<{ campaigns: HotelCrmCampaign[] }>('/api/restaurant/hotel/crm/campaigns'),
        apiFetch<{ rules: HotelCrmAutomationRule[] }>('/api/restaurant/hotel/crm/automations'),
        apiFetch<{ messages: HotelMessageLog[] }>('/api/restaurant/hotel/messages'),
      ]);
      setCampaigns(cRes.campaigns || []);
      setRules(aRes.rules || []);
      setMessages(mRes.messages || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur chargement communications.', 'error');
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSelectRule = (ev: HotelMessageEventType) => {
    setEditingRule(ev);
    const existing = rules.find((r) => r.eventType === ev);
    if (existing) {
      setRuleDraft({
        channel: existing.channel,
        enabled: existing.enabled,
        requireMarketingConsent: existing.requireMarketingConsent,
        subjectTemplate: existing.subjectTemplate,
        bodyTemplate: existing.bodyTemplate,
      });
    } else {
      setRuleDraft({
        channel: 'WHATSAPP',
        enabled: true,
        requireMarketingConsent: false,
        subjectTemplate: HOTEL_MESSAGE_EVENT_LABELS[ev],
        bodyTemplate: 'Bonjour {{nom}}, information concernant votre séjour {{reference}}.',
      });
    }
  };

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/hotel/crm/campaigns', {
        method: 'POST',
        body: JSON.stringify(campForm),
      });
      notify('Campagne créée (brouillon).', 'success');
      setCampForm({ name: '', channel: 'WHATSAPP', targetSegment: 'CONSENTED_ONLY', subject: '', body: '' });
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur création campagne.', 'error');
    }
  };

  const handleSendCampaign = async (id: string) => {
    try {
      const res = await apiFetch<{ campaign: HotelCrmCampaign }>(
        `/api/restaurant/hotel/crm/campaigns/${id}/send`,
        { method: 'POST' },
      );
      notify(
        `Campagne envoyée : ${res.campaign.recipientsCount} destinataire(s), ${res.campaign.skippedNoConsentCount} exclu(s) sans consentement.`,
        'success',
      );
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur envoi campagne.', 'error');
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/restaurant/hotel/crm/automations/${editingRule}`, {
        method: 'PUT',
        body: JSON.stringify(ruleDraft),
      });
      notify('Règle de notification enregistrée.', 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur enregistrement règle.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Campaigns */}
        <div className="space-y-3 rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--rm-ink)]">
            <Megaphone className="h-4 w-4 text-[#2E8A73]" />
            Campagnes marketing (consentement requis)
          </h3>
          {canManage && (
            <form onSubmit={handleCreateCampaign} className="space-y-2 text-xs">
              <input
                required
                value={campForm.name}
                onChange={(e) => setCampForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="Nom de la campagne"
                className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-2"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={campForm.channel}
                  onChange={(e) => setCampForm((p) => ({ ...p, channel: e.target.value as HotelMessageChannel }))}
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-2"
                >
                  <option value="WHATSAPP">WhatsApp</option>
                  <option value="SMS">SMS</option>
                  <option value="EMAIL">Email</option>
                </select>
                <select
                  value={campForm.targetSegment}
                  onChange={(e) =>
                    setCampForm((p) => ({ ...p, targetSegment: e.target.value as HotelCampaignSegment }))
                  }
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-2"
                >
                  {Object.entries(HOTEL_CAMPAIGN_SEGMENT_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                required
                rows={2}
                value={campForm.body}
                onChange={(e) => setCampForm((p) => ({ ...p, body: e.target.value }))}
                placeholder="Message (variables : {{nom}}, {{palier}}, {{points}})"
                className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-2"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  className="rounded-xl bg-[#2E8A73] px-3.5 py-2 font-semibold text-white cursor-pointer"
                >
                  Créer le brouillon
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setCampForm({
                      name: '',
                      channel: 'WHATSAPP',
                      targetSegment: 'CONSENTED_ONLY',
                      subject: '',
                      body: '',
                    })
                  }
                  className="px-3.5 py-2 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs font-medium text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] cursor-pointer transition-colors whitespace-nowrap"
                >
                  Annuler
                </button>
              </div>
            </form>
          )}
          <div className="space-y-2 text-xs">
            {campaigns.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--rm-surface-muted)] p-3">
                <div>
                  <p className="font-semibold text-[var(--rm-ink)]">
                    {c.name} <span className="text-[11px] font-normal text-[var(--rm-ink-muted)]">({c.channel})</span>
                  </p>
                  <p className="text-[11px] text-[var(--rm-ink-muted)]">
                    {HOTEL_CAMPAIGN_SEGMENT_LABELS[c.targetSegment]}
                    {c.status === 'SENT'
                      ? ` · ${c.recipientsCount} envoyé(s), ${c.skippedNoConsentCount} exclu(s)`
                      : ' · Brouillon'}
                  </p>
                </div>
                {canManage && c.status !== 'SENT' && (
                  <button
                    type="button"
                    onClick={() => handleSendCampaign(c.id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#2E8A73] px-2.5 py-1.5 font-semibold text-white"
                  >
                    <Send className="h-3 w-3" />
                    Envoyer
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Automation rules */}
        <div className="space-y-3 rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--rm-ink)]">
            <BellRing className="h-4 w-4 text-[#2E8A73]" />
            Notifications automatiques
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {DEFAULT_AUTOMATION_EVENTS.map((ev) => {
              const activeRule = rules.find((r) => r.eventType === ev && r.enabled);
              return (
                <button
                  key={ev}
                  type="button"
                  onClick={() => handleSelectRule(ev)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                    editingRule === ev
                      ? 'border-[#2E8A73] bg-[#E8F5F1] text-[#1E6655]'
                      : 'border-[var(--rm-border)] text-[var(--rm-ink-muted)]'
                  }`}
                >
                  {activeRule ? '● ' : ''}
                  {HOTEL_MESSAGE_EVENT_LABELS[ev]}
                </button>
              );
            })}
          </div>
          {canManage && (
            <form onSubmit={handleSaveRule} className="space-y-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={ruleDraft.channel}
                  onChange={(e) => setRuleDraft((p) => ({ ...p, channel: e.target.value as HotelMessageChannel }))}
                  className="rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] px-2.5 py-1.5"
                >
                  <option value="WHATSAPP">WhatsApp</option>
                  <option value="SMS">SMS</option>
                  <option value="EMAIL">Email</option>
                </select>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={ruleDraft.enabled}
                    onChange={(e) => setRuleDraft((p) => ({ ...p, enabled: e.target.checked }))}
                  />
                  Règle active
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={ruleDraft.requireMarketingConsent}
                    onChange={(e) =>
                      setRuleDraft((p) => ({ ...p, requireMarketingConsent: e.target.checked }))
                    }
                  />
                  Exiger consentement
                </label>
              </div>
              <textarea
                required
                rows={3}
                value={ruleDraft.bodyTemplate}
                onChange={(e) => setRuleDraft((p) => ({ ...p, bodyTemplate: e.target.value }))}
                className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-2"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  className="rounded-xl bg-[#2E8A73] px-3.5 py-2 font-semibold text-white cursor-pointer"
                >
                  Enregistrer la règle
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectRule(editingRule)}
                  className="px-3.5 py-2 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs font-medium text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] cursor-pointer transition-colors whitespace-nowrap"
                >
                  Annuler
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Message log */}
      <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
        <h3 className="mb-3 text-sm font-semibold text-[var(--rm-ink)]">
          Historique global des communications ({messages.length})
        </h3>
        {messages.length === 0 ? (
          <p className="text-xs text-[var(--rm-ink-muted)]">Aucun message envoyé.</p>
        ) : (
          <div className="max-h-72 space-y-2 overflow-y-auto text-xs">
            {messages.map((m) => (
              <div key={m.id} className="rounded-xl bg-[var(--rm-surface-muted)] p-3">
                <div className="flex justify-between text-[11px] text-[var(--rm-ink-muted)]">
                  <span className="font-semibold text-[var(--rm-ink)]">
                    {m.channel} · {HOTEL_MESSAGE_EVENT_LABELS[m.eventType] || m.eventType} → {m.recipient}
                  </span>
                  <span>{m.createdAt.slice(0, 16).replace('T', ' ')}</span>
                </div>
                <p className="mt-1 text-[var(--rm-ink)]">{m.body}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// =========================================================================
// 5. CONFIDENTIALITÉ, CONSERVATION & JOURNAL DES ACCÈS SENSIBLES
// =========================================================================

export function PrivacyAuditPanel({
  canManage,
  onChanged,
}: {
  canManage: boolean;
  onChanged: () => void;
}) {
  const { notify } = useToast();
  const [candidates, setCandidates] = useState<HotelGuest[]>([]);
  const [logs, setLogs] = useState<HotelGuestAccessLog[]>([]);

  const load = useCallback(async () => {
    if (!canManage) return;
    try {
      const [rRes, lRes] = await Promise.all([
        apiFetch<{ candidates: HotelGuest[] }>('/api/restaurant/hotel/crm/retention/candidates'),
        apiFetch<{ logs: HotelGuestAccessLog[] }>('/api/restaurant/hotel/crm/access-logs'),
      ]);
      setCandidates(rRes.candidates || []);
      setLogs(lRes.logs || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur chargement audit confidentialité.', 'error');
    }
  }, [canManage, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAnonymize = async (guestId: string) => {
    try {
      await apiFetch(`/api/restaurant/hotel/guests/${guestId}/anonymize`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Fin de durée de conservation réglementaire' }),
      });
      notify('Fiche anonymisée.', 'success');
      await load();
      onChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur anonymisation.', 'error');
    }
  };

  if (!canManage) {
    return (
      <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-8 text-center text-sm text-[var(--rm-ink-muted)]">
        <ShieldCheck className="mx-auto mb-2 h-6 w-6 text-[#2E8A73]" />
        L’accès au journal des consultations sensibles et aux règles de conservation est réservé aux responsables (hotel:manage).
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
        <h3 className="text-sm font-semibold text-[var(--rm-ink)]">
          Fiches arrivées à échéance de conservation ({candidates.length})
        </h3>
        {candidates.length === 0 ? (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-emerald-700">
            <CheckCircle2 className="h-4 w-4" /> Aucune fiche client dépassant sa date de conservation.
          </p>
        ) : (
          <div className="mt-3 space-y-2 text-xs">
            {candidates.map((g) => (
              <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 p-3">
                <div>
                  <p className="font-semibold text-amber-900">{g.fullName}</p>
                  <p className="text-[11px] text-amber-800">
                    Échéance : {g.retentionUntil}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleAnonymize(g.id)}
                  className="rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white"
                >
                  Anonymiser
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
        <h3 className="mb-3 text-sm font-semibold text-[var(--rm-ink)]">
          Journal des accès sensibles & dérogations ({logs.length})
        </h3>
        {logs.length === 0 ? (
          <p className="text-xs text-[var(--rm-ink-muted)]">Aucun événement sensible journalisé.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--rm-surface-muted)] text-[11px] uppercase text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Opérateur</th>
                  <th className="px-3 py-2">Action</th>
                  <th className="px-3 py-2">Motif</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border)]">
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="px-3 py-2 whitespace-nowrap">{l.createdAt.slice(0, 16).replace('T', ' ')}</td>
                    <td className="px-3 py-2">{l.actorEmail} ({l.actorRole})</td>
                    <td className="px-3 py-2 font-semibold">
                      {HOTEL_GUEST_ACCESS_TYPE_LABELS[l.accessType] || l.accessType}
                    </td>
                    <td className="px-3 py-2 text-[var(--rm-ink-muted)]">{l.reason || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
