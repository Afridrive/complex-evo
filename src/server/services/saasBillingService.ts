import crypto from 'node:crypto';
import type { Knex } from 'knex';
import { generateId, getKnex, withTransaction } from '../db.ts';
import { runWithBypassRls } from '../knex.ts';
import { type AuthContext, recordAudit } from '../auth.ts';
import { AppError } from './errors.ts';
import {
  normalizePlanFeatureFlags,
  type PlanFeatureFlags,
} from '../../shared/planFeatures.ts';
import {
  SAAS_PAYMENT_PROVIDERS,
  SAAS_STATUS_LABELS,
  canTransitionSubscriptionStatus,
  isStatusAllowingAccess,
  normalizeSubscriptionStatus,
  resolveDefaultQuotasForPlanCode,
  type EffectiveSubscriptionSummary,
  type SaasNotificationType,
  type SaasPaymentProviderId,
  type SaasQuotaCheckResult,
  type SaasQuotaMetric,
  type SaasQuotaUsage,
  type SaasQuotas,
  type SaasSubscriptionStatus,
  type SaasTransactionStatus,
} from '../../shared/saasBilling.ts';
import {
  confirmUniversalPaymentSession,
  createUniversalSubscriptionCheckout,
  normalizePaymentProvider,
} from './paymentGatewayService.ts';
import { broadcastRestaurantEvent, broadcastSuperAdminEvent } from '../ws.ts';

