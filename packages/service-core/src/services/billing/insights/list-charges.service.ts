import {
    addonInstances,
    addonProducts,
    addons,
    agreementVersionLines,
    agreementVersions,
    and,
    count,
    type DrizzleClient,
    desc,
    eq,
    getDb,
    inArray,
    isNotNull,
    isNull,
    manualPayments,
    or,
    payments,
    plans,
    planVersions,
    refunds,
    safeIlike,
    sql,
    subscriptions,
    users
} from '@repo/db';
import { InsightsChargeStateSchema, ServiceErrorCode, VerticalEnumSchema } from '@repo/schemas';
import { exists } from 'drizzle-orm';
import { z } from 'zod';
import { type Actor, ServiceError } from '../../../types/index.js';
import { assertAdminSubscriptionReadPermitted } from '../subscription/admin-subscription-read-authorization.js';
import { chargeState, chargeStateSql } from './charge-status.js';
import {
    isOpenManualInstallment,
    manualInstallmentDueAtSql,
    resolveManualInstallmentDueAt
} from './manual-installment-due-at.js';
import { moneyEventsQuery, upheldChargebackForEvent } from './money-events.js';
import {
    type ManualAmount,
    resolveManualPaymentAmounts
} from './resolve-manual-payment-amounts.js';

const filtersSchema = z
    .strictObject({
        state: InsightsChargeStateSchema.optional(),
        source: z.enum(['PROVIDER', 'MANUAL']).optional(),
        concept: z.enum(['AGREEMENT']).optional(),
        vertical: VerticalEnumSchema.optional(),
        inReview: z.boolean().optional(),
        from: z.date().optional(),
        to: z.date().optional(),
        q: z.string().trim().min(1).max(255).optional(),
        includeInternal: z.boolean().optional(),
        sort: z.enum(['date', 'dueAt']).default('date'),
        page: z.number().int().min(1).max(1_000_000).default(1),
        pageSize: z.number().int().min(1).max(100).default(20)
    })
    .refine(({ from, to }) => !from || !to || from < to, { message: 'Invalid date range' });

/** Filters over the same dates and states displayed in the unified charge list. */
export type ListChargesQuery = z.input<typeof filtersSchema>;

/** Whether the amount was collected, expected, under review, or is unknown. */
export type ChargeAmountKind = 'CREDITED' | 'EXPECTED' | 'IN_REVIEW' | 'UNKNOWN';

function numericRefund(amount: string | number): number {
    const value = Number(amount);
    if (!Number.isSafeInteger(value))
        throw new RangeError('Executed refunds exceed safe integer range');
    return value;
}

function fullyRefunded(amount: ManualAmount | undefined, refunded: number): boolean {
    return amount?.kind === 'KNOWN' && refunded > 0 && refunded >= amount.amountMinor;
}

