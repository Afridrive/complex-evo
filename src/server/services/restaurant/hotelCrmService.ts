import crypto from 'node:crypto';
import type { Knex } from 'knex';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { withTransaction } from '../../knex.ts';
import { hasPermission } from '../../rbac.ts';
import { decryptSecret, encryptSecret, isEncryptedSecret } from '../../secrets.ts';
import { broadcastRestaurantEvent } from '../../ws.ts';
import { AppError } from '../errors.ts';
import { assertTenantId } from './shared.ts';
import {
  HOTEL_COMPLAINT_STATUS_LABELS,
  HOTEL_FOLIO_CATEGORY_LABELS,
  HOTEL_LOYALTY_THRESHOLDS,
  type HotelCampaignSegment,
  type HotelCompany,
  type HotelCompanyContract,
  type HotelCompanyDetail360,
  type HotelComplaintCategory,
  type HotelComplaintSeverity,
  type HotelComplaintStatus,
  type HotelContractStatus,
  type HotelCrmAutomationRule,
  type HotelCrmCampaign,
  type HotelCrmOverview,
  type HotelFolioCategory,
  type HotelGuest,
  type HotelGuestAccessLog,
  type HotelGuestAccessType,
  type HotelGuestComplaint,
  type HotelGuestDocType,
  type HotelGuestDocumentMeta,
  type HotelGuestExpenseBreakdown,
  type HotelGuestPreferences,
  type HotelGuestProfile360,
  type HotelIdType,
  type HotelLoyaltyTier,
  type HotelLoyaltyTransaction,
  type HotelLoyaltyTxType,
  type HotelMessageChannel,
  type HotelMessageEventType,
  type HotelMessageLog,
  type HotelNegotiatedRate,
  type HotelPayment,
  type HotelPaymentMethod,
  type HotelStay,
  type HotelStayStatus,
  type HotelVipTier,
} from '../../../shared/hotel.ts';

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

export function toBool(v: unknown, fallback = false): boolean {
  if (v === undefined || v === null) return fallback;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  return String(v) === '1' || String(v).toLowerCase() === 'true';
}