function parseJsonArrayStrings(raw: unknown): string[] {
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function extractPlanQuotas(planRow: Record<string, unknown> | undefined | null): SaasQuotas {
  const code = planRow?.code ?? planRow?.plan_code ?? null;
  const fallback = resolveDefaultQuotasForPlanCode(code ? String(code) : null);
  if (!planRow) return fallback;

  const numOr = (val: unknown, def: number): number => {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : def;
  };
  const graceRaw = Number(planRow.grace_period_days);
  const gracePeriodDays =
    Number.isFinite(graceRaw) && graceRaw >= 0
      ? Math.round(graceRaw)
      : fallback.gracePeriodDays;

  const premiumRaw = planRow.premium_features_json;
  const premiumFeatures = premiumRaw
    ? parseJsonArrayStrings(premiumRaw)
    : fallback.premiumFeatures;

  return {
    maxEstablishments: numOr(planRow.max_establishments, fallback.maxEstablishments),
    maxRooms: numOr(planRow.max_rooms, fallback.maxRooms),
    maxUsers: numOr(planRow.max_users ?? planRow.max_staff, fallback.maxUsers),
    maxTables: numOr(planRow.max_tables, fallback.maxTables),
    maxMenuItems: numOr(planRow.max_menu_items, fallback.maxMenuItems),
    maxStorageMb: numOr(planRow.max_storage_mb, fallback.maxStorageMb),
    gracePeriodDays,
    premiumFeatures,
  };
}

function slugifyName(name: string, fallback: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  return cleaned || fallback;
}

export interface EvaluatedSubscriptionWithFeatures extends EffectiveSubscriptionSummary {
  planFeatures: PlanFeatureFlags | null;
}

/**
 * Shared real-time subscription evaluator used by resolveAuthContext() and login().
 * Supports both single-establishment and organization-shared subscriptions.
 * Never grants paid features for EXPIRED, CANCELLED, or SUSPENDED subscriptions,
 * even before the cron job executes.
 */
export async function evaluateEffectiveSubscription(
  kx: Knex | Knex.Transaction,
  restaurantId: string | null,
  nowMs = Date.now(),
): Promise<EvaluatedSubscriptionWithFeatures> {
  const emptyQuotas = resolveDefaultQuotasForPlanCode(null);
  if (!restaurantId) {
    return {
      subscriptionId: null,
      organizationId: null,
      organizationName: null,
      ownerRestaurantId: null,
      planId: null,
      planCode: null,
      planName: null,
      planFeatures: null,
      billingCycle: null,
      rawStatus: null,
      effectiveStatus: 'EXPIRED',
      accessAllowed: false,
      isTrial: false,
      isInGracePeriod: false,
      isPastDue: false,
      trialEndsAt: null,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      gracePeriodEndsAt: null,
      cancelledAt: null,
      suspendedAt: null,
      cancelAtPeriodEnd: false,
      daysRemaining: 0,
      quotas: emptyQuotas,
    };
  }

  const restRow = (await kx('restaurants')
    .select('id', 'name', 'organization_id', 'status')
    .where('id', restaurantId)
    .first()) as
    | { id: string; name: string; organization_id: string | null; status: string }
    | undefined;

  const organizationId = restRow?.organization_id || null;
  let organizationName: string | null = null;
  if (organizationId) {
    const orgRow = (await kx('organizations')
      .select('name')
      .where('id', organizationId)
      .first()) as { name: string } | undefined;
    organizationName = orgRow?.name || null;
  }

  const selectCols = [
    's.id as subscription_id',
    's.restaurant_id as owner_restaurant_id',
    's.organization_id as sub_organization_id',
    's.plan_id',
    's.billing_cycle',
    's.status',
    's.trial_ends_at',
    's.current_period_start',
    's.current_period_end',
    's.grace_period_ends_at',
    's.past_due_since',
    's.cancelled_at',
    's.suspended_at',
    's.cancel_at_period_end',
    's.created_at',
    'p.code as plan_code',
    'p.name as plan_name',
    'p.feature_flags_json',
    'p.max_establishments',
    'p.max_rooms',
    'p.max_users',
    'p.max_staff',
    'p.max_tables',
    'p.max_menu_items',
    'p.max_storage_mb',
    'p.grace_period_days',
    'p.premium_features_json',
  ];

  let subRow = (await kx('subscriptions as s')
    .join('plans as p', 'p.id', 's.plan_id')
    .select(selectCols)
    .where('s.restaurant_id', restaurantId)
    .orderBy('s.created_at', 'desc')
    .first()) as Record<string, unknown> | undefined;

  if (!subRow && organizationId) {
    subRow = (await kx('subscriptions as s')
      .join('plans as p', 'p.id', 's.plan_id')
      .select(selectCols)
      .where('s.organization_id', organizationId)
      .orderBy('s.created_at', 'desc')
      .first()) as Record<string, unknown> | undefined;
  }

  if (!subRow) {
    return {
      subscriptionId: null,
      organizationId,
      organizationName,
      ownerRestaurantId: null,
      planId: null,
      planCode: null,
      planName: null,
      planFeatures: null,
      billingCycle: null,
      rawStatus: null,
      effectiveStatus: 'EXPIRED',
      accessAllowed: false,
      isTrial: false,
      isInGracePeriod: false,
      isPastDue: false,
      trialEndsAt: null,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      gracePeriodEndsAt: null,
      cancelledAt: null,
      suspendedAt: null,
      cancelAtPeriodEnd: false,
      daysRemaining: 0,
      quotas: emptyQuotas,
    };
  }

  const rawStatus = normalizeSubscriptionStatus(subRow.status);
  const quotas = extractPlanQuotas(subRow);
  const graceMs = quotas.gracePeriodDays * 86_400_000;

  const trialEndsAt = subRow.trial_ends_at ? String(subRow.trial_ends_at) : null;
  const currentPeriodStart = subRow.current_period_start
    ? String(subRow.current_period_start)
    : null;
  const currentPeriodEnd = subRow.current_period_end
    ? String(subRow.current_period_end)
    : null;
  const explicitGraceEnd = subRow.grace_period_ends_at
    ? String(subRow.grace_period_ends_at)
    : null;
  const pastDueSince = subRow.past_due_since ? String(subRow.past_due_since) : null;
  const cancelAtPeriodEnd = Boolean(Number(subRow.cancel_at_period_end || 0));

  let effectiveStatus: SaasSubscriptionStatus = rawStatus;
  let computedGraceEnd: string | null = explicitGraceEnd;

  if (rawStatus === 'TRIAL') {
    const deadlineRaw = trialEndsAt || currentPeriodEnd;
    if (deadlineRaw) {
      const deadlineMs = Date.parse(deadlineRaw);
      if (Number.isFinite(deadlineMs) && deadlineMs <= nowMs) {
        const graceEndMs = explicitGraceEnd
          ? Date.parse(explicitGraceEnd)
          : deadlineMs + graceMs;
        if (graceMs > 0 && Number.isFinite(graceEndMs) && graceEndMs > nowMs) {
          effectiveStatus = 'GRACE_PERIOD';
          computedGraceEnd = new Date(graceEndMs).toISOString();
        } else {
          effectiveStatus = 'EXPIRED';
        }
      }
    }
  } else if (rawStatus === 'ACTIVE') {
    if (currentPeriodEnd) {
      const endMs = Date.parse(currentPeriodEnd);
      if (Number.isFinite(endMs) && endMs <= nowMs) {
        if (cancelAtPeriodEnd) {
          effectiveStatus = 'CANCELLED';
        } else {
          const graceEndMs = explicitGraceEnd
            ? Date.parse(explicitGraceEnd)
            : endMs + graceMs;
          if (graceMs > 0 && Number.isFinite(graceEndMs) && graceEndMs > nowMs) {
            effectiveStatus = 'GRACE_PERIOD';
            computedGraceEnd = new Date(graceEndMs).toISOString();
          } else {
            effectiveStatus = 'EXPIRED';
          }
        }
      }
    }
  } else if (rawStatus === 'PAST_DUE' || rawStatus === 'GRACE_PERIOD') {
    const anchorRaw = explicitGraceEnd || pastDueSince || currentPeriodEnd || trialEndsAt;
    if (anchorRaw) {
      const anchorMs = Date.parse(anchorRaw);
      const graceEndMs = explicitGraceEnd
        ? anchorMs
        : anchorMs + graceMs;
      if (Number.isFinite(graceEndMs)) {
        computedGraceEnd = new Date(graceEndMs).toISOString();
        if (graceEndMs <= nowMs) {
          effectiveStatus = 'EXPIRED';
        }
      }
    }
  }

  // Respect explicit restaurant-level suspension
  if (restRow?.status === 'SUSPENDED' && effectiveStatus !== 'CANCELLED') {
    effectiveStatus = 'SUSPENDED';
  }

  const accessAllowed = isStatusAllowingAccess(effectiveStatus);
  const planCode = String(subRow.plan_code || '');
  const planFeatures = accessAllowed
    ? normalizePlanFeatureFlags(
        subRow.feature_flags_json as string | null,
        planCode,
      )
    : null;

  const deadlineForDays =
    effectiveStatus === 'TRIAL'
      ? trialEndsAt || currentPeriodEnd
      : effectiveStatus === 'GRACE_PERIOD' || effectiveStatus === 'PAST_DUE'
        ? computedGraceEnd || currentPeriodEnd
        : currentPeriodEnd;
  const daysRemaining = deadlineForDays
    ? Math.max(0, Math.ceil((Date.parse(deadlineForDays) - nowMs) / 86_400_000))
    : null;

  return {
    subscriptionId: String(subRow.subscription_id),
    organizationId: (subRow.sub_organization_id as string | null) || organizationId,
    organizationName,
    ownerRestaurantId: String(subRow.owner_restaurant_id),
    planId: String(subRow.plan_id),
    planCode,
    planName: String(subRow.plan_name || ''),
    planFeatures,
    billingCycle: subRow.billing_cycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY',
    rawStatus,
    effectiveStatus,
    accessAllowed,
    isTrial: effectiveStatus === 'TRIAL',
    isInGracePeriod: effectiveStatus === 'GRACE_PERIOD',
    isPastDue: effectiveStatus === 'PAST_DUE',
    trialEndsAt,
    currentPeriodStart,
    currentPeriodEnd,
    gracePeriodEndsAt: computedGraceEnd,
    cancelledAt: subRow.cancelled_at ? String(subRow.cancelled_at) : null,
    suspendedAt: subRow.suspended_at ? String(subRow.suspended_at) : null,
    cancelAtPeriodEnd,
    daysRemaining,
    quotas,
  };
}

export async function logSaasEventInTrx(
  trx: Knex | Knex.Transaction,
  params: {
    subscriptionId?: string | null;
    organizationId?: string | null;
    restaurantId?: string | null;
    eventType: string;
    fromStatus?: string | null;
    toStatus?: string | null;
    actorUserId?: string | null;
    actorRole?: string | null;
    reason?: string | null;
    metadata?: Record<string, unknown>;
    now?: string;
  },
) {
  await trx('saas_subscription_events').insert({
    id: generateId('saev'),
    subscription_id: params.subscriptionId || null,
    organization_id: params.organizationId || null,
    restaurant_id: params.restaurantId || null,
    event_type: params.eventType,
    from_status: params.fromStatus || null,
    to_status: params.toStatus || null,
    actor_user_id: params.actorUserId || null,
    actor_role: params.actorRole || null,
    reason: params.reason || null,
    metadata_json: JSON.stringify(params.metadata || {}),
    created_at: params.now || new Date().toISOString(),
  });
}

export async function recordSaasNotificationInTrx(
  trx: Knex | Knex.Transaction,
  params: {
    organizationId?: string | null;
    restaurantId?: string | null;
    subscriptionId?: string | null;
    type: SaasNotificationType;
    channel?: 'IN_APP' | 'EMAIL' | 'WHATSAPP';
    title: string;
    message: string;
    dedupeKey: string;
    now?: string;
  },
): Promise<boolean> {
  const existing = await trx('saas_notifications')
    .select('id')
    .where('dedupe_key', params.dedupeKey)
    .first();
  if (existing) return false;

  const now = params.now || new Date().toISOString();
  await trx('saas_notifications').insert({
    id: generateId('sntf'),
    organization_id: params.organizationId || null,
    restaurant_id: params.restaurantId || null,
    subscription_id: params.subscriptionId || null,
    type: params.type,
    channel: params.channel || 'IN_APP',
    title: params.title.slice(0, 180),
    message: params.message,
    dedupe_key: params.dedupeKey.slice(0, 180),
    sent_at: now,
    read_at: null,
    created_at: now,
  });
  return true;
}

export async function upsertSaasTransactionInTrx(
  trx: Knex | Knex.Transaction,
  params: {
    idempotencyKey: string;
    invoiceId?: string | null;
    subscriptionId?: string | null;
    organizationId?: string | null;
    restaurantId?: string | null;
    provider: string;
    providerReference?: string | null;
    paymentMethod: string;
    amountXof: number;
    currency?: string;
    status: SaasTransactionStatus;
    failureReason?: string | null;
    verifiedServerSide?: boolean;
    reconciledAt?: string | null;
    reconciledByUserId?: string | null;
    rawSummary?: Record<string, unknown>;
    now?: string;
  },
) {
  const now = params.now || new Date().toISOString();
  const existing = (await trx('saas_payment_transactions')
    .select('id', 'status', 'verified_server_side')
    .where('idempotency_key', params.idempotencyKey)
    .first()) as { id: string; status: string; verified_server_side: number } | undefined;

  if (existing) {
    // Never downgrade a VERIFIED transaction back to PENDING/FAILED
    if (existing.status === 'VERIFIED' && params.status !== 'REFUNDED') {
      return existing.id;
    }
    await trx('saas_payment_transactions')
      .where('id', existing.id)
      .update({
        status: params.status,
        provider_reference: params.providerReference || undefined,
        failure_reason: params.failureReason ?? null,
        verified_server_side: params.verifiedServerSide ? 1 : existing.verified_server_side,
        reconciled_at: params.reconciledAt ?? undefined,
        reconciled_by_user_id: params.reconciledByUserId ?? undefined,
        raw_summary_json: JSON.stringify(params.rawSummary || {}),
        updated_at: now,
      });
    return existing.id;
  }

  const txId = generateId('stx');
  await trx('saas_payment_transactions').insert({
    id: txId,
    invoice_id: params.invoiceId || null,
    subscription_id: params.subscriptionId || null,
    organization_id: params.organizationId || null,
    restaurant_id: params.restaurantId || null,
    provider: params.provider,
    provider_reference: params.providerReference || null,
    payment_method: params.paymentMethod,
    amount_xof: Math.max(0, Math.round(params.amountXof)),
    currency: (params.currency || 'XOF').toUpperCase(),
    status: params.status,
    failure_reason: params.failureReason || null,
    verified_server_side: params.verifiedServerSide ? 1 : 0,
    reconciled_at: params.reconciledAt || null,
    reconciled_by_user_id: params.reconciledByUserId || null,
    idempotency_key: params.idempotencyKey,
    raw_summary_json: JSON.stringify(params.rawSummary || {}),
    created_at: now,
    updated_at: now,
  });
  return txId;
}

export async function ensureOrganizationForRestaurantInTrx(
  trx: Knex | Knex.Transaction,
  restaurantId: string,
  opts?: { organizationName?: string; ownerUserId?: string },
): Promise<string> {
  const rest = (await trx('restaurants')
    .select('id', 'name', 'slug', 'email', 'phone', 'address', 'country', 'currency', 'organization_id', 'created_at')
    .where('id', restaurantId)
    .first()) as Record<string, unknown> | undefined;
  if (!rest) {
    throw new AppError(404, 'Établissement introuvable.');
  }
  if (rest.organization_id) {
    return String(rest.organization_id);
  }

  const orgId = `org_${restaurantId}`;
  const now = new Date().toISOString();
  const orgName = String(opts?.organizationName || rest.name || 'Organisation').trim();
  const existing = await trx('organizations').where('id', orgId).first();
  if (!existing) {
    await trx('organizations').insert({
      id: orgId,
      name: orgName,
      slug: slugifyName(orgName, `org-${restaurantId}`),
      owner_user_id: opts?.ownerUserId || null,
      billing_email: rest.email ? String(rest.email) : null,
      billing_phone: rest.phone ? String(rest.phone) : null,
      billing_address: rest.address ? String(rest.address) : null,
      country: String(rest.country || "Côte d'Ivoire"),
      currency: String(rest.currency || 'XOF'),
      status: 'ACTIVE',
      created_at: String(rest.created_at || now),
      updated_at: now,
    });
  }

  await trx('restaurants').where('id', restaurantId).update({ organization_id: orgId });
  await trx('subscriptions')
    .where('restaurant_id', restaurantId)
    .whereNull('organization_id')
    .update({ organization_id: orgId });
  await trx('platform_invoices')
    .where('restaurant_id', restaurantId)
    .whereNull('organization_id')
    .update({ organization_id: orgId });

  return orgId;
}

export async function transitionSubscriptionStatusInTrx(
  trx: Knex | Knex.Transaction,
  params: {
    subscriptionId: string;
    toStatus: SaasSubscriptionStatus;
    actorUserId?: string | null;
    actorEmail?: string;
    actorRole?: string;
    reason?: string;
    gracePeriodDays?: number;
    suspendRestaurants?: boolean;
    now?: string;
  },
) {
  const now = params.now || new Date().toISOString();
  const sub = (await trx('subscriptions')
    .where('id', params.subscriptionId)
    .first()) as Record<string, unknown> | undefined;
  if (!sub) {
    throw new AppError(404, 'Abonnement introuvable.');
  }
  const fromStatus = normalizeSubscriptionStatus(sub.status);
  if (!canTransitionSubscriptionStatus(fromStatus, params.toStatus)) {
    throw new AppError(
      409,
      `Transition d’abonnement invalide : ${SAAS_STATUS_LABELS[fromStatus]} → ${SAAS_STATUS_LABELS[params.toStatus]}.`,
    );
  }

  const patch: Record<string, unknown> = { status: params.toStatus };
  if (params.toStatus === 'PAST_DUE') {
    patch.past_due_since = sub.past_due_since || now;
    const graceDays = params.gracePeriodDays ?? 5;
    if (!sub.grace_period_ends_at) {
      patch.grace_period_ends_at = new Date(
        Date.parse(now) + graceDays * 86_400_000,
      ).toISOString();
    }
  } else if (params.toStatus === 'GRACE_PERIOD') {
    const graceDays = params.gracePeriodDays ?? 5;
    patch.grace_period_ends_at =
      sub.grace_period_ends_at ||
      new Date(Date.parse(now) + graceDays * 86_400_000).toISOString();
  } else if (params.toStatus === 'SUSPENDED') {
    patch.suspended_at = now;
    patch.suspension_reason = params.reason || 'Suspension abonnement';
  } else if (params.toStatus === 'CANCELLED') {
    patch.cancelled_at = now;
    patch.cancel_reason = params.reason || 'Résiliation abonnement';
    patch.auto_renew = 0;
  } else if (params.toStatus === 'EXPIRED') {
    patch.expired_at = now;
  } else if (params.toStatus === 'ACTIVE') {
    patch.past_due_since = null;
    patch.grace_period_ends_at = null;
    patch.suspended_at = null;
    patch.suspension_reason = null;
    patch.expired_at = null;
    patch.cancel_at_period_end = 0;
    if (fromStatus === 'SUSPENDED' || fromStatus === 'CANCELLED' || fromStatus === 'EXPIRED') {
      patch.reactivated_at = now;
    }
  }

  await trx('subscriptions').where('id', params.subscriptionId).update(patch);

  const rid = String(sub.restaurant_id);
  const orgId = (sub.organization_id as string | null) || null;

  if (params.toStatus === 'SUSPENDED' && params.suspendRestaurants) {
    const q = orgId
      ? trx('restaurants').where('organization_id', orgId)
      : trx('restaurants').where('id', rid);
    await q.whereNot('status', 'DELETED').update({ status: 'SUSPENDED' });
  } else if (params.toStatus === 'ACTIVE' || params.toStatus === 'TRIAL') {
    const q = orgId
      ? trx('restaurants').where('organization_id', orgId)
      : trx('restaurants').where('id', rid);
    await q.whereNot('status', 'DELETED').update({ status: params.toStatus });
  }

  await logSaasEventInTrx(trx, {
    subscriptionId: params.subscriptionId,
    organizationId: orgId,
    restaurantId: rid,
    eventType: `STATUS_${params.toStatus}`,
    fromStatus,
    toStatus: params.toStatus,
    actorUserId: params.actorUserId || null,
    actorRole: params.actorRole || 'SYSTEM',
    reason: params.reason || null,
    now,
  });

  await recordAudit(trx, {
    actorUserId: params.actorUserId || null,
    actorEmail: params.actorEmail || 'system@restomax.ci',
    actorRole: params.actorRole || 'SYSTEM',
    restaurantId: rid,
    action: `SAAS_SUBSCRIPTION_${params.toStatus}`,
    targetType: 'SUBSCRIPTION',
    targetId: params.subscriptionId,
    details: `${fromStatus} → ${params.toStatus}${params.reason ? ` · ${params.reason}` : ''}`,
  });

  return { fromStatus, toStatus: params.toStatus, restaurantId: rid, organizationId: orgId };
}

export async function computeOrganizationQuotaUsage(
  kx: Knex | Knex.Transaction,
  restaurantId: string,
): Promise<{
  organizationId: string | null;
  establishmentIds: string[];
  usage: SaasQuotaUsage;
}> {
  const rest = (await kx('restaurants')
    .select('id', 'organization_id')
    .where('id', restaurantId)
    .first()) as { id: string; organization_id: string | null } | undefined;

  const orgId = rest?.organization_id || null;
  let establishmentIds = [restaurantId];

  if (orgId) {
    const rows = (await kx('restaurants')
      .select('id')
      .where('organization_id', orgId)
      .whereNull('deleted_at')
      .andWhereNot('status', 'DELETED')) as Array<{ id: string }>;
    if (rows.length > 0) {
      establishmentIds = rows.map((r) => String(r.id));
    }
  }

  const countTable = async (
    table: string,
    extra?: (q: Knex.QueryBuilder) => Knex.QueryBuilder,
  ): Promise<number> => {
    let q = kx(table).whereIn('restaurant_id', establishmentIds);
    if (extra) q = extra(q);
    const res = await q.count<{ c: number | string }>('* as c').first();
    return Number(res?.c || 0);
  };

  const roomsCount = (await kx.schema.hasTable('hotel_rooms'))
    ? await countTable('hotel_rooms', (q) => q.whereNot('status', 'ARCHIVED'))
    : 0;
  const tablesCount = await countTable('dining_tables');
  const menuItemsCount = await countTable('menu_items', (q) => q.whereNull('deleted_at'));

  // Count distinct active users across all establishments in the organization
  const usersRes = (await kx('restaurant_members')
    .whereIn('restaurant_id', establishmentIds)
    .where('status', 'ACTIVE')
    .countDistinct<{ c: number | string }>('user_id as c')
    .first()) as { c: number | string } | undefined;
  const usersCount = Number(usersRes?.c || 0);

  // Estimate storage used from encrypted guest documents
  let estimatedBytes = 0;
  if (await kx.schema.hasTable('hotel_guest_documents')) {
    const docSum = (await kx('hotel_guest_documents')
      .whereIn('restaurant_id', establishmentIds)
      .select(kx.raw("COALESCE(SUM(LENGTH(COALESCE(file_data_encrypted, '')) + 1024), 0) as bytes"))
      .first()) as { bytes?: number | string } | undefined;
    estimatedBytes += Number(docSum?.bytes || 0);
  }
  const storageUsedMb = Math.max(
    0,
    Number((estimatedBytes / (1024 * 1024)).toFixed(2)),
  );

  return {
    organizationId: orgId,
    establishmentIds,
    usage: {
      establishmentsCount: establishmentIds.length,
      roomsCount,
      usersCount,
      tablesCount,
      menuItemsCount,
      storageUsedMb,
    },
  };
}

export function buildQuotaChecks(
  quotas: SaasQuotas,
  usage: SaasQuotaUsage,
): Record<SaasQuotaMetric, SaasQuotaCheckResult> {
  const mk = (
    metric: SaasQuotaMetric,
    current: number,
    limit: number,
  ): SaasQuotaCheckResult => ({
    allowed: current <= limit,
    metric,
    current,
    limit,
    remaining: Math.max(0, limit - current),
    percentUsed: limit > 0 ? Math.min(100, Math.round((current / limit) * 100)) : 100,
  });

  return {
    establishments: mk('establishments', usage.establishmentsCount, quotas.maxEstablishments),
    rooms: mk('rooms', usage.roomsCount, quotas.maxRooms),
    users: mk('users', usage.usersCount, quotas.maxUsers),
    tables: mk('tables', usage.tablesCount, quotas.maxTables),
    menuItems: mk('menuItems', usage.menuItemsCount, quotas.maxMenuItems),
    storageMb: mk('storageMb', usage.storageUsedMb, quotas.maxStorageMb),
  };
}

const QUOTA_LABELS_FR: Record<SaasQuotaMetric, string> = {
  establishments: 'établissements',
  rooms: 'chambres',
  users: 'utilisateurs actifs',
  tables: 'tables',
  menuItems: 'articles au menu',
  storageMb: 'stockage (Mo)',
};

export async function assertQuotaAvailableInTrx(
  trx: Knex | Knex.Transaction,
  restaurantId: string,
  metric: SaasQuotaMetric,
  increment = 1,
) {
  const evaluated = await evaluateEffectiveSubscription(trx, restaurantId);
  if (!evaluated.accessAllowed) {
    throw new AppError(
      403,
      `Abonnement ${SAAS_STATUS_LABELS[evaluated.effectiveStatus].toLowerCase()}. Veuillez régulariser votre abonnement pour continuer.`,
    );
  }
  const { usage } = await computeOrganizationQuotaUsage(trx, restaurantId);
  const checks = buildQuotaChecks(evaluated.quotas, usage);
  const check = checks[metric];
  if (check.current + increment > check.limit) {
    throw new AppError(
      403,
      `Quota de ${QUOTA_LABELS_FR[metric]} atteint (${check.current}/${check.limit}). Passez à une formule supérieure pour ajouter davantage de ${QUOTA_LABELS_FR[metric]}.`,
    );
  }
}

export async function getOrganizationOverview(rid: string) {
  return runWithBypassRls(async () => {
    const conn = getKnex();
    const evaluated = await evaluateEffectiveSubscription(conn, rid);
    const { organizationId, establishmentIds, usage } =
      await computeOrganizationQuotaUsage(conn, rid);

    const org = organizationId
      ? ((await conn('organizations').where('id', organizationId).first()) as
          | Record<string, unknown>
          | undefined)
      : undefined;

    const establishments = (await conn('restaurants')
      .select('id', 'name', 'slug', 'city', 'phone', 'status', 'created_at as createdAt')
      .whereIn('id', establishmentIds)
      .orderBy('created_at', 'asc')) as Array<Record<string, unknown>>;

    return {
      organization: org
        ? {
            id: String(org.id),
            name: String(org.name),
            slug: String(org.slug),
            billingEmail: org.billing_email ? String(org.billing_email) : null,
            billingPhone: org.billing_phone ? String(org.billing_phone) : null,
            taxId: org.tax_id ? String(org.tax_id) : null,
            billingAddress: org.billing_address ? String(org.billing_address) : null,
            country: String(org.country || "Côte d'Ivoire"),
            currency: String(org.currency || 'XOF'),
            status: String(org.status || 'ACTIVE'),
          }
        : null,
      subscription: evaluated,
      usage,
      quotas: evaluated.quotas,
      quotaChecks: buildQuotaChecks(evaluated.quotas, usage),
      establishments,
    };
  });
}

export async function createOrganizationEstablishment(
  auth: AuthContext,
  body: Record<string, unknown>,
) {
  if (auth.role !== 'OWNER' && auth.role !== 'SUPER_ADMIN') {
    throw new AppError(
      403,
      'Seul le propriétaire de l’organisation peut ajouter un nouvel établissement.',
    );
  }
  const sourceRid = auth.restaurantId;
  if (!sourceRid) {
    throw new AppError(400, 'Établissement source manquant.');
  }

  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const city =
    typeof body?.city === 'string' && body.city.trim() ? body.city.trim() : 'Abidjan';
  const address = String(body?.address || '').trim();
  const phone = String(body?.phone || '').trim();
  if (name.length < 2) {
    throw new AppError(400, 'Nom du nouvel établissement requis (min. 2 caractères).');
  }

  const slug = `${slugifyName(name, 'site')}-${Math.floor(1000 + Math.random() * 9000)}`;
  const newRid = generateId('rest');
  const now = new Date().toISOString();

  let orgId = '';
  let sharedSubId: string | null = null;

  await runWithBypassRls(() =>
    withTransaction(async (trx) => {
      orgId = await ensureOrganizationForRestaurantInTrx(trx, sourceRid, {
        ownerUserId: auth.userId,
      });

      const evaluated = await evaluateEffectiveSubscription(trx, sourceRid);
      if (!evaluated.accessAllowed) {
        throw new AppError(
          403,
          `Impossible d’ajouter un établissement : abonnement ${SAAS_STATUS_LABELS[evaluated.effectiveStatus].toLowerCase()}.`,
        );
      }
      sharedSubId = evaluated.subscriptionId;

      // Enforce organization max_establishments quota
      await assertQuotaAvailableInTrx(trx, sourceRid, 'establishments', 1);

      await trx('tenants')
        .insert({
          id: newRid,
          name,
          slug,
          email: auth.email,
          status: evaluated.isTrial ? 'TRIAL' : 'ACTIVE',
          created_at: now,
        })
        .onConflict('id')
        .merge({
          name,
          slug,
          email: auth.email,
          status: evaluated.isTrial ? 'TRIAL' : 'ACTIVE',
        });

      await trx('restaurants').insert({
        id: newRid,
        organization_id: orgId,
        name,
        slug,
        email: auth.email,
        phone,
        address,
        city,
        country: "Côte d'Ivoire",
        currency: 'XOF',
        timezone: 'Africa/Abidjan',
        status: evaluated.isTrial ? 'TRIAL' : 'ACTIVE',
        created_at: now,
      });

      await trx('restaurant_members').insert({
        id: generateId('mem'),
        restaurant_id: newRid,
        user_id: auth.userId,
        role: 'OWNER',
        custom_permissions_json: '[]',
        status: 'ACTIVE',
        created_at: now,
      });

      // Starter categories & tables (NO rogue independent subscription spawned — shares org subscription!)
      await trx('menu_categories').insert([
        {
          id: generateId('cat'),
          restaurant_id: newRid,
          name: 'Plats Principaux',
          station: 'KITCHEN',
          sort_order: 1,
          active: 1,
        },
        {
          id: generateId('cat'),
          restaurant_id: newRid,
          name: 'Boissons & Bar',
          station: 'BAR',
          sort_order: 2,
          active: 1,
        },
      ]);

      for (let i = 1; i <= 4; i++) {
        const tblId = generateId('tbl');
        await trx('dining_tables').insert({
          id: tblId,
          restaurant_id: newRid,
          zone: 'Salle principale',
          label: `Table 0${i}`,
          capacity: 4,
          status: 'AVAILABLE',
          pos_x: 60 + ((i - 1) % 2) * 180,
          pos_y: 60 + Math.floor((i - 1) / 2) * 160,
          shape: 'ROUND',
        });
        await trx('qr_codes').insert({
          id: generateId('qr'),
          restaurant_id: newRid,
          table_id: tblId,
          token: `${slug}-t${i}-v1`,
          version: 1,
          status: 'ACTIVE',
          created_at: now,
        });
      }

      await logSaasEventInTrx(trx, {
        subscriptionId: sharedSubId,
        organizationId: orgId,
        restaurantId: newRid,
        eventType: 'ESTABLISHMENT_ADDED',
        actorUserId: auth.userId,
        actorRole: auth.role,
        reason: `Établissement ajouté à l’organisation : ${name}`,
        metadata: { city, sharedSubscriptionId: sharedSubId },
        now,
      });

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: newRid,
        action: 'ORGANIZATION_ESTABLISHMENT_ADDED',
        targetType: 'RESTAURANT',
        targetId: newRid,
        details: `Nouvel établissement rattaché à ${orgId} sous l’abonnement partagé ${sharedSubId || 'N/A'}`,
      });
    }),
  );

  return {
    restaurantId: newRid,
    organizationId: orgId,
    sharedSubscriptionId: sharedSubId,
    name,
    slug,
    city,
    status: 'ACTIVE',
    role: 'OWNER',
  };
}