/** Pages card and manual charges from the common events reader; no client-side filtering. */
export async function listCharges({
    actor,
    executor,
    ...input
}: ListChargesQuery & {
    readonly actor: Actor;
    readonly executor?: DrizzleClient;
}) {
    assertAdminSubscriptionReadPermitted({ actor });
    const parsed = filtersSchema.safeParse(input);
    if (!parsed.success)
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Invalid charge filters');
    const {
        source,
        concept,
        state,
        inReview,
        vertical,
        from,
        to,
        q,
        includeInternal,
        sort,
        page,
        pageSize
    } = parsed.data;
    const db = executor ?? getDb();
    const event = moneyEventsQuery({ includeInternal });
    // `addon_instance.event_id` also exists. Drizzle renders aliased fields unqualified.
    const eventId = sql<string>`${sql.identifier('money_events')}.${sql.identifier(event.id.fieldAlias)}`;
    const addonVerticals = sql<string[]>`${addonProducts.compatibleVerticals}`;
    const eventVertical = sql<
        string | null
    >`coalesce(${subscriptions.vertical}, CASE WHEN cardinality(${addonVerticals}) = 1 THEN (${addonVerticals})[1] END)`;
    const eventDate = sql`coalesce(${event.creditedAt}, ${event.createdAt})`;
    const due = manualInstallmentDueAtSql({
        status: subscriptions.status,
        paymentStatus: manualPayments.status,
        paymentEntry: manualPayments.entry,
        authorizationWindowEndsAt: subscriptions.authorizationWindowEndsAt,
        graceEndsAt: subscriptions.graceEndsAt
    });
    const filterDate = sort === 'dueAt' ? due : eventDate;
    const bucketReview = sql<boolean>`(${event.bucket} = 'IN_REVIEW')`;
    const manualRefund = sql<string>`coalesce((SELECT sum(${refunds.amount}) FROM ${refunds} WHERE ${refunds.manualPaymentId} = ${eventId} AND ${refunds.status} = 'EXECUTED'), 0)`;
    const partiallyRefunded = sql`${manualRefund} > 0`;
    const rejected = sql<boolean>`${isNotNull(payments.rejectionObservedAt)}`;
    const lost = sql<boolean>`${upheldChargebackForEvent({ db, eventId })}`;
    // A payer has no vertical: it belongs to every one its lines include. EXISTS, never a join,
    // so several lines cannot repeat the charge.
    const includedByAgreement = (value: string) =>
        exists(
            db
                .select({ one: sql`1` })
                .from(agreementVersionLines)
                .where(
                    and(
                        eq(
                            agreementVersionLines.agreementVersionId,
                            subscriptions.agreementVersionId
                        ),
                        eq(agreementVersionLines.vertical, value)
                    )
                )
        );

    // Keep selections structurally nonempty so Drizzle infers a partial select with joins.
    const joined = <
        T extends Record<
            string,
            | import('drizzle-orm/pg-core').PgColumn
            | import('drizzle-orm').SQL
            | import('drizzle-orm').SQL.Aliased
        >
    >(
        fields: T
    ) =>
        db
            .select({ ...fields, marker: sql<number>`1` })
            .from(event)
            .leftJoin(users, eq(users.id, event.userId))
            .leftJoin(subscriptions, eq(subscriptions.id, event.subscriptionId))
            .leftJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
            .leftJoin(plans, eq(plans.id, planVersions.planId))
            .leftJoin(agreementVersions, eq(agreementVersions.id, subscriptions.agreementVersionId))
            .leftJoin(
                addonInstances,
                or(
                    eq(addonInstances.id, event.addonInstanceId),
                    eq(addonInstances.complementSubscriptionId, event.subscriptionId)
                )
            )
            .leftJoin(addonProducts, eq(addonProducts.id, addonInstances.productId))
            .leftJoin(addons, eq(addons.id, addonProducts.addonId))
            .leftJoin(payments, and(eq(event.source, 'PROVIDER'), eq(payments.id, eventId)))
            .leftJoin(
                manualPayments,
                and(eq(event.source, 'MANUAL'), eq(manualPayments.id, eventId))
            );

    const base = and(
        source ? eq(event.source, source) : undefined,
        concept ? eq(subscriptions.class, 'ACUERDO') : undefined,
        vertical
            ? or(
                  sql`(${eventVertical} = ${vertical} OR (${isNull(subscriptions.vertical)} AND ${vertical} = ANY(${addonVerticals})))`,
                  includedByAgreement(vertical)
              )
            : undefined,
        inReview === undefined ? undefined : eq(bucketReview, inReview),
        from ? sql`${filterDate} >= ${from.toISOString()}` : undefined,
        to ? sql`${filterDate} < ${to.toISOString()}` : undefined,
        q ? or(safeIlike(users.email, q), safeIlike(users.displayName, q)) : undefined
    );

    // Only refund-state filtering needs to know amounts before pagination. For any other
    // request, resolve just the displayed manual payments.
    const fullIds: string[] = [];
    if ((state === 'REFUNDED' || state === 'PARTIALLY_REFUNDED') && source !== 'PROVIDER') {
        const candidates = await joined({ id: eventId, refunded: manualRefund }).where(
            and(base, eq(event.source, 'MANUAL'), eq(event.status, 'REGISTERED'), partiallyRefunded)
        );
        const amounts = await resolveManualPaymentAmounts({
            manualPaymentIds: candidates.map(({ id }) => id),
            executor: db
        });
        for (const { id, refunded } of candidates) {
            if (fullyRefunded(amounts.get(id), numericRefund(refunded))) fullIds.push(id);
        }
    }
    const where = and(
        base,
        state
            ? eq(
                  chargeStateSql({
                      source: event.source,
                      status: event.status,
                      rejected,
                      lost,
                      fullyRefunded: fullIds.length ? inArray(eventId, fullIds) : sql`false`,
                      partiallyRefunded
                  }),
                  state
              )
            : undefined
    );
    const [total] = await joined({ total: count() }).where(where);
    const rows = await joined({
        id: eventId,
        source: event.source,
        subscriptionId: event.subscriptionId,
        addonInstanceId: event.addonInstanceId,
        userId: event.userId,
        internal: event.internal,
        email: users.email,
        displayName: users.displayName,
        vertical: eventVertical,
        concept: sql<string | null>`coalesce(${addons.name}, ${plans.name})`,
        agreementId: agreementVersions.agreementId,
        createdAt: event.createdAt,
        creditedAt: event.creditedAt,
        bucket: event.bucket,
        status: event.status,
        amountMinor: event.amountMinor,
        rejected,
        lost,
        providerRefund: payments.refundedAmount,
        manualRefund,
        reasonCode: payments.providerStatusDetail,
        periodStart: manualPayments.periodStart,
        manualEntry: manualPayments.entry,
        subscriptionStatus: subscriptions.status,
        graceEndsAt: subscriptions.graceEndsAt,
        authorizationWindowEndsAt: subscriptions.authorizationWindowEndsAt
    })
        .where(where)
        .orderBy(
            ...(sort === 'dueAt' ? [sql`${due} ASC NULLS LAST`] : []),
            desc(eventDate),
            desc(eventId),
            desc(event.source)
        )
        .limit(pageSize)
        .offset((page - 1) * pageSize);
    const manualAmounts = await resolveManualPaymentAmounts({
        manualPaymentIds: rows.flatMap(({ source, id }) => (source === 'MANUAL' ? [id] : [])),
        executor: db
    });
    const items = rows.map((row) => {
        const manual = row.source === 'MANUAL';
        const amount = manual ? manualAmounts.get(row.id) : undefined;
        const reviewing = row.bucket === 'IN_REVIEW';
        const credited = row.bucket === 'CREDITED' || row.bucket === 'UNDATED';
        const amountMinor = manual
            ? amount?.kind === 'KNOWN' || amount?.kind === 'EXPECTED'
                ? amount.amountMinor
                : null
            : row.amountMinor;
        const amountKind: ChargeAmountKind = reviewing
            ? 'IN_REVIEW'
            : amountMinor === null
              ? 'UNKNOWN'
              : credited
                ? 'CREDITED'
                : 'EXPECTED';
        const refundedMinor = manual ? numericRefund(row.manualRefund) : (row.providerRefund ?? 0);
        return {
            id: row.id,
            source: row.source,
            method: manual ? ('MANUAL' as const) : ('CARD' as const),
            subscriptionId: row.subscriptionId,
            addonInstanceId: row.addonInstanceId,
            customer: row.userId
                ? { id: row.userId, email: row.email, displayName: row.displayName }
                : null,
            internal: row.internal,
            vertical: row.vertical,
            concept: row.concept,
            agreementId: row.agreementId,
            state: chargeState({
                ...row,
                fullyRefunded: fullyRefunded(amount, refundedMinor),
                partiallyRefunded: refundedMinor > 0
            }),
            reasonCode: row.reasonCode,
            amountMinor,
            amountKind,
            refundedMinor,
            inReview: reviewing,
            createdAt: row.createdAt,
            creditedAt: credited ? row.creditedAt : null,
            undated: row.bucket === 'UNDATED',
            periodStart: row.periodStart,
            dueAt:
                manual &&
                isOpenManualInstallment({ status: row.status, entry: row.manualEntry }) &&
                row.subscriptionStatus
                    ? resolveManualInstallmentDueAt({ ...row, status: row.subscriptionStatus })
                    : null
        };
    });
    return { items, total: total?.total ?? 0 };
}
