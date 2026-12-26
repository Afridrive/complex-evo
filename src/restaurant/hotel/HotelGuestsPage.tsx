import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Ban,
  Building2,
  Eye,
  FileLock2,
  Megaphone,
  MessageSquareWarning,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Star,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { RestaurantLayout } from '../RestaurantLayout';
import { useAuth } from '../../app/providers/AuthProvider';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useToast } from '../../components/Toast';
import { ExportCsvButton } from '../../components/ui/FilterBar';
import { apiFetch } from '../../services/api';
import { formatFcfa } from '../../utils/format';
import {
  HOTEL_CONTRACT_STATUS_LABELS,
  HOTEL_ID_TYPE_LABELS,
  HOTEL_LOYALTY_TIER_LABELS,
  HOTEL_VIP_TIER_LABELS,
  type HotelCompany,
  type HotelContractStatus,
  type HotelCrmOverview,
  type HotelGuest,
  type HotelGuestPreferences,
  type HotelIdType,
  type HotelRoomType,
  type HotelVipTier,
} from '../../shared/hotel';
import { HotelGuestProfileModal } from './HotelGuestProfileModal';
import {
  CampaignsPanel,
  CompanyDetailModal,
  ComplaintsPanel,
  LoyaltyPanel,
  PrivacyAuditPanel,
} from './HotelCrmPanels';

type CrmTab = 'guests' | 'companies' | 'complaints' | 'loyalty' | 'campaigns' | 'privacy';

const SEGMENT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Tous' },
  { value: 'VIP', label: 'VIP' },
  { value: 'CORPORATE', label: 'Entreprises' },
  { value: 'LOYALTY_GOLD', label: 'Fidélité Or+' },
  { value: 'CONSENTED', label: 'Consentis' },
  { value: 'COMPLAINTS', label: 'Réclamations' },
  { value: 'BLACKLISTED', label: 'Liste noire' },
  { value: 'RETENTION_DUE', label: 'À purger' },
];

const EMPTY_PREFS: HotelGuestPreferences = {
  roomFloor: '',
  bedType: '',
  pillowType: '',
  smoking: '',
  quietRoom: false,
  allergies: '',
  dietary: '',
  language: 'fr',
};