export async function changeSubscriptionPlan(
  auth: AuthContext,
  body: Record<string, unknown>,
  baseUrl = '',
) {
  const rid = auth.restaurantId!;
  const planId = typeof body?.planId === 'string' ? body.planId.trim() : '';
  const billingCycle: 'MONTHLY' | 'YEARLY' =
    body?.billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
  const paymentMethod = String(body?.paymentMethod || 'WAVE').toUpperCase();
  const requestedProvider = body?.provider
    ? normalizePaymentProvider(String(body.provider))
    : undefined;

  if (!planId) {
    throw new AppError(400, 'Formule cible requise.');
  }
  const validMethods = [
    'WAVE',
    'ORANGE_MONEY',
    'MTN_MOMO',
    'MOOV_MONEY',
    'CARD',
    'BANK_TRANSFER',
  ];
  if (!validMethods.includes(paymentMethod)) {
    throw new AppError(400, 'Moyen de paiement invalide.');
  }

  return runWithBypassRls(async () => {
    const conn = getKnex();
    const targetPlan = (await conn('plans')
      .where({ id: planId, active: 1 })
      .first()) as Record<string, unknown> | undefined;
    if (!targetPlan) {
      throw new AppError(404, 'Formule tarifaire introuvable ou inactive.');
    }

    const evaluated = await evaluateEffectiveSubscription(conn, rid);
    const { usage } = await computeOrganizationQuotaUsage(conn, rid);
    const targetQuotas = extractPlanQuotas(targetPlan);
    const targetChecks = buildQuotaChecks(targetQuotas, usage);

    // Block downgrade when current org usage exceeds the target plan quotas
    const exceeded = Object.values(targetChecks).filter((c) => !c.allowed);
    if (exceeded.length > 0) {
      const details = exceeded
        .map((c) => `${QUOTA_LABELS_FR[c.metric]} (${c.current}/${c.limit})`)
        .join(', ');
      throw new AppError(
        409,
        `Changement vers la formule ${String(targetPlan.name)} impossible : votre utilisation actuelle dépasse les quotas (${details}).`,
      );
    }

    const amountXof =
      billingCycle === 'YEARLY'
        ? Math.round(Number(targetPlan.price_yearly_xof || 0))
        : Math.round(Number(targetPlan.price_monthly_xof || 0));

    const resto = (await conn('restaurants').select('name').where('id', rid).first()) as
      | { name: string }
      | undefined;
    const now = new Date();
    const nowIso = now.toISOString();
    const invoiceId = generateId('inv');
    const invoiceNumber = `INV-${now.getFullYear()}-${crypto.randomInt(10000, 99999)}`;
    const days = billingCycle === 'YEARLY' ? 365 : 30;
    const periodEnd = new Date(now.getTime() + days * 86_400_000).toISOString();

    const isManual = paymentMethod === 'BANK_TRANSFER' || requestedProvider === 'MANUAL';

    let gatewayInit: Awaited<ReturnType<typeof createUniversalSubscriptionCheckout>> | null =
      null;
    if (!isManual) {
      gatewayInit = await createUniversalSubscriptionCheckout({
        invoiceId,
        invoiceNumber,
        restaurantId: rid,
        restaurantName: String(resto?.name || 'Établissement'),
        planId: String(targetPlan.id),
        planName: String(targetPlan.name),
        billingCycle,
        amountXof,
        paymentMethod,
        baseUrl: baseUrl || process.env.APP_URL || 'http://localhost:3000',
        isRenewal: false,
      });
    }

    const isPending = isManual || (!gatewayInit?.simulated && Boolean(gatewayInit?.checkoutUrl));
    const providerName: SaasPaymentProviderId = isManual
      ? 'MANUAL'
      : (normalizePaymentProvider(gatewayInit?.provider) as SaasPaymentProviderId);

    const outcome = await withTransaction(async (trx) => {
      const orgId = await ensureOrganizationForRestaurantInTrx(trx, rid, {
        ownerUserId: auth.userId,
      });
      const currentSubId = evaluated.subscriptionId;

      await trx('platform_invoices').insert({
        id: invoiceId,
        invoice_number: invoiceNumber,
        restaurant_id: rid,
        organization_id: orgId,
        subscription_id: currentSubId,
        amount_xof: amountXof,
        subtotal_xof: amountXof,
        tax_xof: 0,
        status: isPending ? 'PENDING' : 'PAID',
        payment_method: paymentMethod,
        provider: providerName,
        provider_reference: gatewayInit?.paymentToken || invoiceNumber,
        mode: gatewayInit?.mode || 'LIVE',
        payment_token: gatewayInit?.paymentToken || `manual_${invoiceId}`,
        checkout_url: gatewayInit?.checkoutUrl || '',
        plan_id: String(targetPlan.id),
        billing_cycle: billingCycle,
        is_renewal: 0,
        type: 'UPGRADE',
        due_at: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
        paid_at: isPending ? null : nowIso,
        reconciled_at: isPending ? null : nowIso,
        line_items_json: JSON.stringify([
          {
            label: `Changement de formule vers ${String(targetPlan.name)} (${billingCycle === 'YEARLY' ? 'Annuel' : 'Mensuel'})`,
            amountXof,
            quantity: 1,
          },
        ]),
        created_at: nowIso,
      });

      await upsertSaasTransactionInTrx(trx, {
        idempotencyKey: `plan_change_${invoiceId}`,
        invoiceId,
        subscriptionId: currentSubId,
        organizationId: orgId,
        restaurantId: rid,
        provider: providerName,
        providerReference: gatewayInit?.paymentToken || invoiceNumber,
        paymentMethod,
        amountXof,
        currency: 'XOF',
        status: isPending ? 'PENDING' : 'VERIFIED',
        verifiedServerSide: !isPending,
        reconciledAt: isPending ? null : nowIso,
        now: nowIso,
      });

      if (!isPending) {
        if (currentSubId) {
          await trx('subscriptions').where('id', currentSubId).update({
            plan_id: String(targetPlan.id),
            billing_cycle: billingCycle,
            status: 'ACTIVE',
            organization_id: orgId,
            current_period_start: nowIso,
            current_period_end: periodEnd,
            past_due_since: null,
            grace_period_ends_at: null,
            suspended_at: null,
            suspension_reason: null,
            expired_at: null,
            cancel_at_period_end: 0,
            last_payment_status: 'PAID',
          });
        } else {
          await trx('subscriptions').insert({
            id: generateId('sub'),
            restaurant_id: rid,
            organization_id: orgId,
            plan_id: String(targetPlan.id),
            billing_cycle: billingCycle,
            status: 'ACTIVE',
            current_period_start: nowIso,
            current_period_end: periodEnd,
            auto_renew: 1,
            preferred_payment_method: paymentMethod,
            last_payment_status: 'PAID',
            created_at: nowIso,
          });
        }

        await trx('restaurants')
          .where('organization_id', orgId)
          .whereNot('status', 'DELETED')
          .update({ status: 'ACTIVE' });

        await logSaasEventInTrx(trx, {
          subscriptionId: currentSubId,
          organizationId: orgId,
          restaurantId: rid,
          eventType: 'PLAN_CHANGED',
          fromStatus: evaluated.effectiveStatus,
          toStatus: 'ACTIVE',
          actorUserId: auth.userId,
          actorRole: auth.role,
          reason: `Passage de ${evaluated.planName || 'aucune'} vers ${String(targetPlan.name)} (${billingCycle})`,
          metadata: { fromPlanId: evaluated.planId, toPlanId: targetPlan.id, amountXof },
          now: nowIso,
        });

        await recordSaasNotificationInTrx(trx, {
          organizationId: orgId,
          restaurantId: rid,
          subscriptionId: currentSubId,
          type: 'PLAN_CHANGED',
          title: `Formule mise à jour : ${String(targetPlan.name)}`,
          message: `Votre organisation est désormais sur la formule ${String(targetPlan.name)} (${billingCycle === 'YEARLY' ? 'annuel' : 'mensuel'}). Facture ${invoiceNumber} réglée.`,
          dedupeKey: `plan_changed_${invoiceId}`,
          now: nowIso,
        });
      }

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: isPending ? 'SAAS_PLAN_CHANGE_PENDING' : 'SAAS_PLAN_CHANGED',
        targetType: 'INVOICE',
        targetId: invoiceId,
        details: `${String(targetPlan.name)} (${billingCycle}) · ${amountXof} FCFA · ${providerName}`,
      });

      return {
        status: isPending ? 'PENDING_PAYMENT' : 'PAID',
        invoiceId,
        invoiceNumber,
        provider: providerName,
        paymentToken: gatewayInit?.paymentToken || null,
        checkoutUrl: gatewayInit?.checkoutUrl || null,
        planId: String(targetPlan.id),
        planName: String(targetPlan.name),
        billingCycle,
        amountXof,
        currentPeriodEnd: isPending ? evaluated.currentPeriodEnd : periodEnd,
      };
    });

    if (outcome.status === 'PAID') {
      broadcastRestaurantEvent(rid, 'subscription:updated', {
        status: 'ACTIVE',
        planId: outcome.planId,
        planName: outcome.planName,
      });
      broadcastSuperAdminEvent('billing:updated', { invoiceId, status: 'PAID' });
    }

    return outcome;
  });
}

