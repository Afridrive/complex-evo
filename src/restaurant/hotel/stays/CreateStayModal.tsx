import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Award,
  Ban,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Edit3,
  FileText,
  History,
  Lock,
  LogIn,
  LogOut,
  Mail,
  Moon,
  PenLine,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  Star,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  isSafeSignatureDataUrl,
  SignatureViewerModal,
} from '../../../components/SignaturePad';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import {
  downloadPoliceRegisterCsv,
  HotelInvoiceModal,
  HotelNightAuditModal,
  HotelStayMessagesModal,
} from '../HotelStaysTools';
import { StayActionModals } from './StayActionModals';
import { RestaurantLayout } from '../../RestaurantLayout';
import { useAuth } from '../../../app/providers/AuthProvider';
import { useToast } from '../../../components/Toast';
import { ExportCsvButton } from '../../../components/ui/FilterBar';
import { apiFetch } from '../../../services/api';
import { formatFcfa } from '../../../utils/format';
import {
  computeHotelNights,
  HOTEL_BOARD_PLAN_LABELS,
  HOTEL_FOLIO_CATEGORY_LABELS,
  HOTEL_ID_TYPE_LABELS,
  HOTEL_LOYALTY_TIER_LABELS,
  HOTEL_PAYMENT_METHOD_LABELS,
  HOTEL_STAY_STATUS_LABELS,
  HOTEL_VIP_TIER_LABELS,
  type HotelBoardPlan,
  type HotelCompany,
  type HotelFolioCategory,
  type HotelFolioItem,
  type HotelGuest,
  type HotelIdType,
  type HotelPaymentMethod,
  type HotelPriceQuote,
  type HotelRoom,
  type HotelStay,
  type HotelStayHistoryEntry,
  type HotelStayStatus,
} from '../../../shared/hotel';
import {
  addDaysIsoDate,
  formatShortDateFr,
  STAY_STATUS_BADGE,
  todayIsoDate,
} from '../hotelUi';
import type { HotelStaysController } from './useHotelStaysController';