export function HotelGuestsPage() {
  const { can } = useAuth();
  const { notify } = useToast();
  const canWrite = can('hotel:write');
  const canManage = can('hotel:manage');

  const [tab, setTab] = useState<CrmTab>('guests');
  const [search, setSearch] = useState('');
  const [segment, setSegment] = useState('');
  const [overview, setOverview] = useState<HotelCrmOverview | null>(null);
  const [guests, setGuests] = useState<HotelGuest[]>([]);
  const [companies, setCompanies] = useState<HotelCompany[]>([]);
  const [roomTypes, setRoomTypes] = useState<HotelRoomType[]>([]);
  const [loading, setLoading] = useState(true);

  const [profileGuestId, setProfileGuestId] = useState<string | null>(null);
  const [detailCompanyId, setDetailCompanyId] = useState<string | null>(null);

  // Guest modal
  const [guestModal, setGuestModal] = useState(false);
  const [editingGuest, setEditingGuest] = useState<HotelGuest | null>(null);
  const [guestForm, setGuestForm] = useState({
    fullName: '',
    phone: '',
    email: '',
    companyId: '',
    dateOfBirth: '',
    address: '',
    city: '',
    country: '',
    idType: 'CNI' as HotelIdType,
    idNumber: '',
    idExpiryDate: '',
    nationality: '',
    vipStatus: false,
    vipTier: 'NONE' as HotelVipTier,
    vipNotes: '',
    blacklisted: false,
    blacklistReason: '',
    preferences: '',
    preferencesStructured: { ...EMPTY_PREFS } as HotelGuestPreferences,
    tagsText: '',
    consentMarketing: false,
    consentDataProcessing: true,
    retentionUntil: '',
    notes: '',
  });

  // Company modal
  const [companyModal, setCompanyModal] = useState(false);
  const [editingCompany, setEditingCompany] = useState<HotelCompany | null>(null);
  const [companyForm, setCompanyForm] = useState({
    name: '',
    contactName: '',
    email: '',
    phone: '',
    taxId: '',
    discountPercent: 0,
    creditLimitXof: 0,
    creditBlockEnabled: true,
    paymentTermsDays: 30,
    contractStatus: 'ACTIVE' as HotelContractStatus,
    contractReference: '',
    contractStartDate: '',
    contractEndDate: '',
    billingAddress: '',
    notes: '',
    active: true,
  });

  const [pendingDelete, setPendingDelete] = useState<
    | { kind: 'guest'; id: string; name: string }
    | { kind: 'company'; id: string; name: string }
    | null
  >(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (segment) params.set('segment', segment);
      const qs = params.toString() ? `?${params.toString()}` : '';
      const [gRes, cRes, oRes, rtRes] = await Promise.all([
        apiFetch<{ guests: HotelGuest[] }>(`/api/restaurant/hotel/guests${qs}`),
        apiFetch<{ companies: HotelCompany[] }>('/api/restaurant/hotel/companies'),
        apiFetch<{ overview: HotelCrmOverview }>('/api/restaurant/hotel/crm/overview').catch(
          (err) => {
            notify(
              err instanceof Error
                ? `Aperçu CRM indisponible : ${err.message}`
                : 'Aperçu CRM indisponible.',
              'error',
            );
            return { overview: null };
          },
        ),
        apiFetch<{ roomTypes: HotelRoomType[] }>('/api/restaurant/hotel/room-types').catch(
          (err) => {
            notify(
              err instanceof Error
                ? `Catégories de chambres indisponibles : ${err.message}`
                : 'Catégories de chambres indisponibles.',
              'error',
            );
            return { roomTypes: [] as HotelRoomType[] };
          },
        ),
      ]);
      setGuests(gRes.guests || []);
      setCompanies(cRes.companies || []);
      setOverview(oRes.overview || null);
      setRoomTypes(rtRes.roomTypes || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur chargement CRM.', 'error');
    } finally {
      setLoading(false);
    }
  }, [search, segment, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const openNewGuest = () => {
    setEditingGuest(null);
    setGuestForm({
      fullName: '',
      phone: '',
      email: '',
      companyId: '',
      dateOfBirth: '',
      address: '',
      city: '',
      country: '',
      idType: 'CNI',
      idNumber: '',
      idExpiryDate: '',
      nationality: '',
      vipStatus: false,
      vipTier: 'NONE',
      vipNotes: '',
      blacklisted: false,
      blacklistReason: '',
      preferences: '',
      preferencesStructured: { ...EMPTY_PREFS },
      tagsText: '',
      consentMarketing: false,
      consentDataProcessing: true,
      retentionUntil: '',
      notes: '',
    });
    setGuestModal(true);
  };

  const openEditGuest = (g: HotelGuest) => {
    setEditingGuest(g);
    setGuestForm({
      fullName: g.fullName,
      phone: g.phone,
      email: g.email,
      companyId: g.companyId || '',
      dateOfBirth: g.dateOfBirth || '',
      address: g.address || '',
      city: g.city || '',
      country: g.country || '',
      idType: g.idType,
      idNumber: '',
      idExpiryDate: g.idExpiryDate || '',
      nationality: g.nationality,
      vipStatus: g.vipStatus,
      vipTier: g.vipTier || (g.vipStatus ? 'GOLD' : 'NONE'),
      vipNotes: g.vipNotes || '',
      blacklisted: g.blacklisted,
      blacklistReason: g.blacklistReason || '',
      preferences: g.preferences || '',
      preferencesStructured: {
        ...EMPTY_PREFS,
        ...(g.preferencesStructured || {}),
      },
      tagsText: (g.tags || []).join(', '),
      consentMarketing: Boolean(g.consentMarketing),
      consentDataProcessing: g.consentDataProcessing !== false,
      retentionUntil: g.retentionUntil || '',
      notes: g.notes || '',
    });
    setGuestModal(true);
  };

  const saveGuest = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const vipTier = guestForm.vipTier;
      const vipStatus = vipTier !== 'NONE' || guestForm.vipStatus;
      const tags = guestForm.tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const payload: Record<string, unknown> = {
        fullName: guestForm.fullName,
        phone: guestForm.phone,
        email: guestForm.email,
        companyId: guestForm.companyId || null,
        dateOfBirth: guestForm.dateOfBirth || null,
        address: guestForm.address,
        city: guestForm.city,
        country: guestForm.country,
        idType: guestForm.idType,
        idExpiryDate: guestForm.idExpiryDate || null,
        nationality: guestForm.nationality,
        vipStatus,
        vipTier: vipStatus && vipTier === 'NONE' ? 'GOLD' : vipTier,
        vipNotes: guestForm.vipNotes,
        preferences: guestForm.preferences,
        preferencesStructured: guestForm.preferencesStructured,
        tags,
        consentMarketing: guestForm.consentMarketing,
        consentDataProcessing: guestForm.consentDataProcessing,
        retentionUntil: guestForm.retentionUntil || null,
        notes: guestForm.notes,
      };
      if (guestForm.idNumber.trim()) {
        payload.idNumber = guestForm.idNumber.trim();
      } else if (!editingGuest) {
        payload.idNumber = '';
      }
      if (canManage) {
        payload.blacklisted = guestForm.blacklisted;
        payload.blacklistReason = guestForm.blacklisted ? guestForm.blacklistReason : '';
      }

      if (editingGuest) {
        await apiFetch(`/api/restaurant/hotel/guests/${editingGuest.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify('Fiche client mise à jour.', 'success');
      } else {
        await apiFetch('/api/restaurant/hotel/guests', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Client ajouté au CRM.', 'success');
      }
      setGuestModal(false);
      void load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Enregistrement impossible.', 'error');
    }
  };

  const confirmDeleteAction = async () => {
    if (!pendingDelete) return;
    try {
      setDeleting(true);
      if (pendingDelete.kind === 'guest') {
        await apiFetch(`/api/restaurant/hotel/guests/${pendingDelete.id}`, { method: 'DELETE' });
        notify('Fiche client archivée et anonymisée.', 'info');
      } else {
        await apiFetch(`/api/restaurant/hotel/companies/${pendingDelete.id}`, { method: 'DELETE' });
        notify('Compte entreprise supprimé.', 'info');
      }
      setPendingDelete(null);
      void load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Suppression impossible.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const openNewCompany = () => {
    setEditingCompany(null);
    setCompanyForm({
      name: '',
      contactName: '',
      email: '',
      phone: '',
      taxId: '',
      discountPercent: 10,
      creditLimitXof: 500000,
      creditBlockEnabled: true,
      paymentTermsDays: 30,
      contractStatus: 'ACTIVE',
      contractReference: '',
      contractStartDate: '',
      contractEndDate: '',
      billingAddress: '',
      notes: '',
      active: true,
    });
    setCompanyModal(true);
  };

  const openEditCompany = (c: HotelCompany) => {
    setEditingCompany(c);
    setCompanyForm({
      name: c.name,
      contactName: c.contactName,
      email: c.email,
      phone: c.phone,
      taxId: c.taxId,
      discountPercent: c.discountPercent,
      creditLimitXof: c.creditLimitXof,
      creditBlockEnabled: c.creditBlockEnabled !== false,
      paymentTermsDays: c.paymentTermsDays ?? 30,
      contractStatus: c.contractStatus || 'ACTIVE',
      contractReference: c.contractReference || '',
      contractStartDate: c.contractStartDate || '',
      contractEndDate: c.contractEndDate || '',
      billingAddress: c.billingAddress,
      notes: c.notes,
      active: c.active,
    });
    setCompanyModal(true);
  };

  const saveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        ...companyForm,
        contractStartDate: companyForm.contractStartDate || null,
        contractEndDate: companyForm.contractEndDate || null,
      };
      if (editingCompany) {
        await apiFetch(`/api/restaurant/hotel/companies/${editingCompany.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify('Compte entreprise mis à jour.', 'success');
      } else {
        await apiFetch('/api/restaurant/hotel/companies', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Compte entreprise créé.', 'success');
      }
      setCompanyModal(false);
      void load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Enregistrement impossible.', 'error');
    }
  };



  const tabs: Array<{ id: CrmTab; label: string; icon: React.ReactNode }> = [
    { id: 'guests', label: `Clients (${overview?.totalGuests ?? guests.length})`, icon: <UserCheck className="w-3.5 h-3.5" /> },
    { id: 'companies', label: `Entreprises (${companies.length})`, icon: <Building2 className="w-3.5 h-3.5" /> },
    { id: 'complaints', label: `Réclamations (${overview?.openComplaintsCount ?? 0})`, icon: <MessageSquareWarning className="w-3.5 h-3.5" /> },
    { id: 'loyalty', label: 'Fidélité', icon: <Award className="w-3.5 h-3.5" /> },
    { id: 'campaigns', label: 'Campagnes & Auto', icon: <Megaphone className="w-3.5 h-3.5" /> },
    { id: 'privacy', label: 'Confidentialité', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
  ];

  return (
    <RestaurantLayout
      title="CRM Hôtelier — Clients & Entreprises"
      actions={
        <div className="flex items-center gap-2">
          <ExportCsvButton
            entity="guests"
            params={{ search }}
            label="CSV"
            className="h-8 rounded-xl px-2.5"
          />
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-2 text-xs font-bold text-[var(--rm-ink)] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {tab === 'guests' && canWrite && (
            <button
              type="button"
              onClick={openNewGuest}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2E8A73] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#23725E] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nouveau client</span>
            </button>
          )}
          {tab === 'companies' && canManage && (
            <button
              type="button"
              onClick={openNewCompany}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2E8A73] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#23725E] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nouvelle entreprise</span>
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        {/* Bandeau KPI CRM */}
        {overview && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-3">
              <div className="text-[10px] font-bold uppercase text-[var(--rm-ink-muted)]">Clients actifs</div>
              <div className="mt-1 text-lg font-extrabold text-[var(--rm-ink)] tabular-nums">{overview.totalGuests}</div>
            </div>
            <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-3">
              <div className="text-[10px] font-bold uppercase text-amber-600">VIP</div>
              <div className="mt-1 text-lg font-extrabold text-[var(--rm-ink)] tabular-nums">{overview.vipGuests}</div>
            </div>
            <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-3">
              <div className="text-[10px] font-bold uppercase text-[var(--rm-ink-muted)]">Entreprises</div>
              <div className="mt-1 text-lg font-extrabold text-[var(--rm-ink)] tabular-nums">
                {overview.activeCompanies}
                {overview.creditExceededCompanies > 0 && (
                  <span className="ml-1.5 text-[10px] font-bold text-rose-600">
                    ({overview.creditExceededCompanies} dépassement)
                  </span>
                )}
              </div>
            </div>
            <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-3">
              <div className="text-[10px] font-bold uppercase text-rose-600">Réclamations</div>
              <div className="mt-1 text-lg font-extrabold text-[var(--rm-ink)] tabular-nums">{overview.openComplaintsCount}</div>
            </div>
            <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-3">
              <div className="text-[10px] font-bold uppercase text-[#1B5B4B] dark:text-[#56C0A6]">Points fidélité</div>
              <div className="mt-1 text-lg font-extrabold text-[var(--rm-ink)] tabular-nums">{overview.totalLoyaltyPoints.toLocaleString('fr-FR')}</div>
            </div>
            <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-3">
              <div className="text-[10px] font-bold uppercase text-[var(--rm-ink-muted)]">Consentement</div>
              <div className="mt-1 text-lg font-extrabold text-[var(--rm-ink)] tabular-nums">{overview.consentedMarketingGuests}</div>
            </div>
          </div>
        )}

        {/* Navigation par onglets */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer ${
                  tab === t.id
                    ? 'bg-[var(--rm-surface)] text-[var(--rm-ink)] shadow-sm'
                    : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
          </div>

          {tab === 'guests' && (
            <div className="relative w-full sm:w-72">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--rm-ink-muted)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher nom, tél., email, tag..."
                className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] pl-8 pr-3 py-2 text-xs text-[var(--rm-ink)]"
              />
            </div>
          )}
        </div>

        {/* Filtres de segments clients */}
        {tab === 'guests' && (
          <div className="flex flex-wrap items-center gap-1.5">
            {SEGMENT_OPTIONS.map((opt) => (
              <button
                key={opt.value || 'ALL'}
                type="button"
                onClick={() => setSegment(opt.value)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold cursor-pointer ${
                  segment === opt.value
                    ? 'border-[#2E8A73] bg-[#2E8A73] text-white'
                    : 'border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}

        {/* Contenu des onglets */}
        {tab === 'guests' && (
          <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--rm-surface-muted)] text-[11px] font-bold uppercase text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="px-4 py-3">Client & Statut</th>
                  <th className="px-4 py-3">Identité protégée</th>
                  <th className="px-4 py-3">Fidélité & Entreprise</th>
                  <th className="px-4 py-3 text-right">Séjours / CA</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border)]">
                {guests.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-[var(--rm-ink-muted)]">
                      Aucune fiche client ne correspond à ces critères.
                    </td>
                  </tr>
                ) : (
                  guests.map((g) => (
                    <tr key={g.id} className="hover:bg-[var(--rm-surface-muted)]/30">
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5 font-extrabold text-[var(--rm-ink)]">
                          <button
                            type="button"
                            onClick={() => setProfileGuestId(g.id)}
                            className="hover:text-[#2E8A73] hover:underline cursor-pointer text-left"
                          >
                            {g.fullName}
                          </button>
                          {(g.vipStatus || (g.vipTier && g.vipTier !== 'NONE')) && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-700">
                              <Star className="w-2.5 h-2.5 fill-current" />
                              {g.vipTier && g.vipTier !== 'NONE'
                                ? HOTEL_VIP_TIER_LABELS[g.vipTier]
                                : 'VIP'}
                            </span>
                          )}
                          {g.blacklisted && (
                            <span
                              className="inline-flex items-center gap-0.5 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-700"
                              title={g.blacklistReason || 'Client sur liste noire'}
                            >
                              <Ban className="w-2.5 h-2.5" /> Liste noire
                            </span>
                          )}
                          {(g.openComplaintsCount || 0) > 0 && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-orange-500/15 px-1.5 py-0.5 text-[10px] text-orange-700">
                              <AlertTriangle className="w-2.5 h-2.5" /> {g.openComplaintsCount} récl.
                            </span>
                          )}
                          {g.anonymizedAt && (
                            <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] text-slate-700">
                              Anonymisé
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--rm-ink-muted)] mt-0.5">
                          {g.phone || '—'} {g.email ? `• ${g.email}` : ''}
                        </div>
                        {g.preferences && (
                          <div className="text-[10px] text-[var(--rm-ink-muted)] truncate max-w-xs mt-0.5">
                            Préf. : {g.preferences}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[var(--rm-ink-muted)]">
                        <div className="flex items-center gap-1 font-medium text-[var(--rm-ink)]">
                          <FileLock2 className="w-3 h-3 text-[#2E8A73]" />
                          <span>{HOTEL_ID_TYPE_LABELS[g.idType]}</span>
                          <span className="font-mono text-[11px]">
                            {g.idNumberMasked || g.idNumber || '—'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-[10px] mt-0.5">
                          <span>{g.nationality || '—'}</span>
                          {(g.documentsCount || 0) > 0 && (
                            <span className="rounded bg-[var(--rm-surface-muted)] px-1.5 py-0.5 font-bold">
                              {g.documentsCount} doc.
                            </span>
                          )}
                          {g.consentMarketing && (
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-bold text-emerald-700">
                              Marketing OK
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="inline-flex items-center gap-1 font-bold text-[var(--rm-ink)]">
                          <Award className="w-3 h-3 text-[#2E8A73]" />
                          <span>{HOTEL_LOYALTY_TIER_LABELS[g.loyaltyTier || 'BRONZE']}</span>
                          <span className="text-[var(--rm-ink-muted)] font-normal tabular-nums">
                            ({(g.loyaltyPoints || 0).toLocaleString('fr-FR')} pts)
                          </span>
                        </div>
                        {g.companyName && (
                          <div className="text-[11px] text-[var(--rm-ink-muted)] flex items-center gap-1 mt-0.5">
                            <Building2 className="w-3 h-3" />
                            <span>{g.companyName}</span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <div className="font-bold text-[var(--rm-ink)]">
                          {g.staysCount || 0} séjour{(g.staysCount || 0) > 1 ? 's' : ''}
                          {(g.nightsCount || 0) > 0 && (
                            <span className="text-[10px] font-normal text-[var(--rm-ink-muted)]">
                              {' '}· {g.nightsCount} n.
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#1B5B4B] dark:text-[#56C0A6]">
                          {formatFcfa(g.totalSpentXof || 0)}
                        </div>
                        {(g.outstandingBalanceXof || 0) > 0 && (
                          <div className="text-[10px] font-bold text-rose-600">
                            Dû : {formatFcfa(g.outstandingBalanceXof || 0)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setProfileGuestId(g.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#2E8A73] px-2.5 py-1 font-bold text-white hover:bg-[#23725E] cursor-pointer"
                          >
                            <Eye className="w-3 h-3" />
                            <span>Profil 360°</span>
                          </button>
                          {canWrite && !g.anonymizedAt && (
                            <button
                              type="button"
                              onClick={() => openEditGuest(g)}
                              className="rounded-lg border border-[var(--rm-border)] px-2.5 py-1 font-bold hover:bg-[var(--rm-surface-muted)] cursor-pointer"
                            >
                              Modifier
                            </button>
                          )}
                          {canManage && (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingDelete({ kind: 'guest', id: g.id, name: g.fullName })
                              }
                              className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50 cursor-pointer"
                              title="Archiver et anonymiser"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'companies' && (
          <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--rm-surface-muted)] text-[11px] font-bold uppercase text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="px-4 py-3">Entreprise / Agence</th>
                  <th className="px-4 py-3">Contrat & Remise</th>
                  <th className="px-4 py-3">Plafond de crédit</th>
                  <th className="px-4 py-3 text-right">Facturé / Créances</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border)]">
                {companies.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-[var(--rm-ink-muted)]">
                      Aucun compte entreprise créé.
                    </td>
                  </tr>
                ) : (
                  companies.map((c) => {
                    const usagePct =
                      c.creditLimitXof > 0
                        ? Math.min(
                            100,
                            Math.round(((c.outstandingBalanceXof || 0) / c.creditLimitXof) * 100),
                          )
                        : 0;
                    return (
                      <tr key={c.id} className="hover:bg-[var(--rm-surface-muted)]/30">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5 font-extrabold text-[var(--rm-ink)]">
                            <button
                              type="button"
                              onClick={() => setDetailCompanyId(c.id)}
                              className="hover:text-[#2E8A73] hover:underline cursor-pointer"
                            >
                              {c.name}
                            </button>
                            {!c.active && (
                              <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px]">
                                Inactif
                              </span>
                            )}
                            {c.creditExceeded && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-700">
                                <AlertTriangle className="w-2.5 h-2.5" /> Plafond dépassé
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[var(--rm-ink-muted)]">
                            {c.contactName || '—'} • {c.phone || c.email || '—'}
                            {(c.guestsCount || 0) > 0 && ` • ${c.guestsCount} client(s)`}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-bold text-[#1B5B4B] dark:text-[#56C0A6]">
                            -{c.discountPercent}% négocié
                            {c.contractStatus && (
                              <span className="ml-1.5 rounded bg-[var(--rm-surface-muted)] px-1.5 py-0.5 text-[10px] text-[var(--rm-ink)]">
                                {HOTEL_CONTRACT_STATUS_LABELS[c.contractStatus]}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[var(--rm-ink-muted)]">
                            {c.contractReference || 'Sans réf.'} · {c.contractsCount || 0} contrat(s) · délai {c.paymentTermsDays ?? 30} j
                          </div>
                        </td>
                        <td className="px-4 py-3 min-w-[160px]">
                          <div className="flex items-center justify-between text-[11px] tabular-nums">
                            <span className="text-[var(--rm-ink-muted)]">
                              {c.creditLimitXof > 0 ? formatFcfa(c.creditLimitXof) : 'Illimité'}
                            </span>
                            {c.creditLimitXof > 0 && (
                              <span className={c.creditExceeded ? 'font-bold text-rose-600' : 'text-[var(--rm-ink-muted)]'}>
                                {usagePct}%
                              </span>
                            )}
                          </div>
                          {c.creditLimitXof > 0 && (
                            <div className="mt-1 h-1.5 w-full rounded-full bg-[var(--rm-surface-muted)] overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  c.creditExceeded
                                    ? 'bg-rose-600'
                                    : usagePct >= 80
                                      ? 'bg-amber-500'
                                      : 'bg-[#2E8A73]'
                                }`}
                                style={{ width: `${usagePct}%` }}
                              />
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          <div className="font-bold text-[var(--rm-ink)]">
                            {formatFcfa(c.totalBilledXof || 0)}
                          </div>
                          <div
                            className={`text-[11px] font-bold ${
                              (c.outstandingBalanceXof || 0) > 0
                                ? 'text-rose-600'
                                : 'text-emerald-600'
                            }`}
                          >
                            Reste : {formatFcfa(c.outstandingBalanceXof || 0)}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailCompanyId(c.id)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#2E8A73] px-2.5 py-1 font-bold text-white hover:bg-[#23725E] cursor-pointer"
                            >
                              Contrats & 360°
                            </button>
                            {canManage && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEditCompany(c)}
                                  className="rounded-lg border border-[var(--rm-border)] px-2.5 py-1 font-bold hover:bg-[var(--rm-surface-muted)] cursor-pointer"
                                >
                                  Modifier
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPendingDelete({
                                      kind: 'company',
                                      id: c.id,
                                      name: c.name,
                                    })
                                  }
                                  className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50 cursor-pointer"
                                  title="Supprimer le compte entreprise"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'complaints' && (
          <ComplaintsPanel guests={guests} canWrite={canWrite} onChanged={() => void load()} />
        )}

        {tab === 'loyalty' && <LoyaltyPanel guests={guests} />}

        {tab === 'campaigns' && <CampaignsPanel canManage={canManage} />}

        {tab === 'privacy' && (
          <PrivacyAuditPanel canManage={canManage} onChanged={() => void load()} />
        )}
      </div>

      {/* Modale Profil 360° */}
      {profileGuestId && (
        <HotelGuestProfileModal
          guestId={profileGuestId}
          canWrite={canWrite}
          canManage={canManage}
          onClose={() => setProfileGuestId(null)}
          onEditGuest={() => {
            const target = guests.find((g) => g.id === profileGuestId);
            setProfileGuestId(null);
            if (target) openEditGuest(target);
          }}
          onChanged={() => void load()}
        />
      )}

      {/* Modale Entreprise 360° & Contrats */}
      {detailCompanyId && (
        <CompanyDetailModal
          companyId={detailCompanyId}
          roomTypes={roomTypes}
          canManage={canManage}
          onClose={() => setDetailCompanyId(null)}
          onChanged={() => void load()}
        />
      )}

      {/* Guest Create / Edit Modal */}
      {guestModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <form
            onSubmit={saveGuest}
            className="w-full max-w-2xl rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden shadow-xl my-6"
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--rm-border)]">
              <h3 className="text-sm font-extrabold">
                {editingGuest ? 'Modifier fiche client' : 'Nouvelle fiche client'}
              </h3>
              <button type="button" onClick={() => setGuestModal(false)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  required
                  placeholder="Nom complet *"
                  value={guestForm.fullName}
                  onChange={(e) => setGuestForm({ ...guestForm, fullName: e.target.value })}
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                />
                <input
                  placeholder="Téléphone"
                  value={guestForm.phone}
                  onChange={(e) => setGuestForm({ ...guestForm, phone: e.target.value })}
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="email"
                  placeholder="Email"
                  value={guestForm.email}
                  onChange={(e) => setGuestForm({ ...guestForm, email: e.target.value })}
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                />
                <input
                  placeholder="Nationalité"
                  value={guestForm.nationality}
                  onChange={(e) => setGuestForm({ ...guestForm, nationality: e.target.value })}
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                />
                <select
                  value={guestForm.companyId}
                  onChange={(e) => setGuestForm({ ...guestForm, companyId: e.target.value })}
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                >
                  <option value="">Client individuel</option>
                  {companies
                    .filter((c) => c.active)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  placeholder="Adresse"
                  value={guestForm.address}
                  onChange={(e) => setGuestForm({ ...guestForm, address: e.target.value })}
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                />
                <input
                  placeholder="Ville"
                  value={guestForm.city}
                  onChange={(e) => setGuestForm({ ...guestForm, city: e.target.value })}
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                />
                <input
                  type="date"
                  title="Date de naissance"
                  value={guestForm.dateOfBirth}
                  onChange={(e) => setGuestForm({ ...guestForm, dateOfBirth: e.target.value })}
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                />
              </div>

              <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)]/60 p-3 space-y-2">
                <div className="font-bold text-[var(--rm-ink)] flex items-center gap-1.5">
                  <FileLock2 className="w-3.5 h-3.5 text-[#2E8A73]" />
                  <span>Identité protégée</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <select
                    value={guestForm.idType}
                    onChange={(e) =>
                      setGuestForm({ ...guestForm, idType: e.target.value as HotelIdType })
                    }
                    className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-2"
                  >
                    {Object.entries(HOTEL_ID_TYPE_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <input
                    placeholder={
                      editingGuest?.hasProtectedId
                        ? `Conserver (${editingGuest.idNumberMasked || 'masqué'})`
                        : 'N° pièce d’identité'
                    }
                    value={guestForm.idNumber}
                    onChange={(e) => setGuestForm({ ...guestForm, idNumber: e.target.value })}
                    className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-2"
                  />
                  <input
                    type="date"
                    title="Expiration de la pièce"
                    value={guestForm.idExpiryDate}
                    onChange={(e) => setGuestForm({ ...guestForm, idExpiryDate: e.target.value })}
                    className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-2"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)]/60 p-3 space-y-2">
                <div className="font-bold text-[var(--rm-ink)]">Préférences séjour</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <input
                    placeholder="Étage préféré"
                    value={guestForm.preferencesStructured.roomFloor || ''}
                    onChange={(e) =>
                      setGuestForm({
                        ...guestForm,
                        preferencesStructured: {
                          ...guestForm.preferencesStructured,
                          roomFloor: e.target.value,
                        },
                      })
                    }
                    className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-2.5 py-1.5"
                  />
                  <input
                    placeholder="Lit (King, Twin...)"
                    value={guestForm.preferencesStructured.bedType || ''}
                    onChange={(e) =>
                      setGuestForm({
                        ...guestForm,
                        preferencesStructured: {
                          ...guestForm.preferencesStructured,
                          bedType: e.target.value,
                        },
                      })
                    }
                    className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-2.5 py-1.5"
                  />
                  <input
                    placeholder="Oreiller"
                    value={guestForm.preferencesStructured.pillowType || ''}
                    onChange={(e) =>
                      setGuestForm({
                        ...guestForm,
                        preferencesStructured: {
                          ...guestForm.preferencesStructured,
                          pillowType: e.target.value,
                        },
                      })
                    }
                    className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-2.5 py-1.5"
                  />
                  <select
                    value={guestForm.preferencesStructured.smoking || ''}
                    onChange={(e) =>
                      setGuestForm({
                        ...guestForm,
                        preferencesStructured: {
                          ...guestForm.preferencesStructured,
                          smoking: e.target.value as '' | 'NON_SMOKING' | 'SMOKING',
                        },
                      })
                    }
                    className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-2.5 py-1.5"
                  >
                    <option value="">Fumeur : indifférent</option>
                    <option value="NON_SMOKING">Non-fumeur</option>
                    <option value="SMOKING">Fumeur</option>
                  </select>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    placeholder="Allergies"
                    value={guestForm.preferencesStructured.allergies || ''}
                    onChange={(e) =>
                      setGuestForm({
                        ...guestForm,
                        preferencesStructured: {
                          ...guestForm.preferencesStructured,
                          allergies: e.target.value,
                        },
                      })
                    }
                    className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-2.5 py-1.5"
                  />
                  <input
                    placeholder="Régime alimentaire"
                    value={guestForm.preferencesStructured.dietary || ''}
                    onChange={(e) =>
                      setGuestForm({
                        ...guestForm,
                        preferencesStructured: {
                          ...guestForm.preferencesStructured,
                          dietary: e.target.value,
                        },
                      })
                    }
                    className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-2.5 py-1.5"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 font-semibold">
                    <input
                      type="checkbox"
                      checked={Boolean(guestForm.preferencesStructured.quietRoom)}
                      onChange={(e) =>
                        setGuestForm({
                          ...guestForm,
                          preferencesStructured: {
                            ...guestForm.preferencesStructured,
                            quietRoom: e.target.checked,
                          },
                        })
                      }
                    />
                    Chambre calme demandée
                  </label>
                </div>
                <textarea
                  rows={2}
                  placeholder="Préférences libres / remarques d’accueil..."
                  value={guestForm.preferences}
                  onChange={(e) => setGuestForm({ ...guestForm, preferences: e.target.value })}
                  className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-3 py-2"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-[var(--rm-ink-muted)] mb-1">
                    Niveau VIP
                  </label>
                  <select
                    value={guestForm.vipTier}
                    onChange={(e) => {
                      const next = e.target.value as HotelVipTier;
                      setGuestForm({
                        ...guestForm,
                        vipTier: next,
                        vipStatus: next !== 'NONE',
                      });
                    }}
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                  >
                    {Object.entries(HOTEL_VIP_TIER_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold text-[var(--rm-ink-muted)] mb-1">
                    Tags (séparés par des virgules)
                  </label>
                  <input
                    placeholder="Ex: business, longue-durée, golf"
                    value={guestForm.tagsText}
                    onChange={(e) => setGuestForm({ ...guestForm, tagsText: e.target.value })}
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
                <label className="inline-flex items-center gap-1.5 font-semibold">
                  <input
                    type="checkbox"
                    checked={guestForm.consentDataProcessing}
                    onChange={(e) =>
                      setGuestForm({ ...guestForm, consentDataProcessing: e.target.checked })
                    }
                  />
                  Traitement des données accepté
                </label>
                <label className="inline-flex items-center gap-1.5 font-semibold">
                  <input
                    type="checkbox"
                    checked={guestForm.consentMarketing}
                    onChange={(e) =>
                      setGuestForm({ ...guestForm, consentMarketing: e.target.checked })
                    }
                  />
                  Consentement marketing
                </label>
                <div>
                  <label className="block text-[10px] font-bold text-[var(--rm-ink-muted)] mb-0.5">
                    Conservation jusqu’au
                  </label>
                  <input
                    type="date"
                    value={guestForm.retentionUntil}
                    onChange={(e) =>
                      setGuestForm({ ...guestForm, retentionUntil: e.target.value })
                    }
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-2.5 py-1.5"
                  />
                </div>
              </div>

              {canManage && (
                <div className="rounded-xl border border-rose-200 bg-rose-50/50 dark:bg-rose-950/20 p-3 space-y-2">
                  <label className="inline-flex items-center gap-1.5 font-bold text-rose-700 dark:text-rose-300">
                    <input
                      type="checkbox"
                      checked={guestForm.blacklisted}
                      onChange={(e) =>
                        setGuestForm({ ...guestForm, blacklisted: e.target.checked })
                      }
                      className="accent-rose-600"
                    />
                    Placer sur liste noire (réservation bloquée sans dérogation direction)
                  </label>
                  {guestForm.blacklisted && (
                    <input
                      required
                      placeholder="Motif obligatoire de mise sur liste noire *"
                      value={guestForm.blacklistReason}
                      onChange={(e) =>
                        setGuestForm({ ...guestForm, blacklistReason: e.target.value })
                      }
                      className="w-full rounded-xl border border-rose-300 bg-[var(--rm-surface)] px-3 py-2"
                    />
                  )}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 px-5 py-3 border-t border-[var(--rm-border)]">
              <button
                type="button"
                onClick={() => setGuestModal(false)}
                className="rounded-xl border border-[var(--rm-border)] px-3.5 py-2 text-xs font-bold cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[#2E8A73] px-4 py-2 text-xs font-bold text-white hover:bg-[#23725E] cursor-pointer"
              >
                Enregistrer
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Company Modal */}
      {companyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <form
            onSubmit={saveCompany}
            className="w-full max-w-xl rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden shadow-xl my-6"
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--rm-border)]">
              <h3 className="text-sm font-extrabold">
                {editingCompany ? 'Modifier entreprise' : 'Nouveau compte entreprise'}
              </h3>
              <button type="button" onClick={() => setCompanyModal(false)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <input
                  required
                  placeholder="Raison sociale *"
                  value={companyForm.name}
                  onChange={(e) => setCompanyForm({ ...companyForm, name: e.target.value })}
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                />
                <input
                  placeholder="Interlocuteur"
                  value={companyForm.contactName}
                  onChange={(e) =>
                    setCompanyForm({ ...companyForm, contactName: e.target.value })
                  }
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  placeholder="Téléphone"
                  value={companyForm.phone}
                  onChange={(e) => setCompanyForm({ ...companyForm, phone: e.target.value })}
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                />
                <input
                  type="email"
                  placeholder="Email facturation"
                  value={companyForm.email}
                  onChange={(e) => setCompanyForm({ ...companyForm, email: e.target.value })}
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-[var(--rm-ink-muted)] mb-1">
                    Remise négociée (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={companyForm.discountPercent}
                    onChange={(e) =>
                      setCompanyForm({
                        ...companyForm,
                        discountPercent: Number(e.target.value || 0),
                      })
                    }
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-[var(--rm-ink-muted)] mb-1">
                    Plafond crédit (FCFA)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={companyForm.creditLimitXof}
                    onChange={(e) =>
                      setCompanyForm({
                        ...companyForm,
                        creditLimitXof: Number(e.target.value || 0),
                      })
                    }
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-[var(--rm-ink-muted)] mb-1">
                    Délai paiement (j)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={180}
                    value={companyForm.paymentTermsDays}
                    onChange={(e) =>
                      setCompanyForm({
                        ...companyForm,
                        paymentTermsDays: Number(e.target.value || 0),
                      })
                    }
                    className="w-full rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <input
                  placeholder="Réf. contrat"
                  value={companyForm.contractReference}
                  onChange={(e) =>
                    setCompanyForm({ ...companyForm, contractReference: e.target.value })
                  }
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                />
                <input
                  type="date"
                  title="Début contrat"
                  value={companyForm.contractStartDate}
                  onChange={(e) =>
                    setCompanyForm({ ...companyForm, contractStartDate: e.target.value })
                  }
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                />
                <input
                  type="date"
                  title="Fin contrat"
                  value={companyForm.contractEndDate}
                  onChange={(e) =>
                    setCompanyForm({ ...companyForm, contractEndDate: e.target.value })
                  }
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  placeholder="Compte contribuable / RCCM"
                  value={companyForm.taxId}
                  onChange={(e) => setCompanyForm({ ...companyForm, taxId: e.target.value })}
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                />
                <select
                  value={companyForm.contractStatus}
                  onChange={(e) =>
                    setCompanyForm({
                      ...companyForm,
                      contractStatus: e.target.value as HotelContractStatus,
                    })
                  }
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-soft)] px-3 py-2"
                >
                  {Object.entries(HOTEL_CONTRACT_STATUS_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-1.5 font-semibold">
                  <input
                    type="checkbox"
                    checked={companyForm.creditBlockEnabled}
                    onChange={(e) =>
                      setCompanyForm({ ...companyForm, creditBlockEnabled: e.target.checked })
                    }
                  />
                  Bloquer les réservations au-delà du plafond crédit
                </label>
                <label className="inline-flex items-center gap-1.5 font-semibold">
                  <input
                    type="checkbox"
                    checked={companyForm.active}
                    onChange={(e) => setCompanyForm({ ...companyForm, active: e.target.checked })}
                  />
                  Compte actif
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2 px-5 py-3 border-t border-[var(--rm-border)]">
              <button
                type="button"
                onClick={() => setCompanyModal(false)}
                className="rounded-xl border border-[var(--rm-border)] px-3.5 py-2 text-xs font-bold cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[#2E8A73] px-4 py-2 text-xs font-bold text-white hover:bg-[#23725E] cursor-pointer"
              >
                Enregistrer
              </button>
            </div>
          </form>
        </div>
      )}
      <ConfirmDialog
        open={pendingDelete !== null}
        busy={deleting}
        title={
          pendingDelete?.kind === 'guest'
            ? 'Archiver et anonymiser ce client ?'
            : 'Supprimer ce compte entreprise ?'
        }
        description={
          pendingDelete?.kind === 'guest'
            ? `Les données personnelles et documents de « ${pendingDelete.name} » seront anonymisés. L’historique des séjours, la comptabilité et les alertes liste noire seront conservés.`
            : `Confirmez la suppression définitive du compte entreprise « ${pendingDelete?.name || ''} ».`
        }
        confirmLabel={pendingDelete?.kind === 'guest' ? 'Archiver' : 'Supprimer'}
        onCancel={() => {
          if (!deleting) setPendingDelete(null);
        }}
        onConfirm={() => void confirmDeleteAction()}
      />
    </RestaurantLayout>
  );
}