export function maskIdNumber(raw: string | null | undefined): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(8, s.length - 4))}${s.slice(-4)}`;
}

export function encryptSensitiveField(raw: string | null | undefined): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  return encryptSecret(s);
}

export function decryptSensitiveField(value: string | null | undefined): string {
  const s = String(value || '').trim();
  if (!s) return '';
  return isEncryptedSecret(s) ? decryptSecret(s) : s;
}

export function parseJsonObject<T extends object>(raw: unknown, fallback: T): T {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as T;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as T;
      }
    } catch {
      return fallback;
    }
  }
  return fallback;
}

export function parseJsonArray<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as T[];
    } catch {
      return [];
    }
  }
  return [];
}

export function computeLoyaltyTier(points: number): HotelLoyaltyTier {
  const safe = Math.max(0, Math.round(points));
  if (safe >= HOTEL_LOYALTY_THRESHOLDS.PLATINUM) return 'PLATINUM';
  if (safe >= HOTEL_LOYALTY_THRESHOLDS.GOLD) return 'GOLD';
  if (safe >= HOTEL_LOYALTY_THRESHOLDS.SILVER) return 'SILVER';
  return 'BRONZE';
}

const ALLOWED_DOCUMENT_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
  'text/plain',
]);
const MAX_DOCUMENT_DATA_CHARS = 7_000_000; // ~5 MB base64

export function normalizeNegotiatedRates(raw: unknown): HotelNegotiatedRate[] {
  const arr = parseJsonArray<Record<string, unknown>>(raw);
  const out: HotelNegotiatedRate[] = [];
  for (const item of arr) {
    const roomTypeId = String(item.roomTypeId || '').trim();
    const rate = Math.round(Number(item.negotiatedRateXof || 0));
    if (!roomTypeId || !Number.isFinite(rate) || rate < 0) continue;
    const minNights = item.minNights !== undefined ? Math.max(1, Math.round(Number(item.minNights || 1))) : undefined;
    out.push({
      roomTypeId,
      roomTypeName: item.roomTypeName ? String(item.roomTypeName) : undefined,
      negotiatedRateXof: rate,
      minNights,
    });
  }
  return out;
}

export function mapGuestSafeRow(row: Record<string, unknown>, companyName?: string | null): HotelGuest {
  const encrypted = String(row.id_number_encrypted || '').trim();
  const legacyRaw = String(row.id_number || '').trim();
  const masked =
    String(row.id_number_masked || '').trim() ||
    maskIdNumber(encrypted && !isEncryptedSecret(encrypted) ? encrypted : legacyRaw);
  const hasProtectedId = Boolean(encrypted || legacyRaw || masked);
  const vipStatus = toBool(row.vip_status);
  const vipTierRaw = String(row.vip_tier || (vipStatus ? 'GOLD' : 'NONE')).toUpperCase() as HotelVipTier;
  const vipTier: HotelVipTier = ['NONE', 'SILVER', 'GOLD', 'PLATINUM'].includes(vipTierRaw)
    ? vipTierRaw
    : vipStatus
      ? 'GOLD'
      : 'NONE';
  const loyaltyPoints = Math.max(0, Math.round(Number(row.loyalty_points || 0)));
  const loyaltyTierRaw = String(row.loyalty_tier || computeLoyaltyTier(loyaltyPoints)).toUpperCase() as HotelLoyaltyTier;
  const loyaltyTier: HotelLoyaltyTier = ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM'].includes(loyaltyTierRaw)
    ? loyaltyTierRaw
    : computeLoyaltyTier(loyaltyPoints);

  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    companyId: row.company_id ? String(row.company_id) : null,
    companyName: companyName !== undefined ? companyName : row.company_name ? String(row.company_name) : null,
    fullName: String(row.full_name || ''),
    phone: String(row.phone || ''),
    email: String(row.email || ''),
    dateOfBirth: row.date_of_birth ? String(row.date_of_birth) : null,
    address: String(row.address || ''),
    city: String(row.city || ''),
    country: String(row.country || ''),
    idType: String(row.id_type || 'CNI') as HotelIdType,
    // Always return masked ID number in standard list/profile reads
    idNumber: masked,
    idNumberMasked: masked,
    hasProtectedId,
    idExpiryDate: row.id_expiry_date ? String(row.id_expiry_date) : null,
    nationality: String(row.nationality || ''),
    vipStatus: vipStatus || vipTier !== 'NONE',
    vipTier,
    vipNotes: String(row.vip_notes || ''),
    blacklisted: toBool(row.blacklisted),
    blacklistReason: String(row.blacklist_reason || ''),
    blacklistedAt: row.blacklisted_at ? String(row.blacklisted_at) : null,
    blacklistedByUserId: row.blacklisted_by_user_id ? String(row.blacklisted_by_user_id) : null,
    preferences: String(row.preferences || ''),
    preferencesStructured: parseJsonObject<HotelGuestPreferences>(row.preferences_json, {}),
    loyaltyTier,
    loyaltyPoints,
    consentMarketing: toBool(row.consent_marketing, false),
    consentDataProcessing: toBool(row.consent_data_processing, true),
    consentUpdatedAt: row.consent_updated_at ? String(row.consent_updated_at) : null,
    retentionUntil: row.retention_until ? String(row.retention_until) : null,
    anonymizedAt: row.anonymized_at ? String(row.anonymized_at) : null,
    tags: parseJsonArray<string>(row.tags_json).map((t) => String(t).trim()).filter(Boolean),
    notes: String(row.notes || ''),
    staysCount: Number(row.stays_count ?? 0),
    nightsCount: Number(row.nights_count ?? 0),
    totalSpentXof: Math.round(Number(row.total_spent_xof ?? 0)),
    outstandingBalanceXof: Math.round(Number(row.outstanding_balance_xof ?? 0)),
    openComplaintsCount: Number(row.open_complaints_count ?? 0),
    documentsCount: Number(row.documents_count ?? 0),
    lastStayDate: row.last_stay_date ? String(row.last_stay_date) : null,
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

export function mapCompanyExtendedRow(row: Record<string, unknown>): HotelCompany {
  const statusRaw = String(row.contract_status || 'ACTIVE').toUpperCase() as HotelContractStatus;
  const contractStatus: HotelContractStatus = ['DRAFT', 'ACTIVE', 'EXPIRED', 'SUSPENDED'].includes(statusRaw)
    ? statusRaw
    : 'ACTIVE';
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    name: String(row.name),
    contactName: String(row.contact_name || ''),
    email: String(row.email || ''),
    phone: String(row.phone || ''),
    taxId: String(row.tax_id || ''),
    discountPercent: Number(row.discount_percent || 0),
    creditLimitXof: Math.round(Number(row.credit_limit_xof || 0)),
    creditBlockEnabled: toBool(row.credit_block_enabled, true),
    paymentTermsDays: Math.max(0, Math.round(Number(row.payment_terms_days ?? 30))),
    contractStatus,
    contractReference: String(row.contract_reference || ''),
    contractStartDate: row.contract_start_date ? String(row.contract_start_date) : null,
    contractEndDate: row.contract_end_date ? String(row.contract_end_date) : null,
    negotiatedRates: normalizeNegotiatedRates(row.negotiated_rates_json),
    billingAddress: String(row.billing_address || ''),
    notes: String(row.notes || ''),
    active: toBool(row.active, true),
    staysCount: 0,
    guestsCount: 0,
    contractsCount: 0,
    outstandingBalanceXof: 0,
    totalBilledXof: 0,
    creditExceeded: false,
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

// =========================================================================
// 1. JOURNALISATION D'ACCÈS AUX DONNÉES SENSIBLES (SANS PII)
// =========================================================================

export async function logSensitiveGuestAccess(
  trx: Knex.Transaction,
  rid: string,
  auth: AuthContext,
  params: {
    guestId: string | null;
    accessType: HotelGuestAccessType;
    resourceType: string;
    resourceId: string;
    reason?: string;
  },
): Promise<void> {
  if (!(await trx.schema.hasTable('hotel_guest_access_logs'))) return;
  await trx('hotel_guest_access_logs').insert({
    id: newId('hga'),
    restaurant_id: rid,
    guest_id: params.guestId,
    actor_user_id: auth.userId,
    actor_email: auth.email || '',
    actor_role: auth.role || '',
    access_type: params.accessType,
    resource_type: params.resourceType,
    resource_id: params.resourceId,
    reason: String(params.reason || '').trim().slice(0, 240),
    created_at: new Date().toISOString(),
  });
}

// =========================================================================
// 2. CONTRÔLES OBLIGATOIRES : LISTE NOIRE & PLAFOND DE CRÉDIT ENTREPRISE
// =========================================================================

export interface BlacklistOverrideOptions {
  allowBlacklistedOverride?: boolean;
  blacklistOverrideReason?: string;
  stayReferenceHint?: string;
}

export interface BlacklistOverrideResult {
  guestRow: Record<string, unknown>;
  overridden: boolean;
  overrideByUserId: string | null;
  overrideReason: string;
  overrideAt: string | null;
}

export async function assertGuestNotBlacklistedInTrx(
  trx: Knex.Transaction,
  rid: string,
  auth: AuthContext,
  guestId: string,
  options: BlacklistOverrideOptions = {},
): Promise<BlacklistOverrideResult> {
  const guest = (await trx('hotel_guests')
    .where({ id: guestId, restaurant_id: rid })
    .first()) as Record<string, unknown> | undefined;
  if (!guest) {
    throw new AppError(404, 'Fiche client introuvable pour cet établissement.');
  }
  if (guest.anonymized_at) {
    throw new AppError(409, 'Cette fiche client a été anonymisée et ne peut plus être utilisée.');
  }

  const isBlacklisted = toBool(guest.blacklisted);
  if (!isBlacklisted) {
    return {
      guestRow: guest,
      overridden: false,
      overrideByUserId: null,
      overrideReason: '',
      overrideAt: null,
    };
  }

  const blReason = String(guest.blacklist_reason || '').trim();
  const canManage = hasPermission(auth.permissions, 'hotel:manage');

  if (!canManage) {
    throw new AppError(
      403,
      `Réservation bloquée : ce client est sur liste noire${blReason ? ` (${blReason})` : ''}. Seul un responsable (hotel:manage) peut autoriser une dérogation.`,
    );
  }

  if (!options.allowBlacklistedOverride) {
    throw new AppError(
      409,
      `Client sur liste noire${blReason ? ` (${blReason})` : ''}. Activez une dérogation manager motivée pour poursuivre.`,
    );
  }

  const cleanReason = String(options.blacklistOverrideReason || '').trim().slice(0, 240);
  if (cleanReason.length < 5) {
    throw new AppError(
      400,
      'Un motif de dérogation d’au moins 5 caractères est obligatoire pour un client sur liste noire.',
    );
  }

  const now = new Date().toISOString();
  await logSensitiveGuestAccess(trx, rid, auth, {
    guestId,
    accessType: 'OVERRIDE_BLACKLIST',
    resourceType: 'HOTEL_GUEST',
    resourceId: guestId,
    reason: cleanReason,
  });
  await recordAudit(trx, {
    actorUserId: auth.userId,
    actorEmail: auth.email,
    actorRole: auth.role,
    restaurantId: rid,
    action: 'HOTEL_BLACKLIST_OVERRIDE',
    targetType: 'HOTEL_GUEST',
    targetId: guestId,
    details: `Dérogation liste noire accordée${options.stayReferenceHint ? ` (${options.stayReferenceHint})` : ''} — motif: ${cleanReason}`,
  });

  return {
    guestRow: guest,
    overridden: true,
    overrideByUserId: auth.userId,
    overrideReason: cleanReason,
    overrideAt: now,
  };
}

export interface CreditOverrideOptions {
  allowCreditLimitOverride?: boolean;
  creditLimitOverrideReason?: string;
}

export async function assertCompanyCreditLimitInTrx(
  trx: Knex.Transaction,
  rid: string,
  auth: AuthContext,
  companyId: string,
  additionalExposureXof: number,
  excludeStayId?: string | null,
  options: CreditOverrideOptions = {},
): Promise<{ companyRow: Record<string, unknown>; outstandingXof: number; projectedXof: number; overridden: boolean }> {
  const company = (await trx('hotel_companies')
    .where({ id: companyId, restaurant_id: rid })
    .first()) as Record<string, unknown> | undefined;
  if (!company) {
    throw new AppError(404, 'Compte entreprise introuvable pour cet établissement.');
  }
  if (!toBool(company.active, true)) {
    throw new AppError(409, 'Ce compte entreprise est désactivé.');
  }

  let balanceQuery = trx('hotel_stays')
    .where({ restaurant_id: rid, company_id: companyId })
    .whereNotIn('status', ['CANCELLED', 'NO_SHOW']);
  if (excludeStayId) {
    balanceQuery = balanceQuery.whereNot({ id: excludeStayId });
  }
  const stays = (await balanceQuery.select('total_charges_xof', 'total_paid_xof')) as Array<{
    total_charges_xof: number;
    total_paid_xof: number;
  }>;

  const outstandingXof = stays.reduce(
    (sum, s) => sum + Math.max(0, Math.round(Number(s.total_charges_xof || 0) - Number(s.total_paid_xof || 0))),
    0,
  );
  const additional = Math.max(0, Math.round(additionalExposureXof));
  const projectedXof = outstandingXof + additional;
  const limitXof = Math.max(0, Math.round(Number(company.credit_limit_xof || 0)));
  const blockEnabled = toBool(company.credit_block_enabled, true);

  if (limitXof > 0 && blockEnabled && projectedXof > limitXof) {
    const canManage = hasPermission(auth.permissions, 'hotel:manage');
    const msg = `Plafond de crédit dépassé pour ${String(company.name)} : encours projeté ${projectedXof.toLocaleString('fr-FR')} FCFA > plafond ${limitXof.toLocaleString('fr-FR')} FCFA.`;
    if (!canManage) {
      throw new AppError(409, `${msg} Autorisation manager (hotel:manage) requise.`);
    }
    if (!options.allowCreditLimitOverride) {
      throw new AppError(409, `${msg} Activez une dérogation manager motivée pour confirmer.`);
    }
    const cleanReason = String(options.creditLimitOverrideReason || '').trim().slice(0, 240);
    if (cleanReason.length < 5) {
      throw new AppError(
        400,
        'Un motif de dérogation d’au moins 5 caractères est requis pour dépasser le plafond de crédit.',
      );
    }
    await logSensitiveGuestAccess(trx, rid, auth, {
      guestId: null,
      accessType: 'OVERRIDE_CREDIT_LIMIT',
      resourceType: 'HOTEL_COMPANY',
      resourceId: companyId,
      reason: cleanReason,
    });
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'HOTEL_COMPANY_CREDIT_OVERRIDE',
      targetType: 'HOTEL_COMPANY',
      targetId: companyId,
      details: `Dérogation plafond crédit (${projectedXof}/${limitXof} FCFA) — motif: ${cleanReason}`,
    });
    return { companyRow: company, outstandingXof, projectedXof, overridden: true };
  }

  return { companyRow: company, outstandingXof, projectedXof, overridden: false };
}

// =========================================================================
// 3. VUE D'ENSEMBLE CRM
// =========================================================================

export async function getCrmOverview(rid: string): Promise<HotelCrmOverview> {
  assertTenantId(rid);
  const today = new Date().toISOString().slice(0, 10);

  return withTransaction(async (trx) => {
    const guests = (await trx('hotel_guests')
      .where({ restaurant_id: rid })
      .select(
        'vip_status',
        'vip_tier',
        'blacklisted',
        'consent_marketing',
        'loyalty_tier',
        'loyalty_points',
        'retention_until',
        'anonymized_at',
      )) as Array<Record<string, unknown>>;

    let vipGuests = 0;
    let blacklistedGuests = 0;
    let consentedMarketingGuests = 0;
    let retentionDueCount = 0;
    let totalLoyaltyPoints = 0;
    const loyaltyByTier: Record<HotelLoyaltyTier, number> = {
      BRONZE: 0,
      SILVER: 0,
      GOLD: 0,
      PLATINUM: 0,
    };

    for (const g of guests) {
      const isAnon = Boolean(g.anonymized_at);
      if (!isAnon && (toBool(g.vip_status) || String(g.vip_tier || 'NONE') !== 'NONE')) {
        vipGuests += 1;
      }
      if (toBool(g.blacklisted)) blacklistedGuests += 1;
      if (!isAnon && toBool(g.consent_marketing)) consentedMarketingGuests += 1;
      if (!isAnon && g.retention_until && String(g.retention_until) <= today) {
        retentionDueCount += 1;
      }
      const pts = Math.max(0, Math.round(Number(g.loyalty_points || 0)));
      totalLoyaltyPoints += pts;
      const tier = String(g.loyalty_tier || computeLoyaltyTier(pts)).toUpperCase() as HotelLoyaltyTier;
      if (tier in loyaltyByTier) {
        loyaltyByTier[tier] += 1;
      } else {
        loyaltyByTier.BRONZE += 1;
      }
    }

    const companies = (await trx('hotel_companies')
      .where({ restaurant_id: rid, active: 1 })
      .select('id', 'credit_limit_xof')) as Array<{ id: string; credit_limit_xof: number }>;

    const companyStays = (await trx('hotel_stays')
      .where({ restaurant_id: rid })
      .whereNotNull('company_id')
      .whereNotIn('status', ['CANCELLED', 'NO_SHOW'])
      .select('company_id', 'total_charges_xof', 'total_paid_xof')) as Array<{
      company_id: string;
      total_charges_xof: number;
      total_paid_xof: number;
    }>;

    const outstandingByComp = new Map<string, number>();
    for (const s of companyStays) {
      const prev = outstandingByComp.get(s.company_id) || 0;
      outstandingByComp.set(
        s.company_id,
        prev + Math.max(0, Math.round(Number(s.total_charges_xof || 0) - Number(s.total_paid_xof || 0))),
      );
    }
    let creditExceededCompanies = 0;
    for (const c of companies) {
      const lim = Math.round(Number(c.credit_limit_xof || 0));
      if (lim > 0 && (outstandingByComp.get(c.id) || 0) > lim) {
        creditExceededCompanies += 1;
      }
    }

    const openComplaintsRow = (await trx('hotel_guest_complaints')
      .where({ restaurant_id: rid })
      .whereIn('status', ['OPEN', 'IN_PROGRESS'])
      .count<{ cnt: string | number }>('* as cnt')
      .first()) || { cnt: 0 };

    const campaignsSentRow = (await trx('hotel_crm_campaigns')
      .where({ restaurant_id: rid, status: 'SENT' })
      .count<{ cnt: string | number }>('* as cnt')
      .first()) || { cnt: 0 };

    const messagesRow = (await trx('hotel_messages')
      .where({ restaurant_id: rid })
      .count<{ cnt: string | number }>('* as cnt')
      .first()) || { cnt: 0 };

    return {
      totalGuests: guests.filter((g) => !g.anonymized_at).length,
      vipGuests,
      blacklistedGuests,
      consentedMarketingGuests,
      retentionDueCount,
      activeCompanies: companies.length,
      creditExceededCompanies,
      openComplaintsCount: Number(openComplaintsRow.cnt || 0),
      totalLoyaltyPoints,
      campaignsSentCount: Number(campaignsSentRow.cnt || 0),
      messagesCount: Number(messagesRow.cnt || 0),
      loyaltyByTier,
    };
  });
}

// =========================================================================
// 4. FICHE CLIENT 360° & CONSULTATION SENSIBLE PROTÉGÉE
// =========================================================================

function mapStayRowBasic(row: Record<string, unknown>): HotelStay {
  const charges = Math.round(Number(row.total_charges_xof || 0));
  const paid = Math.round(Number(row.total_paid_xof || 0));
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    roomId: String(row.room_id),
    roomNumber: row.room_number ? String(row.room_number) : undefined,
    roomTypeId: String(row.room_type_id),
    roomTypeName: row.room_type_name ? String(row.room_type_name) : undefined,
    reference: String(row.reference),
    guestName: String(row.guest_name),
    guestPhone: String(row.guest_phone || ''),
    guestEmail: String(row.guest_email || ''),
    guestIdType: String(row.guest_id_type || ''),
    guestIdNumber: maskIdNumber(String(row.guest_id_number || '')),
    adults: Math.round(Number(row.adults || 1)),
    children: Math.round(Number(row.children || 0)),
    checkInDate: String(row.check_in_date),
    checkOutDate: String(row.check_out_date),
    actualCheckInAt: row.actual_check_in_at ? String(row.actual_check_in_at) : null,
    actualCheckOutAt: row.actual_check_out_at ? String(row.actual_check_out_at) : null,
    nightlyRateXof: Math.round(Number(row.nightly_rate_xof || 0)),
    nightsCount: Math.max(1, Math.round(Number(row.nights_count || 1))),
    status: String(row.status) as HotelStayStatus,
    source: String(row.source || 'DIRECT'),
    boardPlan: String(row.board_plan || 'RO') as 'RO' | 'BB' | 'HB' | 'FB',
    guestId: row.guest_id ? String(row.guest_id) : null,
    companyId: row.company_id ? String(row.company_id) : null,
    promoCode: String(row.promo_code || ''),
    discountXof: Math.round(Number(row.discount_xof || 0)),
    notes: String(row.notes || ''),
    totalChargesXof: charges,
    totalPaidXof: paid,
    balanceDueXof: Math.max(0, charges - paid),
    blacklistOverrideByUserId: row.blacklist_override_by_user_id ? String(row.blacklist_override_by_user_id) : null,
    blacklistOverrideReason: String(row.blacklist_override_reason || ''),
    blacklistOverrideAt: row.blacklist_override_at ? String(row.blacklist_override_at) : null,
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function mapDocumentMetaRow(row: Record<string, unknown>): HotelGuestDocumentMeta {
  const encDocNum = String(row.doc_number_encrypted || '').trim();
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    guestId: String(row.guest_id),
    docType: String(row.doc_type || 'CNI') as HotelGuestDocType,
    docNumberMasked: String(row.doc_number_masked || (encDocNum ? '••••' : '')),
    issuingCountry: String(row.issuing_country || ''),
    issuedDate: row.issued_date ? String(row.issued_date) : null,
    expiryDate: row.expiry_date ? String(row.expiry_date) : null,
    fileName: String(row.file_name || ''),
    mimeType: String(row.mime_type || ''),
    hasFile: Boolean(String(row.file_data_encrypted || '').trim()),
    verified: toBool(row.verified),
    notes: String(row.notes || ''),
    uploadedByUserId: row.uploaded_by_user_id ? String(row.uploaded_by_user_id) : null,
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function mapComplaintRow(row: Record<string, unknown>): HotelGuestComplaint {
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    guestId: String(row.guest_id),
    guestName: row.guest_name ? String(row.guest_name) : undefined,
    stayId: row.stay_id ? String(row.stay_id) : null,
    stayReference: row.stay_reference ? String(row.stay_reference) : null,
    roomId: row.room_id ? String(row.room_id) : null,
    roomNumber: row.room_number ? String(row.room_number) : null,
    category: String(row.category || 'OTHER') as HotelComplaintCategory,
    severity: String(row.severity || 'MEDIUM') as HotelComplaintSeverity,
    status: String(row.status || 'OPEN') as HotelComplaintStatus,
    subject: String(row.subject || ''),
    description: String(row.description || ''),
    resolutionNotes: String(row.resolution_notes || ''),
    compensationXof: Math.round(Number(row.compensation_xof || 0)),
    assignedTo: String(row.assigned_to || ''),
    reportedAt: String(row.reported_at || ''),
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function mapLoyaltyRow(row: Record<string, unknown>): HotelLoyaltyTransaction {
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    guestId: String(row.guest_id),
    guestName: row.guest_name ? String(row.guest_name) : undefined,
    stayId: row.stay_id ? String(row.stay_id) : null,
    txType: String(row.tx_type || 'ADJUST') as HotelLoyaltyTxType,
    pointsDelta: Math.round(Number(row.points_delta || 0)),
    balanceAfter: Math.round(Number(row.balance_after || 0)),
    reason: String(row.reason || ''),
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    createdAt: String(row.created_at || ''),
  };
}

function mapAccessLogRow(row: Record<string, unknown>): HotelGuestAccessLog {
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    guestId: row.guest_id ? String(row.guest_id) : null,
    actorUserId: String(row.actor_user_id || ''),
    actorEmail: String(row.actor_email || ''),
    actorRole: String(row.actor_role || ''),
    accessType: String(row.access_type) as HotelGuestAccessType,
    resourceType: String(row.resource_type || ''),
    resourceId: String(row.resource_id || ''),
    reason: String(row.reason || ''),
    createdAt: String(row.created_at || ''),
  };
}

function mapMessageRowBasic(row: Record<string, unknown>): HotelMessageLog {
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    stayId: row.stay_id ? String(row.stay_id) : null,
    guestId: row.guest_id ? String(row.guest_id) : null,
    companyId: row.company_id ? String(row.company_id) : null,
    campaignId: row.campaign_id ? String(row.campaign_id) : null,
    channel: String(row.channel || 'WHATSAPP') as HotelMessageChannel,
    eventType: String(row.event_type || 'CUSTOM') as HotelMessageEventType,
    recipient: String(row.recipient || ''),
    subject: String(row.subject || ''),
    body: String(row.body || ''),
    status: String(row.status || 'LOGGED') as 'SENT' | 'LOGGED',
    createdAt: String(row.created_at || ''),
  };
}

export async function getGuestProfile360(
  rid: string,
  auth: AuthContext,
  guestId: string,
): Promise<HotelGuestProfile360> {
  assertTenantId(rid);
  const canManage = hasPermission(auth.permissions, 'hotel:manage');

  return withTransaction(async (trx) => {
    const guestRow = (await trx('hotel_guests')
      .where({ id: guestId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!guestRow) {
      throw new AppError(404, 'Fiche client introuvable pour cet établissement.');
    }

    let company: HotelCompany | null = null;
    if (guestRow.company_id) {
      const compRow = (await trx('hotel_companies')
        .where({ id: String(guestRow.company_id), restaurant_id: rid })
        .first()) as Record<string, unknown> | undefined;
      if (compRow) {
        company = mapCompanyExtendedRow(compRow);
      }
    }

    const stayRows = (await trx('hotel_stays as s')
      .leftJoin('hotel_rooms as r', 'r.id', 's.room_id')
      .leftJoin('hotel_room_types as rt', 'rt.id', 's.room_type_id')
      .where({ 's.restaurant_id': rid, 's.guest_id': guestId })
      .select('s.*', 'r.number as room_number', 'rt.name as room_type_name')
      .orderBy('s.check_in_date', 'desc')) as Array<Record<string, unknown>>;

    const stayIds = stayRows.map((s) => String(s.id));
    const stays = stayRows.map(mapStayRowBasic);

    let folioRows: Array<Record<string, unknown>> = [];
    let paymentRows: Array<Record<string, unknown>> = [];
    const stayRefMap = new Map(stays.map((s) => [s.id, s.reference]));
    if (stayIds.length > 0) {
      folioRows = (await trx('hotel_folio_items')
        .where({ restaurant_id: rid })
        .whereIn('stay_id', stayIds)) as Array<Record<string, unknown>>;
      paymentRows = (await trx('hotel_payments')
        .where({ restaurant_id: rid })
        .whereIn('stay_id', stayIds)
        .orderBy('created_at', 'desc')) as Array<Record<string, unknown>>;
    }

    const expMap = new Map<HotelFolioCategory, { amountXof: number; count: number }>();
    for (const f of folioRows) {
      const cat = String(f.category || 'OTHER') as HotelFolioCategory;
      const prev = expMap.get(cat) || { amountXof: 0, count: 0 };
      prev.amountXof += Math.round(Number(f.total_xof || 0));
      prev.count += 1;
      expMap.set(cat, prev);
    }
    const expensesByCategory: HotelGuestExpenseBreakdown[] = Array.from(expMap.entries())
      .map(([category, v]) => ({
        category,
        label: HOTEL_FOLIO_CATEGORY_LABELS[category] || category,
        amountXof: v.amountXof,
        count: v.count,
      }))
      .sort((a, b) => b.amountXof - a.amountXof);

    const payments: Array<HotelPayment & { stayReference?: string }> = paymentRows.map((p) => ({
      id: String(p.id),
      restaurantId: String(p.restaurant_id),
      stayId: String(p.stay_id),
      stayReference: stayRefMap.get(String(p.stay_id)),
      amountXof: Math.round(Number(p.amount_xof || 0)),
      method: String(p.method || 'CASH') as HotelPaymentMethod,
      reference: String(p.reference || ''),
      notes: String(p.notes || ''),
      receivedByUserId: p.received_by_user_id ? String(p.received_by_user_id) : null,
      createdAt: String(p.created_at || ''),
    }));

    const docRows = (await trx('hotel_guest_documents')
      .where({ restaurant_id: rid, guest_id: guestId })
      .orderBy('created_at', 'desc')) as Array<Record<string, unknown>>;
    const documents = docRows.map(mapDocumentMetaRow);

    const complaintRows = (await trx('hotel_guest_complaints as c')
      .leftJoin('hotel_stays as s', 's.id', 'c.stay_id')
      .leftJoin('hotel_rooms as r', 'r.id', 'c.room_id')
      .where({ 'c.restaurant_id': rid, 'c.guest_id': guestId })
      .select('c.*', 's.reference as stay_reference', 'r.number as room_number')
      .orderBy('c.reported_at', 'desc')) as Array<Record<string, unknown>>;
    const complaints = complaintRows.map(mapComplaintRow);

    const loyaltyRows = (await trx('hotel_loyalty_transactions')
      .where({ restaurant_id: rid, guest_id: guestId })
      .orderBy('created_at', 'desc')
      .limit(100)) as Array<Record<string, unknown>>;
    const loyaltyTransactions = loyaltyRows.map(mapLoyaltyRow);

    let msgQuery = trx('hotel_messages')
      .where({ restaurant_id: rid })
      .andWhere((qb) => {
        qb.where('guest_id', guestId);
        if (stayIds.length > 0) {
          qb.orWhereIn('stay_id', stayIds);
        }
      })
      .orderBy('created_at', 'desc')
      .limit(100);
    const msgRows = (await msgQuery) as Array<Record<string, unknown>>;
    const messages = msgRows.map(mapMessageRowBasic);

    let accessLogs: HotelGuestAccessLog[] | undefined;
    if (canManage) {
      const logRows = (await trx('hotel_guest_access_logs')
        .where({ restaurant_id: rid, guest_id: guestId })
        .orderBy('created_at', 'desc')
        .limit(100)) as Array<Record<string, unknown>>;
      accessLogs = logRows.map(mapAccessLogRow);
    }

    const activeStays = stays.filter((s) => s.status !== 'CANCELLED' && s.status !== 'NO_SHOW');
    const completedStays = stays.filter((s) => s.status === 'CHECKED_OUT');
    const cancelledCount = stays.filter((s) => s.status === 'CANCELLED').length;
    const noShowCount = stays.filter((s) => s.status === 'NO_SHOW').length;
    const totalNights = activeStays.reduce((sum, s) => sum + s.nightsCount, 0);
    const totalSpentXof = activeStays.reduce((sum, s) => sum + s.totalChargesXof, 0);
    const totalPaidXof = activeStays.reduce((sum, s) => sum + s.totalPaidXof, 0);
    const outstandingBalanceXof = activeStays.reduce((sum, s) => sum + s.balanceDueXof, 0);
    const roomTypeCounts = new Map<string, number>();
    for (const s of activeStays) {
      if (s.roomTypeName) {
        roomTypeCounts.set(s.roomTypeName, (roomTypeCounts.get(s.roomTypeName) || 0) + 1);
      }
    }
    let favoriteRoomTypeName: string | null = null;
    let bestCount = 0;
    for (const [name, cnt] of roomTypeCounts.entries()) {
      if (cnt > bestCount) {
        bestCount = cnt;
        favoriteRoomTypeName = name;
      }
    }

    const guest = mapGuestSafeRow(guestRow, company?.name || null);
    guest.staysCount = activeStays.length;
    guest.nightsCount = totalNights;
    guest.totalSpentXof = totalSpentXof;
    guest.outstandingBalanceXof = outstandingBalanceXof;
    guest.openComplaintsCount = complaints.filter((c) => c.status === 'OPEN' || c.status === 'IN_PROGRESS').length;
    guest.documentsCount = documents.length;
    guest.lastStayDate = activeStays[0]?.checkInDate || null;

    return {
      guest,
      company,
      stats: {
        staysCount: activeStays.length,
        completedStaysCount: completedStays.length,
        cancelledCount,
        noShowCount,
        totalNights,
        totalSpentXof,
        totalPaidXof,
        outstandingBalanceXof,
        avgSpendPerStayXof: activeStays.length > 0 ? Math.round(totalSpentXof / activeStays.length) : 0,
        lastStayDate: activeStays[0]?.checkInDate || null,
        favoriteRoomTypeName,
      },
      stays,
      expensesByCategory,
      payments,
      documents,
      complaints,
      loyaltyTransactions,
      messages,
      accessLogs,
    };
  });
}

export async function revealGuestSensitiveData(
  rid: string,
  auth: AuthContext,
  guestId: string,
  reason: string,
): Promise<{ guestId: string; idType: HotelIdType; idNumber: string; idExpiryDate: string | null }> {
  assertTenantId(rid);
  if (!hasPermission(auth.permissions, 'hotel:manage')) {
    throw new AppError(403, 'Droit hotel:manage requis pour consulter un numéro de pièce complet.');
  }
  const cleanReason = reason.trim().slice(0, 240);
  if (cleanReason.length < 3) {
    throw new AppError(400, 'Veuillez indiquer le motif de consultation.');
  }

  return withTransaction(async (trx) => {
    const row = (await trx('hotel_guests')
      .where({ id: guestId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!row) throw new AppError(404, 'Fiche client introuvable.');

    const enc = String(row.id_number_encrypted || '').trim();
    const raw = enc ? decryptSensitiveField(enc) : String(row.id_number || '').trim();

    await logSensitiveGuestAccess(trx, rid, auth, {
      guestId,
      accessType: 'VIEW_ID_NUMBER',
      resourceType: 'HOTEL_GUEST',
      resourceId: guestId,
      reason: cleanReason,
    });
    // Record PII-free audit event (never log the revealed ID number)
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'HOTEL_GUEST_ID_REVEALED',
      targetType: 'HOTEL_GUEST',
      targetId: guestId,
      details: `Consultation n° pièce autorisée — motif: ${cleanReason}`,
    });

    return {
      guestId,
      idType: String(row.id_type || 'CNI') as HotelIdType,
      idNumber: raw,
      idExpiryDate: row.id_expiry_date ? String(row.id_expiry_date) : null,
    };
  });
}

// =========================================================================
// 5. DOCUMENTS D'IDENTITÉ PROTÉGÉS
// =========================================================================

export async function listGuestDocuments(rid: string, guestId: string): Promise<HotelGuestDocumentMeta[]> {
  assertTenantId(rid);
  return withTransaction(async (trx) => {
    const guest = await trx('hotel_guests').where({ id: guestId, restaurant_id: rid }).first();
    if (!guest) throw new AppError(404, 'Fiche client introuvable.');
    const rows = (await trx('hotel_guest_documents')
      .where({ restaurant_id: rid, guest_id: guestId })
      .orderBy('created_at', 'desc')) as Array<Record<string, unknown>>;
    return rows.map(mapDocumentMetaRow);
  });
}

export async function createGuestDocument(
  rid: string,
  auth: AuthContext,
  guestId: string,
  input: {
    docType: HotelGuestDocType;
    docNumber?: string;
    issuingCountry?: string;
    issuedDate?: string | null;
    expiryDate?: string | null;
    fileName?: string;
    mimeType?: string;
    fileDataUrl?: string;
    verified?: boolean;
    notes?: string;
  },
): Promise<HotelGuestDocumentMeta> {
  assertTenantId(rid);
  const fileData = (input.fileDataUrl || '').trim();
  const mime = (input.mimeType || '').trim().toLowerCase();
  if (fileData) {
    if (fileData.length > MAX_DOCUMENT_DATA_CHARS) {
      throw new AppError(400, 'Le document dépasse la taille maximale autorisée (5 Mo).');
    }
    const isDataUrl = fileData.startsWith('data:');
    if (isDataUrl) {
      const semiIdx = fileData.indexOf(';');
      const detectedMime = semiIdx > 5 ? fileData.slice(5, semiIdx).toLowerCase() : '';
      if (!ALLOWED_DOCUMENT_MIMES.has(detectedMime)) {
        throw new AppError(400, 'Format de fichier non autorisé (PNG, JPEG, WebP, PDF ou texte uniquement).');
      }
    } else if (mime && !ALLOWED_DOCUMENT_MIMES.has(mime)) {
      throw new AppError(400, 'Format de fichier non autorisé (PNG, JPEG, WebP, PDF ou texte uniquement).');
    }
  }

  const now = new Date().toISOString();
  const id = newId('hgd');
  const rawDocNum = (input.docNumber || '').trim();
  const row = {
    id,
    restaurant_id: rid,
    guest_id: guestId,
    doc_type: input.docType,
    doc_number_encrypted: rawDocNum ? encryptSensitiveField(rawDocNum) : '',
    doc_number_masked: maskIdNumber(rawDocNum),
    issuing_country: (input.issuingCountry || '').trim().slice(0, 80),
    issued_date: input.issuedDate || null,
    expiry_date: input.expiryDate || null,
    file_name: (input.fileName || '').trim().slice(0, 200),
    mime_type: mime,
    file_data_encrypted: fileData ? encryptSensitiveField(fileData) : '',
    verified: input.verified ? 1 : 0,
    notes: (input.notes || '').trim().slice(0, 500),
    uploaded_by_user_id: auth.userId,
    created_at: now,
    updated_at: now,
  };

  await withTransaction(async (trx) => {
    const guest = await trx('hotel_guests').where({ id: guestId, restaurant_id: rid }).first();
    if (!guest) throw new AppError(404, 'Fiche client introuvable.');
    await trx('hotel_guest_documents').insert(row);
    // Record PII-free audit entry
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'HOTEL_GUEST_DOCUMENT_ADDED',
      targetType: 'HOTEL_GUEST_DOCUMENT',
      targetId: id,
      details: `Document ${input.docType} ajouté pour fiche ${guestId}`,
    });
  });

  return mapDocumentMetaRow(row);
}

export async function accessGuestDocument(
  rid: string,
  auth: AuthContext,
  guestId: string,
  docId: string,
  input: { mode: 'VIEW' | 'DOWNLOAD'; reason: string },
): Promise<{
  document: HotelGuestDocumentMeta;
  docNumber: string;
  fileDataUrl: string;
}> {
  assertTenantId(rid);
  if (!hasPermission(auth.permissions, 'hotel:manage')) {
    throw new AppError(403, 'Droit hotel:manage requis pour consulter ou télécharger un document d’identité.');
  }
  const cleanReason = input.reason.trim().slice(0, 240);
  if (cleanReason.length < 3) {
    throw new AppError(400, 'Veuillez préciser le motif de consultation du document.');
  }

  return withTransaction(async (trx) => {
    const row = (await trx('hotel_guest_documents')
      .where({ id: docId, guest_id: guestId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!row) throw new AppError(404, 'Document introuvable pour ce client.');

    await logSensitiveGuestAccess(trx, rid, auth, {
      guestId,
      accessType: input.mode === 'DOWNLOAD' ? 'DOWNLOAD_DOCUMENT' : 'VIEW_DOCUMENT',
      resourceType: 'HOTEL_GUEST_DOCUMENT',
      resourceId: docId,
      reason: cleanReason,
    });
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'HOTEL_GUEST_DOCUMENT_ACCESSED',
      targetType: 'HOTEL_GUEST_DOCUMENT',
      targetId: docId,
      details: `Accès ${input.mode} (${String(row.doc_type)}) — motif: ${cleanReason}`,
    });

    return {
      document: mapDocumentMetaRow(row),
      docNumber: decryptSensitiveField(String(row.doc_number_encrypted || '')),
      fileDataUrl: decryptSensitiveField(String(row.file_data_encrypted || '')),
    };
  });
}

export async function deleteGuestDocument(
  rid: string,
  auth: AuthContext,
  guestId: string,
  docId: string,
): Promise<void> {
  assertTenantId(rid);
  if (!hasPermission(auth.permissions, 'hotel:manage')) {
    throw new AppError(403, 'Droit hotel:manage requis pour supprimer un document protégé.');
  }
  await withTransaction(async (trx) => {
    const existing = await trx('hotel_guest_documents')
      .where({ id: docId, guest_id: guestId, restaurant_id: rid })
      .first();
    if (!existing) throw new AppError(404, 'Document introuvable.');
    await trx('hotel_guest_documents')
      .where({ id: docId, guest_id: guestId, restaurant_id: rid })
      .del();
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'HOTEL_GUEST_DOCUMENT_DELETED',
      targetType: 'HOTEL_GUEST_DOCUMENT',
      targetId: docId,
      details: `Document supprimé pour fiche ${guestId}`,
    });
  });
}

// =========================================================================
// 6. RÉCLAMATIONS CLIENTS
// =========================================================================

export async function listGuestComplaints(
  rid: string,
  filters: { guestId?: string; status?: string; severity?: string } = {},
): Promise<HotelGuestComplaint[]> {
  assertTenantId(rid);
  return withTransaction(async (trx) => {
    let query = trx('hotel_guest_complaints as c')
      .leftJoin('hotel_guests as g', 'g.id', 'c.guest_id')
      .leftJoin('hotel_stays as s', 's.id', 'c.stay_id')
      .leftJoin('hotel_rooms as r', 'r.id', 'c.room_id')
      .where({ 'c.restaurant_id': rid })
      .select('c.*', 'g.full_name as guest_name', 's.reference as stay_reference', 'r.number as room_number')
      .orderBy('c.reported_at', 'desc');
    if (filters.guestId) query = query.andWhere('c.guest_id', filters.guestId);
    if (filters.status) query = query.andWhere('c.status', filters.status);
    if (filters.severity) query = query.andWhere('c.severity', filters.severity);
    const rows = (await query) as Array<Record<string, unknown>>;
    return rows.map(mapComplaintRow);
  });
}

export async function createGuestComplaint(
  rid: string,
  auth: AuthContext,
  input: {
    guestId: string;
    stayId?: string | null;
    roomId?: string | null;
    category: HotelComplaintCategory;
    severity?: HotelComplaintSeverity;
    subject: string;
    description?: string;
    compensationXof?: number;
    assignedTo?: string;
  },
): Promise<HotelGuestComplaint> {
  assertTenantId(rid);
  const now = new Date().toISOString();
  const id = newId('hcm');
  const row = await withTransaction(async (trx) => {
    const guest = await trx('hotel_guests').where({ id: input.guestId, restaurant_id: rid }).first();
    if (!guest) throw new AppError(404, 'Fiche client introuvable.');
    if (input.stayId) {
      const stay = await trx('hotel_stays').where({ id: input.stayId, restaurant_id: rid }).first();
      if (!stay) throw new AppError(404, 'Séjour introuvable.');
    }
    if (input.roomId) {
      const room = await trx('hotel_rooms').where({ id: input.roomId, restaurant_id: rid }).first();
      if (!room) throw new AppError(404, 'Chambre introuvable.');
    }

    await trx('hotel_guest_complaints').insert({
      id,
      restaurant_id: rid,
      guest_id: input.guestId,
      stay_id: input.stayId || null,
      room_id: input.roomId || null,
      category: input.category,
      severity: input.severity || 'MEDIUM',
      status: 'OPEN',
      subject: input.subject.trim().slice(0, 200),
      description: (input.description || '').trim(),
      resolution_notes: '',
      compensation_xof: Math.max(0, Math.round(input.compensationXof || 0)),
      assigned_to: (input.assignedTo || '').trim().slice(0, 160),
      reported_at: now,
      resolved_at: null,
      created_by_user_id: auth.userId,
      created_at: now,
      updated_at: now,
    });
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'HOTEL_COMPLAINT_CREATED',
      targetType: 'HOTEL_COMPLAINT',
      targetId: id,
      details: `Réclamation ${input.category} (${input.severity || 'MEDIUM'}) — fiche ${input.guestId}`,
    });
    return (await trx('hotel_guest_complaints as c')
      .leftJoin('hotel_guests as g', 'g.id', 'c.guest_id')
      .leftJoin('hotel_stays as s', 's.id', 'c.stay_id')
      .leftJoin('hotel_rooms as r', 'r.id', 'c.room_id')
      .where({ 'c.id': id, 'c.restaurant_id': rid })
      .select('c.*', 'g.full_name as guest_name', 's.reference as stay_reference', 'r.number as room_number')
      .first()) as Record<string, unknown>;
  });

  broadcastRestaurantEvent(rid, 'hotel:updated', { scope: 'crm', id });
  return mapComplaintRow(row);
}

export async function updateGuestComplaint(
  rid: string,
  auth: AuthContext,
  id: string,
  input: Partial<{
    category: HotelComplaintCategory;
    severity: HotelComplaintSeverity;
    status: HotelComplaintStatus;
    subject: string;
    description: string;
    resolutionNotes: string;
    compensationXof: number;
    assignedTo: string;
  }>,
): Promise<HotelGuestComplaint> {
  assertTenantId(rid);
  const now = new Date().toISOString();
  const row = await withTransaction(async (trx) => {
    const existing = (await trx('hotel_guest_complaints')
      .where({ id, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!existing) throw new AppError(404, 'Réclamation introuvable.');

    const patch: Record<string, unknown> = { updated_at: now };
    if (input.category !== undefined) patch.category = input.category;
    if (input.severity !== undefined) patch.severity = input.severity;
    if (input.subject !== undefined) patch.subject = input.subject.trim().slice(0, 200);
    if (input.description !== undefined) patch.description = input.description.trim();
    if (input.resolutionNotes !== undefined) patch.resolution_notes = input.resolutionNotes.trim();
    if (input.compensationXof !== undefined) patch.compensation_xof = Math.max(0, Math.round(input.compensationXof));
    if (input.assignedTo !== undefined) patch.assigned_to = input.assignedTo.trim().slice(0, 160);
    if (input.status !== undefined) {
      patch.status = input.status;
      if ((input.status === 'RESOLVED' || input.status === 'CLOSED') && !existing.resolved_at) {
        patch.resolved_at = now;
      } else if (input.status === 'OPEN' || input.status === 'IN_PROGRESS') {
        patch.resolved_at = null;
      }
    }

    await trx('hotel_guest_complaints').where({ id, restaurant_id: rid }).update(patch);
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'HOTEL_COMPLAINT_UPDATED',
      targetType: 'HOTEL_COMPLAINT',
      targetId: id,
      details: `Statut: ${HOTEL_COMPLAINT_STATUS_LABELS[(input.status || String(existing.status)) as HotelComplaintStatus] || String(existing.status)}`,
    });
    return (await trx('hotel_guest_complaints as c')
      .leftJoin('hotel_guests as g', 'g.id', 'c.guest_id')
      .leftJoin('hotel_stays as s', 's.id', 'c.stay_id')
      .leftJoin('hotel_rooms as r', 'r.id', 'c.room_id')
      .where({ 'c.id': id, 'c.restaurant_id': rid })
      .select('c.*', 'g.full_name as guest_name', 's.reference as stay_reference', 'r.number as room_number')
      .first()) as Record<string, unknown>;
  });

  broadcastRestaurantEvent(rid, 'hotel:updated', { scope: 'crm', id });
  return mapComplaintRow(row);
}

export async function deleteGuestComplaint(rid: string, auth: AuthContext, id: string): Promise<void> {
  assertTenantId(rid);
  await withTransaction(async (trx) => {
    const existing = await trx('hotel_guest_complaints').where({ id, restaurant_id: rid }).first();
    if (!existing) throw new AppError(404, 'Réclamation introuvable.');
    await trx('hotel_guest_complaints').where({ id, restaurant_id: rid }).del();
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'HOTEL_COMPLAINT_DELETED',
      targetType: 'HOTEL_COMPLAINT',
      targetId: id,
      details: 'Réclamation supprimée',
    });
  });
}

// =========================================================================
// 7. PROGRAMME DE FIDÉLITÉ
// =========================================================================

export async function awardStayLoyaltyPointsInTrx(
  trx: Knex.Transaction,
  rid: string,
  auth: AuthContext,
  stayId: string,
  guestId: string,
  paidAmountXof: number,
  stayReference: string,
): Promise<{ pointsEarned: number; upgradedTo: HotelLoyaltyTier | null }> {
  const existingTx = await trx('hotel_loyalty_transactions')
    .where({ restaurant_id: rid, stay_id: stayId, tx_type: 'EARN' })
    .first();
  if (existingTx) {
    return { pointsEarned: 0, upgradedTo: null };
  }

  const pointsEarned = Math.floor(Math.max(0, paidAmountXof) / 1000);
  if (pointsEarned <= 0) {
    return { pointsEarned: 0, upgradedTo: null };
  }

  const guest = (await trx('hotel_guests')
    .where({ id: guestId, restaurant_id: rid })
    .first()) as Record<string, unknown> | undefined;
  if (!guest || guest.anonymized_at) {
    return { pointsEarned: 0, upgradedTo: null };
  }

  const prevPoints = Math.max(0, Math.round(Number(guest.loyalty_points || 0)));
  const prevTier = computeLoyaltyTier(prevPoints);
  const newPoints = prevPoints + pointsEarned;
  const newTier = computeLoyaltyTier(newPoints);
  const now = new Date().toISOString();

  await trx('hotel_guests')
    .where({ id: guestId, restaurant_id: rid })
    .update({ loyalty_points: newPoints, loyalty_tier: newTier, updated_at: now });

  await trx('hotel_loyalty_transactions').insert({
    id: newId('hlt'),
    restaurant_id: rid,
    guest_id: guestId,
    stay_id: stayId,
    tx_type: 'EARN',
    points_delta: pointsEarned,
    balance_after: newPoints,
    reason: `Points séjour ${stayReference}`,
    created_by_user_id: auth.userId,
    created_at: now,
  });

  const upgradedTo = newTier !== prevTier ? newTier : null;
  if (upgradedTo) {
    await triggerAutomaticNotification(trx, rid, 'LOYALTY_UPGRADE', {
      guestId,
      stayId,
      guestName: String(guest.full_name || ''),
      guestEmail: String(guest.email || ''),
      guestPhone: String(guest.phone || ''),
      loyaltyTier: upgradedTo,
      loyaltyPoints: newPoints,
    });
  }

  return { pointsEarned, upgradedTo };
}

export async function listLoyaltyTransactions(
  rid: string,
  guestId?: string,
): Promise<HotelLoyaltyTransaction[]> {
  assertTenantId(rid);
  return withTransaction(async (trx) => {
    let query = trx('hotel_loyalty_transactions as t')
      .leftJoin('hotel_guests as g', 'g.id', 't.guest_id')
      .where({ 't.restaurant_id': rid })
      .select('t.*', 'g.full_name as guest_name')
      .orderBy('t.created_at', 'desc')
      .limit(150);
    if (guestId) query = query.andWhere('t.guest_id', guestId);
    const rows = (await query) as Array<Record<string, unknown>>;
    return rows.map(mapLoyaltyRow);
  });
}

export async function adjustGuestLoyaltyPoints(
  rid: string,
  auth: AuthContext,
  guestId: string,
  input: { txType: HotelLoyaltyTxType; pointsDelta: number; reason: string; stayId?: string | null },
): Promise<{ guest: HotelGuest; transaction: HotelLoyaltyTransaction }> {
  assertTenantId(rid);
  if (!hasPermission(auth.permissions, 'hotel:manage')) {
    throw new AppError(403, 'Droit hotel:manage requis pour ajuster les points de fidélité.');
  }
  const now = new Date().toISOString();
  const txId = newId('hlt');

  return withTransaction(async (trx) => {
    const guestRow = (await trx('hotel_guests')
      .where({ id: guestId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!guestRow) throw new AppError(404, 'Fiche client introuvable.');
    if (guestRow.anonymized_at) throw new AppError(409, 'Fiche client anonymisée.');

    const prevPoints = Math.max(0, Math.round(Number(guestRow.loyalty_points || 0)));
    let delta = Math.round(input.pointsDelta);
    if (input.txType === 'REDEEM' || input.txType === 'EXPIRE') {
      delta = -Math.abs(delta);
    } else if (input.txType === 'EARN' || input.txType === 'BONUS') {
      delta = Math.abs(delta);
    }
    if (delta === 0) {
      throw new AppError(400, 'Le nombre de points doit être différent de zéro.');
    }
    const newPoints = prevPoints + delta;
    if (newPoints < 0) {
      throw new AppError(409, `Solde insuffisant (${prevPoints} pts disponibles).`);
    }
    const newTier = computeLoyaltyTier(newPoints);

    await trx('hotel_guests')
      .where({ id: guestId, restaurant_id: rid })
      .update({ loyalty_points: newPoints, loyalty_tier: newTier, updated_at: now });

    const txRow = {
      id: txId,
      restaurant_id: rid,
      guest_id: guestId,
      stay_id: input.stayId || null,
      tx_type: input.txType,
      points_delta: delta,
      balance_after: newPoints,
      reason: input.reason.trim().slice(0, 240),
      created_by_user_id: auth.userId,
      created_at: now,
    };
    await trx('hotel_loyalty_transactions').insert(txRow);

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'HOTEL_LOYALTY_ADJUSTED',
      targetType: 'HOTEL_GUEST',
      targetId: guestId,
      details: `${input.txType} ${delta > 0 ? `+${delta}` : delta} pts (solde: ${newPoints}, palier: ${newTier})`,
    });

    const nextGuestRow = (await trx('hotel_guests')
      .where({ id: guestId, restaurant_id: rid })
      .first()) as Record<string, unknown>;

    return {
      guest: mapGuestSafeRow(nextGuestRow),
      transaction: mapLoyaltyRow({ ...txRow, guest_name: nextGuestRow.full_name }),
    };
  });
}

// =========================================================================
// 8. CONTRATS ENTREPRISES & TARIFS NÉGOCIÉS
// =========================================================================

function mapContractRow(row: Record<string, unknown>): HotelCompanyContract {
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    companyId: String(row.company_id),
    companyName: row.company_name ? String(row.company_name) : undefined,
    reference: String(row.reference || ''),
    title: String(row.title || ''),
    startDate: String(row.start_date || ''),
    endDate: String(row.end_date || ''),
    discountPercent: Number(row.discount_percent || 0),
    creditLimitXof: Math.round(Number(row.credit_limit_xof || 0)),
    paymentTermsDays: Math.max(0, Math.round(Number(row.payment_terms_days ?? 30))),
    status: String(row.status || 'ACTIVE') as HotelContractStatus,
    negotiatedRates: normalizeNegotiatedRates(row.negotiated_rates_json),
    notes: String(row.notes || ''),
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

export async function listCompanyContracts(
  rid: string,
  companyId: string,
): Promise<HotelCompanyContract[]> {
  assertTenantId(rid);
  return withTransaction(async (trx) => {
    const company = await trx('hotel_companies').where({ id: companyId, restaurant_id: rid }).first();
    if (!company) throw new AppError(404, 'Compte entreprise introuvable.');
    const rows = (await trx('hotel_company_contracts as cc')
      .leftJoin('hotel_companies as c', 'c.id', 'cc.company_id')
      .where({ 'cc.restaurant_id': rid, 'cc.company_id': companyId })
      .select('cc.*', 'c.name as company_name')
      .orderBy('cc.end_date', 'desc')) as Array<Record<string, unknown>>;
    return rows.map(mapContractRow);
  });
}

export async function createCompanyContract(
  rid: string,
  auth: AuthContext,
  companyId: string,
  input: {
    reference: string;
    title: string;
    startDate: string;
    endDate: string;
    discountPercent?: number;
    creditLimitXof?: number;
    paymentTermsDays?: number;
    status?: HotelContractStatus;
    negotiatedRates?: HotelNegotiatedRate[];
    notes?: string;
  },
): Promise<HotelCompanyContract> {
  assertTenantId(rid);
  if (input.endDate < input.startDate) {
    throw new AppError(400, 'La date de fin du contrat doit être postérieure ou égale à la date de début.');
  }
  const id = newId('hcc');
  const now = new Date().toISOString();

  const row = await withTransaction(async (trx) => {
    const company = (await trx('hotel_companies')
      .where({ id: companyId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!company) throw new AppError(404, 'Compte entreprise introuvable.');

    // Validate negotiated rate room types belong to this tenant
    const cleanRates = normalizeNegotiatedRates(input.negotiatedRates || []);
    if (cleanRates.length > 0) {
      const validTypes = (await trx('hotel_room_types')
        .where({ restaurant_id: rid })
        .select('id', 'name')) as Array<{ id: string; name: string }>;
      const mapTypes = new Map(validTypes.map((rt) => [rt.id, rt.name]));
      for (const r of cleanRates) {
        if (!mapTypes.has(r.roomTypeId)) {
          throw new AppError(400, `Type de chambre introuvable pour tarif négocié (${r.roomTypeId}).`);
        }
        r.roomTypeName = mapTypes.get(r.roomTypeId);
      }
    }

    await trx('hotel_company_contracts').insert({
      id,
      restaurant_id: rid,
      company_id: companyId,
      reference: input.reference.trim().slice(0, 80),
      title: input.title.trim().slice(0, 200),
      start_date: input.startDate,
      end_date: input.endDate,
      discount_percent: Math.max(0, Math.min(100, Number(input.discountPercent || 0))),
      credit_limit_xof: Math.max(0, Math.round(Number(input.creditLimitXof || 0))),
      payment_terms_days: Math.max(0, Math.round(Number(input.paymentTermsDays ?? 30))),
      status: input.status || 'ACTIVE',
      negotiated_rates_json: JSON.stringify(cleanRates),
      notes: (input.notes || '').trim(),
      created_by_user_id: auth.userId,
      created_at: now,
      updated_at: now,
    });

    // Keep company header in sync when activating a contract
    if ((input.status || 'ACTIVE') === 'ACTIVE') {
      const compPatch: Record<string, unknown> = {
        contract_status: 'ACTIVE',
        contract_reference: input.reference.trim().slice(0, 80),
        contract_start_date: input.startDate,
        contract_end_date: input.endDate,
        updated_at: now,
      };
      if (input.creditLimitXof !== undefined && input.creditLimitXof > 0) {
        compPatch.credit_limit_xof = Math.round(input.creditLimitXof);
      }
      if (input.discountPercent !== undefined) {
        compPatch.discount_percent = Math.max(0, Math.min(100, Number(input.discountPercent)));
      }
      if (cleanRates.length > 0) {
        compPatch.negotiated_rates_json = JSON.stringify(cleanRates);
      }
      await trx('hotel_companies').where({ id: companyId, restaurant_id: rid }).update(compPatch);
    }

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'HOTEL_COMPANY_CONTRACT_CREATED',
      targetType: 'HOTEL_COMPANY_CONTRACT',
      targetId: id,
      details: `Contrat ${input.reference} (${companyId})`,
    });

    return (await trx('hotel_company_contracts as cc')
      .leftJoin('hotel_companies as c', 'c.id', 'cc.company_id')
      .where({ 'cc.id': id, 'cc.restaurant_id': rid })
      .select('cc.*', 'c.name as company_name')
      .first()) as Record<string, unknown>;
  });

  return mapContractRow(row);
}

export async function updateCompanyContract(
  rid: string,
  auth: AuthContext,
  companyId: string,
  contractId: string,
  input: Partial<{
    reference: string;
    title: string;
    startDate: string;
    endDate: string;
    discountPercent: number;
    creditLimitXof: number;
    paymentTermsDays: number;
    status: HotelContractStatus;
    negotiatedRates: HotelNegotiatedRate[];
    notes: string;
  }>,
): Promise<HotelCompanyContract> {
  assertTenantId(rid);
  const now = new Date().toISOString();

  const row = await withTransaction(async (trx) => {
    const existing = (await trx('hotel_company_contracts')
      .where({ id: contractId, company_id: companyId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!existing) throw new AppError(404, 'Contrat entreprise introuvable.');

    const nextStart = input.startDate || String(existing.start_date);
    const nextEnd = input.endDate || String(existing.end_date);
    if (nextEnd < nextStart) {
      throw new AppError(400, 'La date de fin du contrat doit être postérieure ou égale à la date de début.');
    }

    const patch: Record<string, unknown> = { updated_at: now };
    if (input.reference !== undefined) patch.reference = input.reference.trim().slice(0, 80);
    if (input.title !== undefined) patch.title = input.title.trim().slice(0, 200);
    if (input.startDate !== undefined) patch.start_date = input.startDate;
    if (input.endDate !== undefined) patch.end_date = input.endDate;
    if (input.discountPercent !== undefined) patch.discount_percent = Math.max(0, Math.min(100, input.discountPercent));
    if (input.creditLimitXof !== undefined) patch.credit_limit_xof = Math.max(0, Math.round(input.creditLimitXof));
    if (input.paymentTermsDays !== undefined) patch.payment_terms_days = Math.max(0, Math.round(input.paymentTermsDays));
    if (input.status !== undefined) patch.status = input.status;
    if (input.notes !== undefined) patch.notes = input.notes.trim();
    if (input.negotiatedRates !== undefined) {
      const cleanRates = normalizeNegotiatedRates(input.negotiatedRates);
      const validTypes = (await trx('hotel_room_types')
        .where({ restaurant_id: rid })
        .select('id', 'name')) as Array<{ id: string; name: string }>;
      const mapTypes = new Map(validTypes.map((rt) => [rt.id, rt.name]));
      for (const r of cleanRates) {
        if (!mapTypes.has(r.roomTypeId)) {
          throw new AppError(400, `Type de chambre introuvable (${r.roomTypeId}).`);
        }
        r.roomTypeName = mapTypes.get(r.roomTypeId);
      }
      patch.negotiated_rates_json = JSON.stringify(cleanRates);
    }

    await trx('hotel_company_contracts')
      .where({ id: contractId, company_id: companyId, restaurant_id: rid })
      .update(patch);

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'HOTEL_COMPANY_CONTRACT_UPDATED',
      targetType: 'HOTEL_COMPANY_CONTRACT',
      targetId: contractId,
      details: `Contrat ${contractId} mis à jour`,
    });

    return (await trx('hotel_company_contracts as cc')
      .leftJoin('hotel_companies as c', 'c.id', 'cc.company_id')
      .where({ 'cc.id': contractId, 'cc.restaurant_id': rid })
      .select('cc.*', 'c.name as company_name')
      .first()) as Record<string, unknown>;
  });

  return mapContractRow(row);
}

export async function deleteCompanyContract(
  rid: string,
  auth: AuthContext,
  companyId: string,
  contractId: string,
): Promise<void> {
  assertTenantId(rid);
  await withTransaction(async (trx) => {
    const existing = await trx('hotel_company_contracts')
      .where({ id: contractId, company_id: companyId, restaurant_id: rid })
      .first();
    if (!existing) throw new AppError(404, 'Contrat introuvable.');
    await trx('hotel_company_contracts')
      .where({ id: contractId, company_id: companyId, restaurant_id: rid })
      .del();
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'HOTEL_COMPANY_CONTRACT_DELETED',
      targetType: 'HOTEL_COMPANY_CONTRACT',
      targetId: contractId,
      details: `Contrat supprimé (${companyId})`,
    });
  });
}

export async function getCompanyDetail360(
  rid: string,
  companyId: string,
): Promise<HotelCompanyDetail360> {
  assertTenantId(rid);
  return withTransaction(async (trx) => {
    const compRow = (await trx('hotel_companies')
      .where({ id: companyId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!compRow) throw new AppError(404, 'Compte entreprise introuvable.');

    const contractRows = (await trx('hotel_company_contracts as cc')
      .leftJoin('hotel_companies as c', 'c.id', 'cc.company_id')
      .where({ 'cc.restaurant_id': rid, 'cc.company_id': companyId })
      .select('cc.*', 'c.name as company_name')
      .orderBy('cc.end_date', 'desc')) as Array<Record<string, unknown>>;

    const guestRows = (await trx('hotel_guests')
      .where({ restaurant_id: rid, company_id: companyId })
      .orderBy('full_name', 'asc')) as Array<Record<string, unknown>>;

    const stayRows = (await trx('hotel_stays as s')
      .leftJoin('hotel_rooms as r', 'r.id', 's.room_id')
      .leftJoin('hotel_room_types as rt', 'rt.id', 's.room_type_id')
      .where({ 's.restaurant_id': rid, 's.company_id': companyId })
      .select('s.*', 'r.number as room_number', 'rt.name as room_type_name')
      .orderBy('s.check_in_date', 'desc')) as Array<Record<string, unknown>>;

    const stays = stayRows.map(mapStayRowBasic);
    const activeStays = stays.filter((s) => s.status !== 'CANCELLED' && s.status !== 'NO_SHOW');
    const outstandingBalanceXof = activeStays.reduce((sum, s) => sum + s.balanceDueXof, 0);
    const totalBilledXof = activeStays.reduce((sum, s) => sum + s.totalChargesXof, 0);

    const company = mapCompanyExtendedRow(compRow);
    company.staysCount = activeStays.length;
    company.guestsCount = guestRows.length;
    company.contractsCount = contractRows.length;
    company.outstandingBalanceXof = outstandingBalanceXof;
    company.totalBilledXof = totalBilledXof;
    company.creditExceeded = company.creditLimitXof > 0 && outstandingBalanceXof > company.creditLimitXof;

    return {
      company,
      contracts: contractRows.map(mapContractRow),
      guests: guestRows.map((g) => mapGuestSafeRow(g, company.name)),
      stays,
    };
  });
}

// =========================================================================
// 9. CAMPAGNES DE COMMUNICATION (RESPECT DU CONSENTEMENT MARKETING)
// =========================================================================

function mapCampaignRow(row: Record<string, unknown>): HotelCrmCampaign {
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    name: String(row.name || ''),
    channel: String(row.channel || 'WHATSAPP') as HotelMessageChannel,
    targetSegment: String(row.target_segment || 'CONSENTED_ONLY') as HotelCampaignSegment,
    subject: String(row.subject || ''),
    body: String(row.body || ''),
    status: String(row.status || 'DRAFT') as 'DRAFT' | 'SCHEDULED' | 'SENT',
    scheduledAt: row.scheduled_at ? String(row.scheduled_at) : null,
    sentAt: row.sent_at ? String(row.sent_at) : null,
    recipientsCount: Math.round(Number(row.recipients_count || 0)),
    skippedNoConsentCount: Math.round(Number(row.skipped_no_consent_count || 0)),
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

export async function listCampaigns(rid: string): Promise<HotelCrmCampaign[]> {
  assertTenantId(rid);
  return withTransaction(async (trx) => {
    const rows = (await trx('hotel_crm_campaigns')
      .where({ restaurant_id: rid })
      .orderBy('created_at', 'desc')) as Array<Record<string, unknown>>;
    return rows.map(mapCampaignRow);
  });
}

export async function createCampaign(
  rid: string,
  auth: AuthContext,
  input: {
    name: string;
    channel: HotelMessageChannel;
    targetSegment: HotelCampaignSegment;
    subject?: string;
    body: string;
    scheduledAt?: string | null;
  },
): Promise<HotelCrmCampaign> {
  assertTenantId(rid);
  const id = newId('hcpn');
  const now = new Date().toISOString();
  const row = {
    id,
    restaurant_id: rid,
    name: input.name.trim().slice(0, 180),
    channel: input.channel,
    target_segment: input.targetSegment,
    subject: (input.subject || '').trim().slice(0, 200),
    body: input.body.trim(),
    status: input.scheduledAt ? 'SCHEDULED' : 'DRAFT',
    scheduled_at: input.scheduledAt || null,
    sent_at: null,
    recipients_count: 0,
    skipped_no_consent_count: 0,
    created_by_user_id: auth.userId,
    created_at: now,
    updated_at: now,
  };
  await withTransaction(async (trx) => {
    await trx('hotel_crm_campaigns').insert(row);
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'HOTEL_CRM_CAMPAIGN_CREATED',
      targetType: 'HOTEL_CRM_CAMPAIGN',
      targetId: id,
      details: `Campagne "${row.name}" (${row.target_segment})`,
    });
  });
  return mapCampaignRow(row);
}

export async function sendCampaign(
  rid: string,
  auth: AuthContext,
  campaignId: string,
): Promise<HotelCrmCampaign> {
  assertTenantId(rid);
  const now = new Date().toISOString();
  const cutoff30 = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const cutoff90 = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);

  return withTransaction(async (trx) => {
    const campaign = (await trx('hotel_crm_campaigns')
      .where({ id: campaignId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!campaign) throw new AppError(404, 'Campagne introuvable.');
    if (String(campaign.status) === 'SENT') {
      throw new AppError(409, 'Cette campagne a déjà été envoyée.');
    }

    const guests = (await trx('hotel_guests')
      .where({ restaurant_id: rid })
      .whereNull('anonymized_at')) as Array<Record<string, unknown>>;

    const stays = (await trx('hotel_stays')
      .where({ restaurant_id: rid })
      .whereNotNull('guest_id')
      .whereNotIn('status', ['CANCELLED'])
      .select('guest_id', 'check_in_date')) as Array<{ guest_id: string; check_in_date: string }>;

    const lastStayByGuest = new Map<string, string>();
    for (const s of stays) {
      const prev = lastStayByGuest.get(s.guest_id);
      if (!prev || s.check_in_date > prev) lastStayByGuest.set(s.guest_id, s.check_in_date);
    }

    const segment = String(campaign.target_segment || 'CONSENTED_ONLY') as HotelCampaignSegment;
    const channel = String(campaign.channel || 'WHATSAPP') as HotelMessageChannel;
    const bodyTemplate = String(campaign.body || '');
    const subjectTemplate = String(campaign.subject || campaign.name || '');

    let recipientsCount = 0;
    let skippedNoConsentCount = 0;

    for (const g of guests) {
      if (toBool(g.blacklisted)) continue;
      const gid = String(g.id);
      const lastDate = lastStayByGuest.get(gid) || null;
      const isVip = toBool(g.vip_status) || String(g.vip_tier || 'NONE') !== 'NONE';
      const tier = String(g.loyalty_tier || 'BRONZE').toUpperCase();
      const matchesSegment =
        segment === 'ALL' ||
        segment === 'CONSENTED_ONLY' ||
        (segment === 'VIP' && isVip) ||
        (segment === 'LOYALTY_GOLD_PLUS' && (tier === 'GOLD' || tier === 'PLATINUM')) ||
        (segment === 'CORPORATE' && Boolean(g.company_id)) ||
        (segment === 'RECENT_30D' && Boolean(lastDate && lastDate >= cutoff30)) ||
        (segment === 'INACTIVE_90D' && (!lastDate || lastDate < cutoff90));
      if (!matchesSegment) continue;

      if (!toBool(g.consent_marketing)) {
        skippedNoConsentCount += 1;
        continue;
      }

      const recipient =
        channel === 'EMAIL' ? String(g.email || '').trim() : String(g.phone || '').trim();
      if (!recipient) continue;

      const personalizedBody = bodyTemplate
        .replace(/\{\{nom\}\}/gi, String(g.full_name || 'Client'))
        .replace(/\{\{palier\}\}/gi, tier)
        .replace(/\{\{points\}\}/gi, String(g.loyalty_points || 0));

      await trx('hotel_messages').insert({
        id: newId('hmg'),
        restaurant_id: rid,
        stay_id: null,
        guest_id: gid,
        company_id: g.company_id ? String(g.company_id) : null,
        campaign_id: campaignId,
        channel,
        event_type: 'CAMPAIGN',
        recipient,
        subject: subjectTemplate,
        body: personalizedBody,
        status: 'LOGGED',
        created_at: now,
      });
      recipientsCount += 1;
    }

    await trx('hotel_crm_campaigns')
      .where({ id: campaignId, restaurant_id: rid })
      .update({
        status: 'SENT',
        sent_at: now,
        recipients_count: recipientsCount,
        skipped_no_consent_count: skippedNoConsentCount,
        updated_at: now,
      });

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'HOTEL_CRM_CAMPAIGN_SENT',
      targetType: 'HOTEL_CRM_CAMPAIGN',
      targetId: campaignId,
      details: `Campagne envoyée : ${recipientsCount} destinataire(s), ${skippedNoConsentCount} ignoré(s) sans consentement`,
    });

    const next = (await trx('hotel_crm_campaigns')
      .where({ id: campaignId, restaurant_id: rid })
      .first()) as Record<string, unknown>;
    return mapCampaignRow(next);
  });
}

// =========================================================================
// 10. NOTIFICATIONS AUTOMATIQUES
// =========================================================================

function mapAutomationRow(row: Record<string, unknown>): HotelCrmAutomationRule {
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    eventType: String(row.event_type) as HotelMessageEventType,
    channel: String(row.channel || 'WHATSAPP') as HotelMessageChannel,
    enabled: toBool(row.enabled, true),
    offsetHours: Math.round(Number(row.offset_hours || 0)),
    subjectTemplate: String(row.subject_template || ''),
    bodyTemplate: String(row.body_template || ''),
    requireMarketingConsent: toBool(row.require_marketing_consent, false),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

export async function listAutomationRules(rid: string): Promise<HotelCrmAutomationRule[]> {
  assertTenantId(rid);
  return withTransaction(async (trx) => {
    const rows = (await trx('hotel_crm_automation_rules')
      .where({ restaurant_id: rid })
      .orderBy('event_type', 'asc')) as Array<Record<string, unknown>>;
    return rows.map(mapAutomationRow);
  });
}

export async function upsertAutomationRule(
  rid: string,
  auth: AuthContext,
  eventType: HotelMessageEventType,
  input: {
    channel: HotelMessageChannel;
    enabled: boolean;
    offsetHours?: number;
    subjectTemplate?: string;
    bodyTemplate: string;
    requireMarketingConsent?: boolean;
  },
): Promise<HotelCrmAutomationRule> {
  assertTenantId(rid);
  const now = new Date().toISOString();

  const row = await withTransaction(async (trx) => {
    const existing = (await trx('hotel_crm_automation_rules')
      .where({ restaurant_id: rid, event_type: eventType })
      .first()) as Record<string, unknown> | undefined;

    if (existing) {
      await trx('hotel_crm_automation_rules')
        .where({ id: String(existing.id), restaurant_id: rid })
        .update({
          channel: input.channel,
          enabled: input.enabled ? 1 : 0,
          offset_hours: Math.round(input.offsetHours || 0),
          subject_template: (input.subjectTemplate || '').trim().slice(0, 200),
          body_template: input.bodyTemplate.trim(),
          require_marketing_consent: input.requireMarketingConsent ? 1 : 0,
          updated_at: now,
        });
    } else {
      await trx('hotel_crm_automation_rules').insert({
        id: newId('har'),
        restaurant_id: rid,
        event_type: eventType,
        channel: input.channel,
        enabled: input.enabled ? 1 : 0,
        offset_hours: Math.round(input.offsetHours || 0),
        subject_template: (input.subjectTemplate || '').trim().slice(0, 200),
        body_template: input.bodyTemplate.trim(),
        require_marketing_consent: input.requireMarketingConsent ? 1 : 0,
        created_at: now,
        updated_at: now,
      });
    }

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'HOTEL_CRM_AUTOMATION_UPDATED',
      targetType: 'HOTEL_CRM_AUTOMATION',
      targetId: eventType,
      details: `Règle ${eventType} (${input.enabled ? 'active' : 'inactive'}, ${input.channel})`,
    });

    return (await trx('hotel_crm_automation_rules')
      .where({ restaurant_id: rid, event_type: eventType })
      .first()) as Record<string, unknown>;
  });

  return mapAutomationRow(row);
}

export async function triggerAutomaticNotification(
  trx: Knex.Transaction,
  rid: string,
  eventType: HotelMessageEventType,
  ctx: {
    guestId?: string | null;
    stayId?: string | null;
    companyId?: string | null;
    guestName?: string;
    guestEmail?: string;
    guestPhone?: string;
    reference?: string;
    roomNumber?: string;
    checkInDate?: string;
    checkOutDate?: string;
    loyaltyTier?: string;
    loyaltyPoints?: number;
  },
): Promise<void> {
  if (!(await trx.schema.hasTable('hotel_crm_automation_rules'))) return;
  const rule = (await trx('hotel_crm_automation_rules')
    .where({ restaurant_id: rid, event_type: eventType })
    .first()) as Record<string, unknown> | undefined;
  if (!rule || !toBool(rule.enabled)) return;

  if (ctx.guestId) {
    const guest = (await trx('hotel_guests')
      .where({ id: ctx.guestId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!guest || guest.anonymized_at) return;
    if (toBool(rule.require_marketing_consent) && !toBool(guest.consent_marketing)) {
      return;
    }
  }

  const channel = String(rule.channel || 'WHATSAPP') as HotelMessageChannel;
  const recipient = channel === 'EMAIL' ? (ctx.guestEmail || '').trim() : (ctx.guestPhone || '').trim();
  if (!recipient) return;

  const interpolate = (tpl: string) =>
    tpl
      .replace(/\{\{nom\}\}/gi, ctx.guestName || 'Client')
      .replace(/\{\{reference\}\}/gi, ctx.reference || '')
      .replace(/\{\{chambre\}\}/gi, ctx.roomNumber || '')
      .replace(/\{\{arrivee\}\}/gi, ctx.checkInDate || '')
      .replace(/\{\{depart\}\}/gi, ctx.checkOutDate || '')
      .replace(/\{\{palier\}\}/gi, ctx.loyaltyTier || '')
      .replace(/\{\{points\}\}/gi, String(ctx.loyaltyPoints ?? ''));

  await trx('hotel_messages').insert({
    id: newId('hmg'),
    restaurant_id: rid,
    stay_id: ctx.stayId || null,
    guest_id: ctx.guestId || null,
    company_id: ctx.companyId || null,
    campaign_id: null,
    channel,
    event_type: eventType,
    recipient,
    subject: interpolate(String(rule.subject_template || '')),
    body: interpolate(String(rule.body_template || '')),
    status: 'LOGGED',
    created_at: new Date().toISOString(),
  });
}

// =========================================================================
// 11. CONSENTEMENTS, RÉTENTION & ANONYMISATION RGPD
// =========================================================================

export async function updateGuestConsent(
  rid: string,
  auth: AuthContext,
  guestId: string,
  input: {
    consentMarketing?: boolean;
    consentDataProcessing?: boolean;
    retentionUntil?: string | null;
  },
): Promise<HotelGuest> {
  assertTenantId(rid);
  const now = new Date().toISOString();

  const row = await withTransaction(async (trx) => {
    const existing = (await trx('hotel_guests')
      .where({ id: guestId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!existing) throw new AppError(404, 'Fiche client introuvable.');
    if (existing.anonymized_at) throw new AppError(409, 'Cette fiche est déjà anonymisée.');

    const patch: Record<string, unknown> = {
      consent_updated_at: now,
      updated_at: now,
    };
    if (input.consentMarketing !== undefined) patch.consent_marketing = input.consentMarketing ? 1 : 0;
    if (input.consentDataProcessing !== undefined) patch.consent_data_processing = input.consentDataProcessing ? 1 : 0;
    if (input.retentionUntil !== undefined) patch.retention_until = input.retentionUntil || null;

    await trx('hotel_guests').where({ id: guestId, restaurant_id: rid }).update(patch);
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'HOTEL_GUEST_CONSENT_UPDATED',
      targetType: 'HOTEL_GUEST',
      targetId: guestId,
      details: `Consentements mis à jour (marketing=${patch.consent_marketing ?? existing.consent_marketing})`,
    });
    return (await trx('hotel_guests').where({ id: guestId, restaurant_id: rid }).first()) as Record<
      string,
      unknown
    >;
  });
  return mapGuestSafeRow(row);
}

export async function listRetentionCandidates(rid: string): Promise<HotelGuest[]> {
  assertTenantId(rid);
  const today = new Date().toISOString().slice(0, 10);
  return withTransaction(async (trx) => {
    const rows = (await trx('hotel_guests')
      .where({ restaurant_id: rid })
      .whereNull('anonymized_at')
      .whereNotNull('retention_until')
      .andWhere('retention_until', '<=', today)
      .orderBy('retention_until', 'asc')) as Array<Record<string, unknown>>;
    return rows.map((r) => mapGuestSafeRow(r));
  });
}

export async function anonymizeGuest(
  rid: string,
  auth: AuthContext,
  guestId: string,
  reason: string,
): Promise<HotelGuest> {
  assertTenantId(rid);
  if (!hasPermission(auth.permissions, 'hotel:manage')) {
    throw new AppError(403, 'Droit hotel:manage requis pour anonymiser une fiche client.');
  }
  const cleanReason = reason.trim().slice(0, 240);
  if (cleanReason.length < 5) {
    throw new AppError(400, 'Veuillez fournir un motif d’au moins 5 caractères.');
  }
  const now = new Date().toISOString();
  const anonLabel = `Client anonymisé #${guestId.slice(-6).toUpperCase()}`;

  const next = await withTransaction(async (trx) => {
    const existing = (await trx('hotel_guests')
      .where({ id: guestId, restaurant_id: rid })
      .first()) as Record<string, unknown> | undefined;
    if (!existing) throw new AppError(404, 'Fiche client introuvable.');
    if (existing.anonymized_at) throw new AppError(409, 'Cette fiche client est déjà anonymisée.');

    await trx('hotel_guests').where({ id: guestId, restaurant_id: rid }).update({
      full_name: anonLabel,
      phone: '',
      email: '',
      date_of_birth: null,
      address: '',
      city: '',
      country: '',
      id_number: '',
      id_number_encrypted: '',
      id_number_masked: '',
      id_expiry_date: null,
      nationality: '',
      preferences: '',
      preferences_json: '{}',
      vip_notes: '',
      notes: '',
      tags_json: '[]',
      consent_marketing: 0,
      consent_data_processing: 0,
      consent_updated_at: now,
      anonymized_at: now,
      updated_at: now,
    });

    // Remove protected identity documents
    await trx('hotel_guest_documents').where({ restaurant_id: rid, guest_id: guestId }).del();

    // Scrub direct PII on historical stays while preserving financial amounts & dates
    await trx('hotel_stays').where({ restaurant_id: rid, guest_id: guestId }).update({
      guest_name: anonLabel,
      guest_phone: '',
      guest_email: '',
      guest_id_number: '',
      updated_at: now,
    });

    // Scrub recipient PII from logged messages
    await trx('hotel_messages').where({ restaurant_id: rid, guest_id: guestId }).update({
      recipient: 'anonymise',
    });

    await logSensitiveGuestAccess(trx, rid, auth, {
      guestId,
      accessType: 'ANONYMIZE_GUEST',
      resourceType: 'HOTEL_GUEST',
      resourceId: guestId,
      reason: cleanReason,
    });
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'HOTEL_GUEST_ANONYMIZED',
      targetType: 'HOTEL_GUEST',
      targetId: guestId,
      details: `Anonymisation RGPD exécutée — motif: ${cleanReason}`,
    });

    return (await trx('hotel_guests').where({ id: guestId, restaurant_id: rid }).first()) as Record<
      string,
      unknown
    >;
  });

  return mapGuestSafeRow(next);
}

export async function listSensitiveAccessLogs(
  rid: string,
  guestId?: string,
): Promise<HotelGuestAccessLog[]> {
  assertTenantId(rid);
  return withTransaction(async (trx) => {
    let query = trx('hotel_guest_access_logs')
      .where({ restaurant_id: rid })
      .orderBy('created_at', 'desc')
      .limit(200);
    if (guestId) query = query.andWhere('guest_id', guestId);
    const rows = (await query) as Array<Record<string, unknown>>;
    return rows.map(mapAccessLogRow);
  });
}