export async function cancelSubscription(
  auth: AuthContext,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const reason = String(body?.reason || 'Résiliation demandée par le propriétaire').trim().slice(0, 500);
  const immediate = Boolean(body?.immediate);

  return runWithBypassRls(() =>
    withTransaction(async (trx) => {
      const evaluated = await evaluateEffectiveSubscription(trx, rid);
      if (!evaluated.subscriptionId) {
        throw new AppError(404, 'Aucun abonnement actif à résilier.');
      }
      const now = new Date().toISOString();

      if (immediate) {
        await transitionSubscriptionStatusInTrx(trx, {
          subscriptionId: evaluated.subscriptionId,
          toStatus: 'CANCELLED',
          actorUserId: auth.userId,
          actorEmail: auth.email,
          actorRole: auth.role,
          reason,
          suspendRestaurants: false,
          now,
        });
      } else {
        await trx('subscriptions').where('id', evaluated.subscriptionId).update({
          cancel_at_period_end: 1,
          auto_renew: 0,
          cancel_reason: reason,
        });
        await logSaasEventInTrx(trx, {
          subscriptionId: evaluated.subscriptionId,
          organizationId: evaluated.organizationId,
          restaurantId: rid,
          eventType: 'CANCEL_SCHEDULED',
          fromStatus: evaluated.effectiveStatus,
          toStatus: evaluated.effectiveStatus,
          actorUserId: auth.userId,
          actorRole: auth.role,
          reason,
          now,
        });
      }

      await recordSaasNotificationInTrx(trx, {
        organizationId: evaluated.organizationId,
        restaurantId: rid,
        subscriptionId: evaluated.subscriptionId,
        type: 'SUBSCRIPTION_CANCELLED',
        title: immediate ? 'Abonnement résilié' : 'Résiliation programmée',
        message: immediate
          ? `Votre abonnement a été résilié immédiatement. Motif : ${reason}`
          : `Le renouvellement automatique a été désactivé. Votre accès restera actif jusqu’à la fin de la période en cours.`,
        dedupeKey: `cancel_${evaluated.subscriptionId}_${immediate ? 'now' : 'end'}_${now.slice(0, 10)}`,
        now,
      });

      broadcastRestaurantEvent(rid, 'subscription:updated', {
        subscriptionId: evaluated.subscriptionId,
        status: immediate ? 'CANCELLED' : evaluated.effectiveStatus,
        cancelAtPeriodEnd: !immediate,
      });

      return {
        ok: true,
        subscriptionId: evaluated.subscriptionId,
        status: immediate ? 'CANCELLED' : evaluated.effectiveStatus,
        cancelAtPeriodEnd: !immediate,
      };
    }),
  );
}