export function CreateStayModal({ ctrl }: { ctrl: HotelStaysController }) {
  const {
    can,
    notify,
    canWrite,
    canManage,
    initialStatus,
    statusFilter,
    setStatusFilter,
    search,
    setSearch,
    stays,
    setStays,
    rooms,
    setRooms,
    companies,
    setCompanies,
    guests,
    setGuests,
    guestSearch,
    setGuestSearch,
    guestMenuOpen,
    setGuestMenuOpen,
    loading,
    setLoading,
    createOpen,
    setCreateOpen,
    bookingMode,
    setBookingMode,
    selectedRoomIds,
    setSelectedRoomIds,
    idempotencyKey,
    setIdempotencyKey,
    availableRooms,
    setAvailableRooms,
    checkingAvail,
    setCheckingAvail,
    conflictInfo,
    setConflictInfo,
    liveQuote,
    setLiveQuote,
    quoteLoading,
    setQuoteLoading,
    quoteError,
    setQuoteError,
    stayForm,
    setStayForm,
    invoiceStayId,
    setInvoiceStayId,
    nightAuditOpen,
    setNightAuditOpen,
    messageStay,
    setMessageStay,
    viewingSignatureItem,
    setViewingSignatureItem,
    editStayOpen,
    setEditStayOpen,
    editStayForm,
    setEditStayForm,
    cancelModal,
    setCancelModal,
    cancelReason,
    setCancelReason,
    historyModal,
    setHistoryModal,
    selectedStay,
    setSelectedStay,
    folioForm,
    setFolioForm,
    restoOrderForm,
    setRestoOrderForm,
    paymentForm,
    setPaymentForm,
    allowPendingBalance,
    setAllowPendingBalance,
    busy,
    setBusy,
    confirmDeleteFolioItem,
    setConfirmDeleteFolioItem,
    loadData,
    openStayDetail,
    selectCrmGuest,
    previewNights,
    previewTotal,
    selectedCrmGuest,
    selectedCompany,
    filteredCrmGuests,
    stayEstimateTotal,
    companyProjectedBalance,
    companyWillExceedCredit,
    blacklistBlockedForUser,
    creditBlockedForUser,
    editSelectedGuest,
    openCreateModal,
    handleCreateStay,
    handleStayAction,
    handleOpenEditStay,
    handleUpdateStay,
    handleOpenHistory,
    handleAddFolio,
    handleSendRestaurantOrder,
    handleDeleteFolio,
    handleAddPayment,
    handleCheckOut,
  } = ctrl;

  return (
    <>
      {/* Modal Création Réservation / Walk-in */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] shadow-2xl my-8">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--rm-border)]">
              <h3 className="text-sm font-extrabold text-[var(--rm-ink)]">
                Nouvelle réservation / Check-in direct
              </h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateStay} className="p-5 space-y-4 text-xs">
              {/* Mode simple / multi-chambres */}
              <div className="inline-flex items-center p-0.5 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)]">
                <button
                  type="button"
                  onClick={() => setBookingMode('SINGLE')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    bookingMode === 'SINGLE'
                      ? 'bg-[var(--rm-surface)] text-[var(--rm-ink)] shadow-sm'
                      : 'text-[var(--rm-ink-muted)]'
                  }`}
                >
                  Chambre unique
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBookingMode('MULTI');
                    if (selectedRoomIds.length === 0 && stayForm.roomId) {
                      setSelectedRoomIds([stayForm.roomId]);
                    }
                  }}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    bookingMode === 'MULTI'
                      ? 'bg-[var(--rm-surface)] text-[var(--rm-ink)] shadow-sm'
                      : 'text-[var(--rm-ink-muted)]'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Multi-chambres</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                    Date d’arrivée
                  </label>
                  <input
                    required
                    type="date"
                    value={stayForm.checkInDate}
                    onChange={(e) =>
                      setStayForm({ ...stayForm, checkInDate: e.target.value })
                    }
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2 text-[var(--rm-ink)]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                    Date de départ
                  </label>
                  <input
                    required
                    type="date"
                    value={stayForm.checkOutDate}
                    onChange={(e) =>
                      setStayForm({ ...stayForm, checkOutDate: e.target.value })
                    }
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2 text-[var(--rm-ink)]"
                  />
                </div>
              </div>

              {bookingMode === 'SINGLE' ? (
                <div className="space-y-2">
                  <label className="block font-semibold text-[var(--rm-ink)]">
                    Chambre disponible{' '}
                    {checkingAvail && (
                      <span className="text-[var(--rm-ink-muted)]">(vérification…)</span>
                    )}
                  </label>
                  <select
                    required
                    value={stayForm.roomId}
                    onChange={(e) => {
                      const chosen = availableRooms.find((r) => r.id === e.target.value);
                      setStayForm({
                        ...stayForm,
                        roomId: e.target.value,
                        nightlyRateXof: chosen?.baseRateXof ?? stayForm.nightlyRateXof,
                      });
                    }}
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2 text-[var(--rm-ink)]"
                  >
                    {availableRooms.length === 0 ? (
                      <option value="">Aucune chambre libre sur ces dates</option>
                    ) : (
                      availableRooms.map((r) => (
                        <option key={r.id} value={r.id}>
                          Ch. {r.number} — {r.roomTypeName} ({formatFcfa(r.baseRateXof || 0)})
                        </option>
                      ))
                    )}
                  </select>
                  {conflictInfo?.conflict && (
                    <div className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-[11px] font-bold text-rose-700 dark:text-rose-300">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{conflictInfo.message || 'Conflit détecté sur cette chambre.'}</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label className="block font-semibold text-[var(--rm-ink)]">
                    Sélectionnez les chambres ({selectedRoomIds.length} choisie{selectedRoomIds.length > 1 ? 's' : ''})
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-36 overflow-y-auto rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] p-2">
                    {availableRooms.length === 0 ? (
                      <span className="col-span-full text-[var(--rm-ink-muted)] py-2 text-center">
                        Aucune chambre disponible sur cette période.
                      </span>
                    ) : (
                      availableRooms.map((r) => {
                        const checked = selectedRoomIds.includes(r.id);
                        return (
                          <label
                            key={r.id}
                            className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 cursor-pointer ${
                              checked
                                ? 'border-[#2E8A73] bg-[#2E8A73]/10 font-bold text-[var(--rm-ink)]'
                                : 'border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink-muted)]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setSelectedRoomIds((prev) =>
                                  e.target.checked
                                    ? [...prev, r.id]
                                    : prev.filter((id) => id !== r.id),
                                );
                              }}
                            />
                            <span className="truncate">Ch. {r.number}</span>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {/* Tarification certifiée, code promo & société */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                    Compte société / agence (optionnel)
                  </label>
                  <select
                    value={stayForm.companyId}
                    onChange={(e) => setStayForm({ ...stayForm, companyId: e.target.value })}
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2 text-[var(--rm-ink)]"
                  >
                    <option value="">Tarif individuel standard</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.discountPercent > 0 ? `(-${c.discountPercent}%)` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                    Code promo (optionnel)
                  </label>
                  <input
                    type="text"
                    value={stayForm.promoCode}
                    onChange={(e) => setStayForm({ ...stayForm, promoCode: e.target.value.toUpperCase() })}
                    placeholder="EX: BIENVENUE10"
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2 text-[var(--rm-ink)] uppercase"
                  />
                </div>
              </div>

              {canManage ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)]/60 p-3">
                  <div>
                    <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                      Tarif dérogatoire / nuit
                    </label>
                    <input
                      min={0}
                      type="number"
                      placeholder="Automatique"
                      value={stayForm.overrideNightlyRateXof}
                      onChange={(e) =>
                        setStayForm({ ...stayForm, overrideNightlyRateXof: e.target.value })
                      }
                      className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-1.5 text-[var(--rm-ink)] tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                      Remise manuelle (XOF)
                    </label>
                    <input
                      min={0}
                      type="number"
                      value={stayForm.manualDiscountXof}
                      onChange={(e) =>
                        setStayForm({ ...stayForm, manualDiscountXof: Number(e.target.value) })
                      }
                      className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-1.5 text-[var(--rm-ink)] tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                      Motif remise
                    </label>
                    <input
                      type="text"
                      placeholder="Ex: geste commercial"
                      value={stayForm.manualDiscountReason}
                      onChange={(e) =>
                        setStayForm({ ...stayForm, manualDiscountReason: e.target.value })
                      }
                      className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-1.5 text-[var(--rm-ink)]"
                    />
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2 text-[11px] text-[var(--rm-ink-muted)]">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>Tarification calculée automatiquement par le serveur (droit direction requis pour dérogation ou remise manuelle).</span>
                </div>
              )}

              {/* Devis certifié temps réel */}
              <div className="rounded-xl bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-500/30 px-4 py-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-teal-900 dark:text-teal-200">
                    Devis serveur certifié ({previewNights} nuit{previewNights > 1 ? 's' : ''})
                    {quoteLoading && <span className="ml-1.5 font-normal opacity-75">calcul…</span>}
                  </span>
                  <span className="text-sm font-extrabold text-teal-900 dark:text-teal-200 tabular-nums">
                    {formatFcfa(previewTotal)}
                  </span>
                </div>
                {quoteError && (
                  <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                    {quoteError}
                  </p>
                )}
                {liveQuote && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px] text-teal-900/90 dark:text-teal-100/90 tabular-nums border-t border-teal-200/70 dark:border-teal-500/20">
                    <div>Base : <strong>{formatFcfa(liveQuote.baseSubtotalXof ?? liveQuote.subtotalXof)}</strong></div>
                    <div>Major./Rem. : <strong>{formatFcfa((liveQuote.surchargeXof ?? 0) - liveQuote.discountXof)}</strong></div>
                    <div>TVA ({liveQuote.vatRatePercent ?? 18}%) : <strong>{formatFcfa(liveQuote.vatAmountXof ?? 0)}</strong></div>
                    <div>Taxe séjour : <strong>{formatFcfa(liveQuote.cityTaxTotalXof)}</strong></div>
                  </div>
                )}
              </div>

              {/* Alerte plafond crédit entreprise */}
              {selectedCompany && selectedCompany.creditLimitXof > 0 && (
                <div
                  className={`rounded-xl border px-3 py-2.5 space-y-2 ${
                    companyWillExceedCredit
                      ? 'border-rose-300 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200'
                      : 'border-[var(--rm-border)] bg-[var(--rm-surface-soft)] text-[var(--rm-ink)]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold">
                    <span>
                      Encours crédit {selectedCompany.name} :{' '}
                      {formatFcfa(selectedCompany.outstandingBalanceXof || 0)} +{' '}
                      {formatFcfa(stayEstimateTotal)} / plafond{' '}
                      {formatFcfa(selectedCompany.creditLimitXof)}
                    </span>
                    {companyWillExceedCredit && (
                      <span className="inline-flex items-center gap-1 rounded bg-rose-600 px-1.5 py-0.5 text-[10px] text-white">
                        <AlertTriangle className="w-3 h-3" /> Plafond dépassé
                      </span>
                    )}
                  </div>
                  {companyWillExceedCredit &&
                    (canManage ? (
                      <div className="space-y-1.5">
                        <label className="inline-flex items-center gap-2 font-bold">
                          <input
                            type="checkbox"
                            checked={stayForm.allowCreditLimitOverride}
                            onChange={(e) =>
                              setStayForm({
                                ...stayForm,
                                allowCreditLimitOverride: e.target.checked,
                              })
                            }
                            className="accent-rose-600"
                          />
                          Autoriser le dépassement de crédit (dérogation direction journalisée)
                        </label>
                        {stayForm.allowCreditLimitOverride && (
                          <input
                            required
                            type="text"
                            placeholder="Motif obligatoire (min. 5 caractères) *"
                            value={stayForm.creditLimitOverrideReason}
                            onChange={(e) =>
                              setStayForm({
                                ...stayForm,
                                creditLimitOverrideReason: e.target.value,
                              })
                            }
                            className="w-full rounded-lg border border-rose-300 bg-[var(--rm-surface)] px-2.5 py-1.5 text-[var(--rm-ink)]"
                          />
                        )}
                      </div>
                    ) : (
                      <p className="text-[11px] font-semibold">
                        Réservation bloquée : le plafond de crédit est dépassé. Contactez la direction pour une dérogation.
                      </p>
                    ))}
                </div>
              )}

              {/* Sélecteur client CRM */}
              <div className="rounded-xl border border-[#2E8A73]/30 bg-[#2E8A73]/5 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 font-extrabold text-[var(--rm-ink)]">
                    <UserCheck className="w-3.5 h-3.5 text-[#2E8A73]" />
                    <span>Client du CRM (recommandé)</span>
                  </label>
                  {selectedCrmGuest && (
                    <button
                      type="button"
                      onClick={() => selectCrmGuest(null)}
                      className="text-[11px] font-bold text-[var(--rm-ink-muted)] hover:text-rose-600 cursor-pointer"
                    >
                      Détacher / saisie libre
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--rm-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={guestSearch}
                    onFocus={() => setGuestMenuOpen(true)}
                    onChange={(e) => {
                      setGuestSearch(e.target.value);
                      setGuestMenuOpen(true);
                    }}
                    placeholder="Rechercher une fiche client (nom, téléphone, email)…"
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] pl-8 pr-3 py-2 text-[var(--rm-ink)]"
                  />
                  {guestMenuOpen && (
                    <div className="absolute z-20 mt-1 w-full max-h-52 overflow-y-auto rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] shadow-xl divide-y divide-[var(--rm-border)]">
                      {filteredCrmGuests.length === 0 ? (
                        <div className="px-3 py-2.5 text-[11px] text-[var(--rm-ink-muted)]">
                          Aucune fiche correspondante — vous pouvez saisir manuellement ci-dessous.
                        </div>
                      ) : (
                        filteredCrmGuests.map((g) => (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => selectCrmGuest(g)}
                            className="w-full px-3 py-2 text-left hover:bg-[var(--rm-surface-soft)] flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <div>
                              <div className="flex flex-wrap items-center gap-1.5 font-bold text-[var(--rm-ink)]">
                                <span>{g.fullName}</span>
                                {(g.vipStatus || (g.vipTier && g.vipTier !== 'NONE')) && (
                                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-700">
                                    {g.vipTier && g.vipTier !== 'NONE'
                                      ? HOTEL_VIP_TIER_LABELS[g.vipTier]
                                      : 'VIP'}
                                  </span>
                                )}
                                {g.blacklisted && (
                                  <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-700">
                                    Liste noire
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-[var(--rm-ink-muted)]">
                                {g.phone || '—'} {g.companyName ? `· ${g.companyName}` : ''}
                              </div>
                            </div>
                            <span className="text-[10px] font-bold text-[#1B5B4B] dark:text-[#56C0A6]">
                              {HOTEL_LOYALTY_TIER_LABELS[g.loyaltyTier || 'BRONZE']}
                            </span>
                          </button>
                        ))
                      )}
                      <button
                        type="button"
                        onClick={() => setGuestMenuOpen(false)}
                        className="w-full px-3 py-1.5 text-center text-[10px] font-bold text-[var(--rm-ink-muted)] hover:bg-[var(--rm-surface-soft)] cursor-pointer"
                      >
                        Fermer la liste
                      </button>
                    </div>
                  )}
                </div>

                {selectedCrmGuest && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {(selectedCrmGuest.vipStatus ||
                        (selectedCrmGuest.vipTier && selectedCrmGuest.vipTier !== 'NONE')) && (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 font-bold text-amber-700">
                          <Star className="w-3 h-3 fill-current" />
                          {selectedCrmGuest.vipTier && selectedCrmGuest.vipTier !== 'NONE'
                            ? HOTEL_VIP_TIER_LABELS[selectedCrmGuest.vipTier]
                            : 'VIP'}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 rounded bg-[#2E8A73]/15 px-2 py-0.5 font-bold text-[#1B5B4B] dark:text-[#56C0A6]">
                        <Award className="w-3 h-3" />
                        {HOTEL_LOYALTY_TIER_LABELS[selectedCrmGuest.loyaltyTier || 'BRONZE']} (
                        {(selectedCrmGuest.loyaltyPoints || 0).toLocaleString('fr-FR')} pts)
                      </span>
                      {selectedCrmGuest.idNumberMasked && (
                        <span className="rounded bg-[var(--rm-surface)] border border-[var(--rm-border)] px-2 py-0.5 font-mono text-[10px]">
                          {HOTEL_ID_TYPE_LABELS[selectedCrmGuest.idType]}{' '}
                          {selectedCrmGuest.idNumberMasked}
                        </span>
                      )}
                      {selectedCrmGuest.preferences && (
                        <span className="text-[11px] text-[var(--rm-ink-muted)]">
                          Préf. : {selectedCrmGuest.preferences}
                        </span>
                      )}
                    </div>

                    {selectedCrmGuest.blacklisted && (
                      <div className="rounded-xl border border-rose-400 bg-rose-50 dark:bg-rose-950/40 p-3 space-y-2 text-rose-800 dark:text-rose-200">
                        <div className="flex items-start gap-2 font-extrabold">
                          <Ban className="w-4 h-4 shrink-0 mt-0.5" />
                          <div>
                            <p>Client sur liste noire — réservation bloquée</p>
                            {selectedCrmGuest.blacklistReason && (
                              <p className="text-[11px] font-normal">
                                Motif : {selectedCrmGuest.blacklistReason}
                              </p>
                            )}
                          </div>
                        </div>
                        {canManage ? (
                          <div className="space-y-1.5">
                            <label className="inline-flex items-center gap-2 font-bold">
                              <input
                                type="checkbox"
                                checked={stayForm.allowBlacklistedOverride}
                                onChange={(e) =>
                                  setStayForm({
                                    ...stayForm,
                                    allowBlacklistedOverride: e.target.checked,
                                  })
                                }
                                className="accent-rose-600"
                              />
                              Dérogation direction exceptionnelle (journalisée)
                            </label>
                            {stayForm.allowBlacklistedOverride && (
                              <input
                                required
                                type="text"
                                placeholder="Justification obligatoire (min. 5 caractères) *"
                                value={stayForm.blacklistOverrideReason}
                                onChange={(e) =>
                                  setStayForm({
                                    ...stayForm,
                                    blacklistOverrideReason: e.target.value,
                                  })
                                }
                                className="w-full rounded-lg border border-rose-300 bg-[var(--rm-surface)] px-2.5 py-1.5 text-[var(--rm-ink)]"
                              />
                            )}
                          </div>
                        ) : (
                          <p className="text-[11px] font-semibold">
                            Seule la direction peut accorder une dérogation pour ce client.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                    Nom complet du client
                  </label>
                  <input
                    required={!stayForm.guestId}
                    type="text"
                    value={stayForm.guestName}
                    onChange={(e) =>
                      setStayForm({ ...stayForm, guestName: e.target.value })
                    }
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2 text-[var(--rm-ink)]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                    Téléphone
                  </label>
                  <input
                    type="text"
                    value={stayForm.guestPhone}
                    onChange={(e) =>
                      setStayForm({ ...stayForm, guestPhone: e.target.value })
                    }
                    placeholder="+225 07 00 00 00 00"
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2 text-[var(--rm-ink)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    value={stayForm.guestEmail}
                    onChange={(e) =>
                      setStayForm({ ...stayForm, guestEmail: e.target.value })
                    }
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2 text-[var(--rm-ink)]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                    Pièce d’identité
                  </label>
                  <select
                    value={stayForm.guestIdType}
                    onChange={(e) =>
                      setStayForm({
                        ...stayForm,
                        guestIdType: e.target.value as HotelIdType,
                      })
                    }
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2 text-[var(--rm-ink)]"
                  >
                    {(Object.keys(HOTEL_ID_TYPE_LABELS) as HotelIdType[]).map((k) => (
                      <option key={k} value={k}>
                        {HOTEL_ID_TYPE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                    Numéro de pièce
                  </label>
                  <input
                    type="text"
                    value={stayForm.guestIdNumber}
                    placeholder={
                      selectedCrmGuest?.hasProtectedId
                        ? `Conserver (${selectedCrmGuest.idNumberMasked || 'protégé'})`
                        : ''
                    }
                    onChange={(e) =>
                      setStayForm({ ...stayForm, guestIdNumber: e.target.value })
                    }
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2 text-[var(--rm-ink)]"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                  Formule / Pension
                </label>
                <select
                  value={stayForm.boardPlan}
                  onChange={(e) =>
                    setStayForm({ ...stayForm, boardPlan: e.target.value as HotelBoardPlan })
                  }
                  className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2 text-[var(--rm-ink)]"
                >
                  {Object.entries(HOTEL_BOARD_PLAN_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                    Adultes
                  </label>
                  <input
                    min={1}
                    max={20}
                    type="number"
                    value={stayForm.adults}
                    onChange={(e) =>
                      setStayForm({ ...stayForm, adults: Number(e.target.value) })
                    }
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2 text-[var(--rm-ink)]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                    Enfants
                  </label>
                  <input
                    min={0}
                    max={20}
                    type="number"
                    value={stayForm.children}
                    onChange={(e) =>
                      setStayForm({ ...stayForm, children: Number(e.target.value) })
                    }
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2 text-[var(--rm-ink)]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                    Acompte (FCFA)
                  </label>
                  <input
                    min={0}
                    type="number"
                    value={stayForm.depositAmountXof}
                    onChange={(e) =>
                      setStayForm({
                        ...stayForm,
                        depositAmountXof: Number(e.target.value),
                      })
                    }
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2 text-[var(--rm-ink)]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                    Mode acompte
                  </label>
                  <select
                    value={stayForm.depositMethod}
                    onChange={(e) =>
                      setStayForm({
                        ...stayForm,
                        depositMethod: e.target.value as HotelPaymentMethod,
                      })
                    }
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2 text-[var(--rm-ink)]"
                  >
                    {(Object.keys(HOTEL_PAYMENT_METHOD_LABELS) as HotelPaymentMethod[]).map(
                      (m) => (
                        <option key={m} value={m}>
                          {HOTEL_PAYMENT_METHOD_LABELS[m]}
                        </option>
                      ),
                    )}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                  Notes
                </label>
                <input
                  type="text"
                  value={stayForm.notes}
                  onChange={(e) => setStayForm({ ...stayForm, notes: e.target.value })}
                  placeholder="Demandes particulières, heure d’arrivée…"
                  className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2 text-[var(--rm-ink)]"
                />
              </div>

              <label className="inline-flex items-center gap-2 font-bold text-[var(--rm-ink)]">
                <input
                  type="checkbox"
                  checked={stayForm.checkInNow}
                  onChange={(e) =>
                    setStayForm({ ...stayForm, checkInNow: e.target.checked })
                  }
                />
                <span>Effectuer le check-in immédiatement (chambre → Occupée)</span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-xl border border-[var(--rm-border)] px-4 py-2 font-semibold text-[var(--rm-ink)] cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={
                    busy ||
                    availableRooms.length === 0 ||
                    blacklistBlockedForUser ||
                    creditBlockedForUser ||
                    (bookingMode === 'SINGLE' && Boolean(conflictInfo?.conflict)) ||
                    (bookingMode === 'MULTI' && selectedRoomIds.length < 2)
                  }
                  className="rounded-xl bg-[#1F6F5C] px-5 py-2 font-bold text-white hover:bg-[#185849] disabled:opacity-50 cursor-pointer"
                >
                  {busy
                    ? 'Enregistrement…'
                    : bookingMode === 'MULTI'
                      ? `Créer groupe (${selectedRoomIds.length} ch.)`
                      : 'Créer le séjour'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