export async function reactivateSubscription(
  auth: AuthContext,
  body: Record<string, unknown>,
  baseUrl = '',
) {
  const rid = auth.restaurantId!;
  return runWithBypassRls(async () => {
    const conn = getKnex();
    const evaluated = await evaluateEffectiveSubscription(conn, rid);
    if (!evaluated.subscriptionId || !evaluated.planId) {
      throw new AppError(404, 'Aucun abonnement à réactiver.');
    }

    // If still within period and only scheduled to cancel at period end, simply undo
    if (evaluated.accessAllowed && evaluated.cancelAtPeriodEnd) {
      await withTransaction(async (trx) => {
        await trx('subscriptions').where('id', evaluated.subscriptionId!).update({
          cancel_at_period_end: 0,
          auto_renew: 1,
          cancel_reason: null,
        });
        await logSaasEventInTrx(trx, {
          subscriptionId: evaluated.subscriptionId,
          organizationId: evaluated.organizationId,
          restaurantId: rid,
          eventType: 'REACTIVATED',
          fromStatus: evaluated.effectiveStatus,
          toStatus: evaluated.effectiveStatus,
          actorUserId: auth.userId,
          actorRole: auth.role,
          reason: 'Annulation de la résiliation programmée',
        });
      });
      return {
        status: 'ACTIVE',
        reactivated: true,
        subscriptionId: evaluated.subscriptionId,
      };
    }

    // Otherwise require a verified payment via changeSubscriptionPlan on the same plan
    return changeSubscriptionPlan(
      auth,
      {
        planId: body?.planId || evaluated.planId,
        billingCycle: body?.billingCycle || evaluated.billingCycle || 'MONTHLY',
        paymentMethod: body?.paymentMethod || 'WAVE',
        provider: body?.provider,
      },
      baseUrl,
    );
  });
}

/**
 * Reconciles a subscription invoice strictly via server-side verification
 * against the payment provider OR explicit SuperAdmin manual reconciliation.
 * Never trusts a frontend redirect URL alone.
 */
export async function reconcileSaasInvoice(
  auth: AuthContext,
  invoiceId: string,
  options?: { manualReference?: string; notes?: string },
) {
  return runWithBypassRls(async () => {
    const conn = getKnex();
    const inv = (await conn('platform_invoices').where('id', invoiceId).first()) as
      | Record<string, unknown>
      | undefined;
    if (!inv) {
      throw new AppError(404, 'Facture d’abonnement introuvable.');
    }

    const invRid = String(inv.restaurant_id);
    if (auth.role !== 'SUPER_ADMIN' && auth.restaurantId !== invRid) {
      throw new AppError(403, 'Accès refusé à cette facture.');
    }

    if (String(inv.status) === 'PAID') {
      return {
        status: 'PAID',
        alreadyPaid: true,
        invoiceId,
        invoiceNumber: String(inv.invoice_number),
      };
    }

    const isSuperAdminManual =
      auth.role === 'SUPER_ADMIN' && Boolean(options?.manualReference);

    let confirmedAmountXof = Number(inv.amount_xof);
    let providerRef = String(inv.provider_reference || inv.payment_token || '');

    if (!isSuperAdminManual) {
      const token = String(inv.payment_token || '');
      if (!token || String(inv.provider || '').toUpperCase() === 'MANUAL') {
        return {
          status: 'PENDING_PAYMENT',
          verified: false,
          invoiceId,
          message:
            'Paiement manuel en attente de rapprochement comptable par l’administrateur plateforme.',
        };
      }

      const verify = await confirmUniversalPaymentSession(token);
      if (!verify.completed) {
        if (verify.status === 'failed' || verify.status === 'cancelled') {
          const termStatus = verify.status === 'failed' ? 'FAILED' : 'CANCELLED';
          await withTransaction(async (trx) => {
            await trx('platform_invoices')
              .where('id', invoiceId)
              .where('status', 'PENDING')
              .update({
                status: termStatus,
                failure_reason: verify.providerMessage || 'Paiement refusé ou annulé',
              });
            await upsertSaasTransactionInTrx(trx, {
              idempotencyKey: `reconcile_${invoiceId}_${token}`,
              invoiceId,
              subscriptionId: (inv.subscription_id as string | null) || null,
              organizationId: (inv.organization_id as string | null) || null,
              restaurantId: invRid,
              provider: String(inv.provider || 'UNIVERSAL_API'),
              providerReference: token,
              paymentMethod: String(inv.payment_method || 'WAVE'),
              amountXof: Number(inv.amount_xof),
              status: termStatus,
              failureReason: verify.providerMessage || null,
              verifiedServerSide: true,
            });
          });
          return {
            status: termStatus,
            verified: true,
            invoiceId,
            message: verify.providerMessage || 'Paiement échoué ou annulé.',
          };
        }
        return {
          status: 'PENDING_PAYMENT',
          verified: false,
          invoiceId,
          message:
            verify.providerMessage ||
            'Transaction encore en attente côté passerelle. Une redirection seule ne valide pas le paiement.',
        };
      }

      if (verify.currency && verify.currency !== 'XOF') {
        throw new AppError(400, 'Devise incohérente détectée lors de la vérification serveur.');
      }
      if (verify.amountXof !== undefined && Math.round(verify.amountXof) < Math.round(Number(inv.amount_xof))) {
        throw new AppError(400, 'Montant vérifié inférieur au montant facturé.');
      }
      confirmedAmountXof = verify.amountXof ?? confirmedAmountXof;
    } else {
      providerRef = String(options!.manualReference).trim();
    }

    const now = new Date();
    const nowIso = now.toISOString();

    const result = await withTransaction(async (trx) => {
      const locked = (await trx('platform_invoices').where('id', invoiceId).first()) as
        | Record<string, unknown>
        | undefined;
      if (!locked || String(locked.status) === 'PAID') {
        return { alreadyPaid: true, subscriptionId: String(inv.subscription_id || ''), periodEnd: null };
      }

      const orgId = await ensureOrganizationForRestaurantInTrx(trx, invRid);
      const cycle: 'MONTHLY' | 'YEARLY' =
        locked.billing_cycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
      const days = cycle === 'YEARLY' ? 365 : 30;
      const existingSub = (await trx('subscriptions')
        .where('restaurant_id', invRid)
        .orderBy('created_at', 'desc')
        .first()) as Record<string, unknown> | undefined;

      const isRenewal = Boolean(Number(locked.is_renewal || 0));
      const baseMs =
        isRenewal && existingSub?.current_period_end
          ? Math.max(now.getTime(), Date.parse(String(existingSub.current_period_end)))
          : now.getTime();
      const periodEnd = new Date(baseMs + days * 86_400_000).toISOString();
      const planId = String(locked.plan_id || existingSub?.plan_id || 'plan_essentiel');

      await trx('platform_invoices').where('id', invoiceId).update({
        status: 'PAID',
        paid_at: nowIso,
        reconciled_at: nowIso,
        provider_reference: providerRef,
        notes: options?.notes || locked.notes || null,
      });

      let subId = existingSub ? String(existingSub.id) : '';
      if (subId) {
        await trx('subscriptions').where('id', subId).update({
          plan_id: planId,
          billing_cycle: cycle,
          status: 'ACTIVE',
          organization_id: orgId,
          current_period_start: nowIso,
          current_period_end: periodEnd,
          past_due_since: null,
          grace_period_ends_at: null,
          suspended_at: null,
          suspension_reason: null,
          expired_at: null,
          cancel_at_period_end: 0,
          reactivated_at: nowIso,
          last_payment_status: 'PAID',
          failed_renewal_count: 0,
        });
      } else {
        subId = generateId('sub');
        await trx('subscriptions').insert({
          id: subId,
          restaurant_id: invRid,
          organization_id: orgId,
          plan_id: planId,
          billing_cycle: cycle,
          status: 'ACTIVE',
          current_period_start: nowIso,
          current_period_end: periodEnd,
          auto_renew: 1,
          preferred_payment_method: String(locked.payment_method || 'WAVE'),
          last_payment_status: 'PAID',
          created_at: nowIso,
        });
      }

      await trx('restaurants')
        .where('organization_id', orgId)
        .whereNot('status', 'DELETED')
        .update({ status: 'ACTIVE' });

      await upsertSaasTransactionInTrx(trx, {
        idempotencyKey: `reconcile_${invoiceId}_${providerRef || 'verified'}`,
        invoiceId,
        subscriptionId: subId,
        organizationId: orgId,
        restaurantId: invRid,
        provider: String(locked.provider || 'UNIVERSAL_API'),
        providerReference: providerRef || null,
        paymentMethod: String(locked.payment_method || 'WAVE'),
        amountXof: confirmedAmountXof,
        currency: 'XOF',
        status: 'VERIFIED',
        verifiedServerSide: true,
        reconciledAt: nowIso,
        reconciledByUserId: auth.userId,
        rawSummary: { manual: isSuperAdminManual, notes: options?.notes || null },
        now: nowIso,
      });

      await logSaasEventInTrx(trx, {
        subscriptionId: subId,
        organizationId: orgId,
        restaurantId: invRid,
        eventType: isSuperAdminManual ? 'MANUAL_RECONCILIATION_PAID' : 'PAYMENT_VERIFIED',
        fromStatus: existingSub ? String(existingSub.status) : null,
        toStatus: 'ACTIVE',
        actorUserId: auth.userId,
        actorRole: auth.role,
        reason: isSuperAdminManual
          ? `Rapprochement manuel réf. ${providerRef}`
          : 'Vérification serveur de la transaction réussie',
        now: nowIso,
      });

      await recordSaasNotificationInTrx(trx, {
        organizationId: orgId,
        restaurantId: invRid,
        subscriptionId: subId,
        type: 'PAYMENT_CONFIRMED',
        title: 'Paiement confirmé',
        message: `Votre facture ${String(locked.invoice_number)} (${confirmedAmountXof.toLocaleString('fr-FR')} FCFA) a été vérifiée et votre abonnement est actif.`,
        dedupeKey: `paid_${invoiceId}`,
        now: nowIso,
      });

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: invRid,
        action: isSuperAdminManual
          ? 'SAAS_INVOICE_MANUAL_RECONCILED'
          : 'SAAS_INVOICE_VERIFIED_SERVER_SIDE',
        targetType: 'INVOICE',
        targetId: invoiceId,
        details: `Facture ${String(locked.invoice_number)} · ${confirmedAmountXof} FCFA · Réf ${providerRef || 'N/A'}`,
      });

      return { alreadyPaid: false, subscriptionId: subId, periodEnd };
    });

    if (!result.alreadyPaid) {
      broadcastRestaurantEvent(invRid, 'subscription:updated', {
        subscriptionId: result.subscriptionId,
        status: 'ACTIVE',
      });
      broadcastSuperAdminEvent('billing:updated', { invoiceId, status: 'PAID' });
    }

    return {
      status: 'PAID',
      verified: true,
      alreadyPaid: result.alreadyPaid,
      invoiceId,
      subscriptionId: result.subscriptionId,
      currentPeriodEnd: result.periodEnd,
    };
  });
}

export async function listSaasBillingHistory(rid: string) {
  return runWithBypassRls(async () => {
    const conn = getKnex();
    const rest = (await conn('restaurants')
      .select('organization_id')
      .where('id', rid)
      .first()) as { organization_id: string | null } | undefined;
    const orgId = rest?.organization_id || null;

    const scopeWhere = (q: Knex.QueryBuilder) =>
      orgId
        ? q.where((b) => b.where('organization_id', orgId).orWhere('restaurant_id', rid))
        : q.where('restaurant_id', rid);

    const transactions = await scopeWhere(conn('saas_payment_transactions'))
      .select(
        'id',
        'invoice_id as invoiceId',
        'subscription_id as subscriptionId',
        'provider',
        'provider_reference as providerReference',
        'payment_method as paymentMethod',
        'amount_xof as amountXof',
        'currency',
        'status',
        'failure_reason as failureReason',
        'verified_server_side as verifiedServerSide',
        'reconciled_at as reconciledAt',
        'created_at as createdAt',
      )
      .orderBy('created_at', 'desc')
      .limit(50);

    const events = await scopeWhere(conn('saas_subscription_events'))
      .select(
        'id',
        'event_type as eventType',
        'from_status as fromStatus',
        'to_status as toStatus',
        'actor_role as actorRole',
        'reason',
        'created_at as createdAt',
      )
      .orderBy('created_at', 'desc')
      .limit(50);

    const notifications = await scopeWhere(conn('saas_notifications'))
      .select(
        'id',
        'type',
        'channel',
        'title',
        'message',
        'sent_at as sentAt',
        'read_at as readAt',
      )
      .orderBy('created_at', 'desc')
      .limit(30);

    return {
      transactions: (transactions as Array<Record<string, unknown>>).map((t) => ({
        ...t,
        verifiedServerSide: Boolean(Number(t.verifiedServerSide || 0)),
      })),
      events,
      notifications,
      providers: SAAS_PAYMENT_PROVIDERS,
    };
  });
}

export async function markSaasNotificationRead(auth: AuthContext, notificationId: string) {
  const rid = auth.restaurantId!;
  return runWithBypassRls(async () => {
    const conn = getKnex();
    const rest = (await conn('restaurants')
      .select('organization_id')
      .where('id', rid)
      .first()) as { organization_id: string | null } | undefined;
    const orgId = rest?.organization_id || null;

    const notif = (await conn('saas_notifications')
      .where('id', notificationId)
      .first()) as { id: string; restaurant_id: string | null; organization_id: string | null } | undefined;
    if (!notif) throw new AppError(404, 'Notification introuvable.');

    const allowed =
      notif.restaurant_id === rid || (orgId && notif.organization_id === orgId);
    if (!allowed) throw new AppError(403, 'Accès refusé à cette notification.');

    await conn('saas_notifications')
      .where('id', notificationId)
      .update({ read_at: new Date().toISOString() });
    return { ok: true };
  });
}

/**
 * Full 7-state lifecycle engine + expiry/renewal notifications (idempotent per milestone).
 * Called by cronService and SuperAdmin manual trigger.
 */
export async function runSaasLifecycleAndNotifications(
  nowMs = Date.now(),
  kx?: Knex,
) {
  const conn = kx || getKnex();
  const nowIso = new Date(nowMs).toISOString();

  let pastDueCount = 0;
  let graceCount = 0;
  let expiredCount = 0;
  let cancelledCount = 0;
  let suspendedCount = 0;
  let notificationsCreated = 0;

  await runWithBypassRls(() =>
    withTransaction(async (trx) => {
      const subs = (await trx('subscriptions as s')
        .leftJoin('plans as p', 'p.id', 's.plan_id')
        .select(
          's.id',
          's.restaurant_id',
          's.organization_id',
          's.status',
          's.trial_ends_at',
          's.current_period_end',
          's.grace_period_ends_at',
          's.past_due_since',
          's.cancel_at_period_end',
          'p.name as plan_name',
          'p.grace_period_days',
        )
        .whereIn('s.status', ['TRIAL', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD'])) as Array<
        Record<string, unknown>
      >;

      for (const sub of subs) {
        const subId = String(sub.id);
        const rid = String(sub.restaurant_id);
        const orgId = (sub.organization_id as string | null) || null;
        const status = normalizeSubscriptionStatus(sub.status);
        const planName = String(sub.plan_name || 'Abonnement');
        const graceDays = Number.isFinite(Number(sub.grace_period_days))
          ? Math.max(0, Math.round(Number(sub.grace_period_days)))
          : 5;
        const graceMs = graceDays * 86_400_000;
        const cancelAtPeriodEnd = Boolean(Number(sub.cancel_at_period_end || 0));

        const deadlineRaw =
          status === 'TRIAL'
            ? (sub.trial_ends_at || sub.current_period_end) as string | null
            : sub.current_period_end as string | null;

        if (deadlineRaw && (status === 'TRIAL' || status === 'ACTIVE')) {
          const deadlineMs = Date.parse(deadlineRaw);
          if (Number.isFinite(deadlineMs)) {
            const daysLeft = Math.ceil((deadlineMs - nowMs) / 86_400_000);
            const dateTag = deadlineRaw.slice(0, 10);

            if (daysLeft === 7 || daysLeft === 3 || daysLeft === 1 || daysLeft === 0) {
              const type: SaasNotificationType =
                daysLeft === 0
                  ? 'DUE_TODAY'
                  : status === 'TRIAL'
                    ? daysLeft === 7
                      ? 'TRIAL_EXPIRING_7D'
                      : daysLeft === 3
                        ? 'TRIAL_EXPIRING_3D'
                        : 'TRIAL_EXPIRING_1D'
                    : daysLeft === 7
                      ? 'RENEWAL_DUE_7D'
                      : daysLeft === 3
                        ? 'RENEWAL_DUE_3D'
                        : 'RENEWAL_DUE_1D';

              const created = await recordSaasNotificationInTrx(trx, {
                organizationId: orgId,
                restaurantId: rid,
                subscriptionId: subId,
                type,
                title:
                  daysLeft === 0
                    ? `Échéance aujourd’hui · ${planName}`
                    : status === 'TRIAL'
                      ? `Essai gratuit : ${daysLeft} jour${daysLeft > 1 ? 's' : ''} restant${daysLeft > 1 ? 's' : ''}`
                      : `Renouvellement dans ${daysLeft} jour${daysLeft > 1 ? 's' : ''}`,
                message:
                  daysLeft === 0
                    ? `Votre formule ${planName} arrive à échéance aujourd’hui. Renouvelez dès maintenant pour éviter toute interruption.`
                    : `Votre formule ${planName} expire dans ${daysLeft} jour${daysLeft > 1 ? 's' : ''}. Pensez à renouveler depuis votre espace Abonnement.`,
                dedupeKey: `${type}_${subId}_${dateTag}`,
                now: nowIso,
              });
              if (created) notificationsCreated++;
            }

            if (deadlineMs <= nowMs) {
              if (status === 'ACTIVE' && cancelAtPeriodEnd) {
                await transitionSubscriptionStatusInTrx(trx, {
                  subscriptionId: subId,
                  toStatus: 'CANCELLED',
                  reason: 'Fin de période après demande de résiliation',
                  now: nowIso,
                });
                cancelledCount++;
                await recordSaasNotificationInTrx(trx, {
                  organizationId: orgId,
                  restaurantId: rid,
                  subscriptionId: subId,
                  type: 'SUBSCRIPTION_CANCELLED',
                  title: 'Abonnement résilié',
                  message: 'Votre abonnement a pris fin comme demandé.',
                  dedupeKey: `expired_cancel_${subId}_${dateTag}`,
                  now: nowIso,
                });
              } else if (graceMs <= 0) {
                await transitionSubscriptionStatusInTrx(trx, {
                  subscriptionId: subId,
                  toStatus: 'EXPIRED',
                  reason: 'Échéance dépassée (sans délai de grâce)',
                  now: nowIso,
                });
                expiredCount++;
                await recordSaasNotificationInTrx(trx, {
                  organizationId: orgId,
                  restaurantId: rid,
                  subscriptionId: subId,
                  type: 'SUBSCRIPTION_EXPIRED',
                  title: 'Abonnement expiré',
                  message: 'Votre abonnement est expiré. L’accès aux modules est suspendu jusqu’au renouvellement.',
                  dedupeKey: `expired_${subId}_${dateTag}`,
                  now: nowIso,
                });
              } else {
                const nextState: SaasSubscriptionStatus =
                  status === 'TRIAL' ? 'GRACE_PERIOD' : 'PAST_DUE';
                await transitionSubscriptionStatusInTrx(trx, {
                  subscriptionId: subId,
                  toStatus: nextState,
                  gracePeriodDays: graceDays,
                  reason: `Échéance dépassée, délai de grâce (${graceDays}j) ouvert`,
                  now: nowIso,
                });
                if (nextState === 'GRACE_PERIOD') graceCount++;
                else pastDueCount++;

                const created = await recordSaasNotificationInTrx(trx, {
                  organizationId: orgId,
                  restaurantId: rid,
                  subscriptionId: subId,
                  type: nextState === 'GRACE_PERIOD' ? 'GRACE_PERIOD_STARTED' : 'PAST_DUE_ALERT',
                  title:
                    nextState === 'GRACE_PERIOD'
                      ? 'Période de grâce démarrée'
                      : 'Paiement en retard',
                  message: `Votre formule ${planName} a dépassé son échéance. Vous disposez de ${graceDays} jours pour régulariser avant la coupure des modules.`,
                  dedupeKey: `${nextState}_${subId}_${dateTag}`,
                  now: nowIso,
                });
                if (created) notificationsCreated++;
              }
            }
          }
        } else if (status === 'PAST_DUE' || status === 'GRACE_PERIOD') {
          const anchorRaw = (sub.grace_period_ends_at ||
            sub.past_due_since ||
            sub.current_period_end ||
            sub.trial_ends_at) as string | null;
          if (!anchorRaw) continue;
          const anchorMs = Date.parse(anchorRaw);
          if (!Number.isFinite(anchorMs)) continue;
          const graceEndMs = sub.grace_period_ends_at ? anchorMs : anchorMs + graceMs;
          if (graceEndMs <= nowMs) {
            await transitionSubscriptionStatusInTrx(trx, {
              subscriptionId: subId,
              toStatus: 'EXPIRED',
              reason: 'Fin de période de grâce sans règlement',
              now: nowIso,
            });
            expiredCount++;
            const created = await recordSaasNotificationInTrx(trx, {
              organizationId: orgId,
              restaurantId: rid,
              subscriptionId: subId,
              type: 'SUBSCRIPTION_EXPIRED',
              title: 'Abonnement expiré',
              message: `Le délai de grâce pour ${planName} est écoulé. Renouvelez pour réactiver vos modules.`,
              dedupeKey: `expired_grace_${subId}_${anchorRaw.slice(0, 10)}`,
              now: nowIso,
            });
            if (created) notificationsCreated++;
          }
        }
      }
    }, conn),
  );

  return {
    pastDueCount,
    graceCount,
    expiredCount,
    cancelledCount,
    suspendedCount,
    notificationsCreated,
  };
}

export async function getSaasCommercialDashboard(kx?: Knex) {
  return runWithBypassRls(async () => {
    const conn = kx || getKnex();
    const nowMs = Date.now();
    const in7DaysIso = new Date(nowMs + 7 * 86_400_000).toISOString();

    const subs = (await conn('subscriptions as s')
      .leftJoin('plans as p', 'p.id', 's.plan_id')
      .select(
        's.id',
        's.status',
        's.billing_cycle',
        's.trial_ends_at',
        's.current_period_end',
        's.organization_id',
        's.restaurant_id',
        'p.code as plan_code',
        'p.name as plan_name',
        'p.price_monthly_xof',
        'p.price_yearly_xof',
      )) as Array<Record<string, unknown>>;

    const statusCounts: Record<SaasSubscriptionStatus, number> = {
      TRIAL: 0,
      ACTIVE: 0,
      PAST_DUE: 0,
      GRACE_PERIOD: 0,
      SUSPENDED: 0,
      CANCELLED: 0,
      EXPIRED: 0,
    };

    const planMap = new Map<string, { planCode: string; planName: string; count: number; mrrXof: number }>();
    let mrrXof = 0;
    let expiringSoonCount = 0;

    for (const s of subs) {
      const st = normalizeSubscriptionStatus(s.status);
      statusCounts[st]++;

      const monthlyEq =
        s.billing_cycle === 'YEARLY'
          ? Math.round(Number(s.price_yearly_xof || 0) / 12)
          : Math.round(Number(s.price_monthly_xof || 0));

      const pCode = String(s.plan_code || 'UNKNOWN');
      const pName = String(s.plan_name || pCode);
      const entry = planMap.get(pCode) || { planCode: pCode, planName: pName, count: 0, mrrXof: 0 };
      entry.count++;

      if (st === 'ACTIVE' || st === 'PAST_DUE' || st === 'GRACE_PERIOD') {
        mrrXof += monthlyEq;
        entry.mrrXof += monthlyEq;
      }
      planMap.set(pCode, entry);

      const deadline = String(st === 'TRIAL' ? s.trial_ends_at || s.current_period_end || '' : s.current_period_end || '');
      if (deadline && deadline > new Date(nowMs).toISOString() && deadline <= in7DaysIso) {
        expiringSoonCount++;
      }
    }

    const invoices = (await conn('platform_invoices').select(
      'status',
      'amount_xof',
    )) as Array<{ status: string; amount_xof: number }>;

    let collectedRevenueXof = 0;
    let pendingRevenueXof = 0;
    let failedRevenueXof = 0;
    for (const inv of invoices) {
      const amt = Math.round(Number(inv.amount_xof || 0));
      if (inv.status === 'PAID') collectedRevenueXof += amt;
      else if (inv.status === 'PENDING') pendingRevenueXof += amt;
      else if (inv.status === 'FAILED') failedRevenueXof += amt;
    }

    const totalSubs = subs.length;
    const paidBase = statusCounts.ACTIVE + statusCounts.PAST_DUE + statusCounts.GRACE_PERIOD;
    const churned = statusCounts.CANCELLED + statusCounts.EXPIRED;
    const conversionRate =
      paidBase + statusCounts.TRIAL > 0
        ? Number(((paidBase / (paidBase + statusCounts.TRIAL)) * 100).toFixed(1))
        : 0;
    const churnRate =
      paidBase + churned > 0
        ? Number(((churned / (paidBase + churned)) * 100).toFixed(1))
        : 0;

    const orgsCountRes = (await conn('organizations')
      .whereNot('status', 'DELETED')
      .count<{ c: number | string }>('* as c')
      .first()) as { c: number | string } | undefined;

    const recentTransactions = await conn('saas_payment_transactions as t')
      .leftJoin('restaurants as r', 'r.id', 't.restaurant_id')
      .select(
        't.id',
        't.invoice_id as invoiceId',
        't.provider',
        't.provider_reference as providerReference',
        't.payment_method as paymentMethod',
        't.amount_xof as amountXof',
        't.status',
        't.failure_reason as failureReason',
        't.verified_server_side as verifiedServerSide',
        't.created_at as createdAt',
        'r.name as restaurantName',
      )
      .orderBy('t.created_at', 'desc')
      .limit(20);

    const recentWebhookEvents = await conn('payment_webhook_events')
      .select(
        'id',
        'provider',
        'target_type as targetType',
        'target_id as targetId',
        'status',
        'amount_xof as amountXof',
        'currency',
        'error_message as errorMessage',
        'received_at as createdAt',
      )
      .orderBy('received_at', 'desc')
      .limit(20);

    return {
      kpis: {
        mrrXof,
        arrXof: mrrXof * 12,
        totalSubscribers: totalSubs,
        organizationsCount: Number(orgsCountRes?.c || 0),
        activeSubscribers: paidBase,
        trialSubscribers: statusCounts.TRIAL,
        expiringSoonCount,
        conversionRate,
        churnRate,
        collectedRevenueXof,
        pendingRevenueXof,
        failedRevenueXof,
      },
      statusBreakdown: statusCounts,
      planBreakdown: Array.from(planMap.values()).sort((a, b) => b.mrrXof - a.mrrXof),
      providers: SAAS_PAYMENT_PROVIDERS,
      recentTransactions,
      recentWebhookEvents,
    };
  });
}

export async function listSubscribersAdmin(
  filters?: { status?: string; search?: string; planId?: string },
  kx?: Knex,
) {
  return runWithBypassRls(async () => {
    const conn = kx || getKnex();
    let q = conn('subscriptions as s')
      .join('restaurants as r', 'r.id', 's.restaurant_id')
      .join('plans as p', 'p.id', 's.plan_id')
      .leftJoin('organizations as o', 'o.id', 's.organization_id')
      .select(
        's.id',
        's.restaurant_id as restaurantId',
        's.organization_id as organizationId',
        's.plan_id as planId',
        's.billing_cycle as billingCycle',
        's.status',
        's.trial_ends_at as trialEndsAt',
        's.current_period_start as currentPeriodStart',
        's.current_period_end as currentPeriodEnd',
        's.grace_period_ends_at as gracePeriodEndsAt',
        's.auto_renew as autoRenew',
        's.cancel_at_period_end as cancelAtPeriodEnd',
        's.last_payment_status as lastPaymentStatus',
        's.failed_renewal_count as failedRenewalCount',
        'r.name as restaurantName',
        'r.city as restaurantCity',
        'o.name as organizationName',
        'p.code as planCode',
        'p.name as planName',
        'p.price_monthly_xof as priceMonthlyXof',
        'p.price_yearly_xof as priceYearlyXof',
        'p.max_establishments as maxEstablishments',
        'p.max_rooms as maxRooms',
        'p.max_users as maxUsers',
      )
      .orderBy('s.created_at', 'desc');

    if (filters?.status && filters.status !== 'ALL') {
      q = q.where('s.status', String(filters.status).toUpperCase());
    }
    if (filters?.planId && filters.planId !== 'ALL') {
      q = q.where('s.plan_id', filters.planId);
    }

    const rows = (await q) as Array<Record<string, unknown>>;
    const search = String(filters?.search || '').trim().toLowerCase();

    const filtered = search
      ? rows.filter((r) =>
          `${r.restaurantName || ''} ${r.organizationName || ''} ${r.planName || ''}`
            .toLowerCase()
            .includes(search),
        )
      : rows;

    const enriched = [];
    for (const row of filtered) {
      const { usage } = await computeOrganizationQuotaUsage(
        conn,
        String(row.restaurantId),
      );
      enriched.push({
        ...row,
        autoRenew: Boolean(Number(row.autoRenew || 0)),
        cancelAtPeriodEnd: Boolean(Number(row.cancelAtPeriodEnd || 0)),
        usage,
      });
    }

    return enriched;
  });
}

export async function adminTransitionSubscription(
  auth: AuthContext,
  subscriptionId: string,
  targetStatus: SaasSubscriptionStatus,
  reason?: string,
) {
  return runWithBypassRls(async () => {
    const res = await withTransaction(async (trx) => {
      const outcome = await transitionSubscriptionStatusInTrx(trx, {
        subscriptionId,
        toStatus: targetStatus,
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        reason,
        suspendRestaurants: targetStatus === 'SUSPENDED',
      });

      const notifType: SaasNotificationType | null =
        targetStatus === 'SUSPENDED'
          ? 'SUBSCRIPTION_SUSPENDED'
          : targetStatus === 'ACTIVE'
            ? 'SUBSCRIPTION_REACTIVATED'
            : targetStatus === 'CANCELLED'
              ? 'SUBSCRIPTION_CANCELLED'
              : targetStatus === 'EXPIRED'
                ? 'SUBSCRIPTION_EXPIRED'
                : null;

      if (notifType) {
        await recordSaasNotificationInTrx(trx, {
          organizationId: outcome.organizationId,
          restaurantId: outcome.restaurantId,
          subscriptionId,
          type: notifType,
          title: `Abonnement : ${SAAS_STATUS_LABELS[targetStatus]}`,
          message: reason || `Statut mis à jour par l’administration : ${SAAS_STATUS_LABELS[targetStatus]}.`,
          dedupeKey: `admin_${targetStatus}_${subscriptionId}_${Date.now()}`,
        });
      }
      return outcome;
    });

    broadcastRestaurantEvent(res.restaurantId, 'subscription:updated', {
      subscriptionId,
      status: targetStatus,
    });
    broadcastSuperAdminEvent('billing:updated', { subscriptionId, status: targetStatus });
    return { ok: true, subscriptionId, status: targetStatus };
  });
}

export async function listAllSaasTransactionsAdmin(filters?: { status?: string; provider?: string }) {
  return runWithBypassRls(async () => {
    const conn = getKnex();
    let q = conn('saas_payment_transactions as t')
      .leftJoin('restaurants as r', 'r.id', 't.restaurant_id')
      .leftJoin('platform_invoices as inv', 'inv.id', 't.invoice_id')
      .select(
        't.id',
        't.invoice_id as invoiceId',
        'inv.invoice_number as invoiceNumber',
        't.subscription_id as subscriptionId',
        't.organization_id as organizationId',
        't.restaurant_id as restaurantId',
        'r.name as restaurantName',
        't.provider',
        't.provider_reference as providerReference',
        't.payment_method as paymentMethod',
        't.amount_xof as amountXof',
        't.currency',
        't.status',
        't.failure_reason as failureReason',
        't.verified_server_side as verifiedServerSide',
        't.reconciled_at as reconciledAt',
        't.created_at as createdAt',
      )
      .orderBy('t.created_at', 'desc')
      .limit(100);

    if (filters?.status && filters.status !== 'ALL') {
      q = q.where('t.status', filters.status.toUpperCase());
    }
    if (filters?.provider && filters.provider !== 'ALL') {
      q = q.where('t.provider', filters.provider.toUpperCase());
    }
    return q;
  });
}

export async function listWebhookEventsAdmin() {
  return runWithBypassRls(async () => {
    const conn = getKnex();
    return conn('payment_webhook_events')
      .select(
        'id',
        'provider',
        'target_type as targetType',
        'target_id as targetId',
        'restaurant_id as restaurantId',
        'status',
        'amount_xof as amountXof',
        'currency',
        'error_message as errorMessage',
        'received_at as createdAt',
      )
      .orderBy('received_at', 'desc')
      .limit(100);
  });
}
