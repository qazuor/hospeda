import {
    addonInstances,
    and,
    asc,
    coveredPeriods,
    type DrizzleClient,
    domainEvent,
    eq,
    getDb,
    gte,
    inArray,
    isNotNull,
    isNull,
    lt,
    manualPayments,
    or,
    payments,
    receipts,
    reconciliationMarkPayments,
    reconciliationMarks,
    refunds,
    sql,
    subscriptions,
    users
} from '@repo/db';
import { exists, min, not, type SQL, type SQLWrapper } from 'drizzle-orm';
import { type AnyPgColumn, alias, unionAll } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { heldByPageChargeMark } from '../addon/one-time-page-charge-marks.js';

/** Where a payment comes from: `payment` or `manual_payment`. */
export type MoneyEventSource = 'PROVIDER' | 'MANUAL';

/**
 * What a payment counts as:
 * - `CREDITED`: money that came in, at `creditedAt`.
 * - `UNDATED`: money that came in with no reliable date. It belongs to no month.
 * - `IN_REVIEW`: held by a page-charge mark, or a transfer that covers nothing. Not income.
 * - `NOT_CREDITED`: it never came in.
 */
export type MoneyEventBucket = 'CREDITED' | 'UNDATED' | 'IN_REVIEW' | 'NOT_CREDITED';

/** The provider payment statuses that mean the charge was once credited. */
const CREDITED_STATUSES = [
    'SUCCEEDED',
    'PARTIALLY_REFUNDED',
    'REFUNDED',
    'CHARGED_BACK'
] as const satisfies readonly (typeof payments.$inferSelect)['status'][];

/** The payer to show: a tombstone keeps none, even if its row still names a user. */
const ownerId = () =>
    sql<string | null>`CASE WHEN ${subscriptions.class} = 'LAPIDA' THEN NULL ELSE ${users.id} END`;
const internal = () => sql<boolean>`coalesce(${users.isInternalAccount}, false)`;

/** Only a known team account is left out: money without an owner still came in. */
function universe(includeInternal: boolean): SQL | undefined {
    return includeInternal ? undefined : sql`${users.isInternalAccount} IS NOT TRUE`;
}

function providerEvents(includeInternal: boolean) {
    const db = getDb();
    const receipt = db
        .select({ paymentId: receipts.paymentId, at: min(receipts.issuedAt).as('receipt_at') })
        .from(receipts)
        .groupBy(receipts.paymentId)
        .as('money_receipt');
    const period = db
        .select({
            paymentId: coveredPeriods.paymentId,
            at: min(coveredPeriods.creditedAt).as('period_at')
        })
        .from(coveredPeriods)
        .groupBy(coveredPeriods.paymentId)
        .as('money_period');
    const hung = db
        .select({
            paymentId: reconciliationMarkPayments.paymentId,
            at: min(reconciliationMarkPayments.hungAt).as('hung_at')
        })
        .from(reconciliationMarkPayments)
        .groupBy(reconciliationMarkPayments.paymentId)
        .as('money_hung');
    const held = heldByPageChargeMark(payments.id);
    const credited = inArray(payments.status, [...CREDITED_STATUSES]);
    const entered = sql`coalesce(${receipt.at}, ${period.at})`;
    return db
        .select({
            id: sql<string>`${payments.id}`.as('event_id'),
            source: sql<MoneyEventSource>`'PROVIDER'`.as('event_source'),
            subscriptionId: sql<string | null>`${payments.subscriptionId}`.as(
                'event_subscription_id'
            ),
            addonInstanceId: sql<string | null>`${payments.addonInstanceId}`.as(
                'event_addon_instance_id'
            ),
            userId: ownerId().as('event_user_id'),
            internal: internal().as('event_internal'),
            amountMinor: sql<number | null>`${payments.amount}`.as('event_amount_minor'),
            creditedAt:
                sql<Date | null>`CASE WHEN ${held} THEN ${hung.at} WHEN ${credited} THEN ${entered} END`
                    .mapWith(receipts.issuedAt)
                    .as('event_credited_at'),
            createdAt: sql<Date>`${payments.factAt}`
                .mapWith(payments.factAt)
                .as('event_created_at'),
            bucket: sql<MoneyEventBucket>`CASE WHEN ${held} THEN 'IN_REVIEW' WHEN NOT ${credited} THEN 'NOT_CREDITED' WHEN ${entered} IS NULL THEN 'UNDATED' ELSE 'CREDITED' END`.as(
                'event_bucket'
            ),
            status: sql<string>`${payments.status}`.as('event_status')
        })
        .from(payments)
        .leftJoin(subscriptions, eq(subscriptions.id, payments.subscriptionId))
        .leftJoin(addonInstances, eq(addonInstances.id, payments.addonInstanceId))
        .leftJoin(
            users,
            eq(users.id, sql`coalesce(${subscriptions.userId}, ${addonInstances.ownerId})`)
        )
        .leftJoin(receipt, eq(receipt.paymentId, payments.id))
        .leftJoin(period, eq(period.paymentId, payments.id))
        .leftJoin(hung, eq(hung.paymentId, payments.id))
        .where(universe(includeInternal));
}

function manualEvents(includeInternal: boolean) {
    const covers = sql`EXISTS (SELECT 1 FROM ${coveredPeriods} WHERE ${coveredPeriods.manualPaymentId} = ${manualPayments.id})`;
    return getDb()
        .select({
            id: sql<string>`${manualPayments.id}`.as('event_id'),
            source: sql<MoneyEventSource>`'MANUAL'`.as('event_source'),
            subscriptionId: sql<string | null>`${manualPayments.subscriptionId}`.as(
                'event_subscription_id'
            ),
            addonInstanceId: sql<string | null>`NULL::uuid`.as('event_addon_instance_id'),
            userId: ownerId().as('event_user_id'),
            internal: internal().as('event_internal'),
            amountMinor: sql<number | null>`NULL::integer`.as('event_amount_minor'),
            creditedAt:
                sql<Date | null>`CASE WHEN ${manualPayments.status} = 'REGISTERED' THEN ${manualPayments.registeredAt} END`
                    .mapWith(manualPayments.registeredAt)
                    .as('event_credited_at'),
            createdAt: sql<Date>`${manualPayments.createdAt}`
                .mapWith(manualPayments.createdAt)
                .as('event_created_at'),
            bucket: sql<MoneyEventBucket>`CASE WHEN ${manualPayments.status} <> 'REGISTERED' THEN 'NOT_CREDITED' WHEN ${covers} THEN 'CREDITED' ELSE 'IN_REVIEW' END`.as(
                'event_bucket'
            ),
            status: sql<string>`${manualPayments.status}`.as('event_status')
        })
        .from(manualPayments)
        .innerJoin(subscriptions, eq(subscriptions.id, manualPayments.subscriptionId))
        .leftJoin(users, eq(users.id, subscriptions.userId))
        .where(universe(includeInternal));
}

/**
 * HOS-3711 (T5): every payment, one row per `payment` and per `manual_payment`, with when it
 * came in, whose it is and what it counts as. This is the only place that decides it: income,
 * the charges list, the last charge and the unpaid list select from this subquery.
 *
 * - `creditedAt` is the receipt's instant, else the covered period's; a manual installment uses
 *   its registration. For `IN_REVIEW` it is when the payment was held or registered, so it is
 *   never income by itself: always filter by `bucket`. `payment.fact_at` is the provider's
 *   creation date and only feeds `createdAt`.
 * - `amountMinor` is null for a manual payment, which stores no amount: resolve it with
 *   `resolveManualPaymentAmounts`.
 * - `userId` is null when nobody can be named (a tombstone); that money still counts.
 *
 * @param input - `includeInternal` brings the team accounts in, marked; no total ever asks it.
 * @returns A subquery to select from, aliased `money_events`. Its columns are named `event_*`:
 *   Drizzle does not qualify them, and a plain `id` would clash with the tables joined to it.
 */
export function moneyEventsQuery(input: { readonly includeInternal?: boolean } = {}) {
    const includeInternal = input.includeInternal ?? false;
    return unionAll(providerEvents(includeInternal), manualEvents(includeInternal)).as(
        'money_events'
    );
}

/** The payment an adjustment takes money back from. */
interface AdjustedEvent {
    readonly eventId: string;
    readonly source: MoneyEventSource;
    readonly subscriptionId: string | null;
    readonly addonInstanceId: string | null;
    readonly userId: string | null;
    readonly internal: boolean;
    readonly amountMinor: number;
}

/** A refund that was really executed. */
export interface MoneyRefund extends AdjustedEvent {
    readonly refundId: string;
    readonly executedAt: Date;
    /** Executed before migration 0266: the date is the one the refund was requested. */
    readonly approximate: boolean;
}

/** A chargeback closed against us, for what was left to refund at that moment. */
export interface MoneyLostChargeback extends AdjustedEvent {
    readonly markId: string;
    readonly lostAt: Date;
}

/** What went back out, over the same payments {@link moneyEventsQuery} counts as credited. */
export interface MoneyEventAdjustments {
    readonly refunds: readonly MoneyRefund[];
    readonly lostChargebacks: readonly MoneyLostChargeback[];
}

const adjustmentsInputSchema = z.strictObject({
    from: z.date().optional(),
    to: z.date().optional(),
    includeInternal: z.boolean().optional(),
    executor: z.custom<DrizzleClient>().optional()
});

/**
 * The payment named by the event that opened a mark, for one that hangs no payment: the chargeback
 * of a one-time add-on. Same rule as `readMarkOpenedEventPaymentId`, inside the query.
 */
const paymentNamedByOpening = (markId: SQLWrapper): SQL => sql`(
    SELECT (change ->> 'new')::uuid
    FROM ${domainEvent}, jsonb_array_elements(${domainEvent.changes}) AS change
    WHERE ${domainEvent.eventType} = 'reconciliation.mark_opened'
        AND ${domainEvent.changes} @> jsonb_build_array(jsonb_build_object('field', 'reconciliation_mark.id', 'new', ${markId}::text))
        AND change ->> 'field' = 'payment.id'
        AND change ->> 'new' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    ORDER BY ${domainEvent.occurredAt}, ${domainEvent.seq}
    LIMIT 1
)`;

/** Checks for an open chargeback on a payment without multiplying rows by matching marks. */
export function openChargebackForEvent({
    db,
    eventId
}: {
    db: DrizzleClient;
    eventId: SQLWrapper;
}) {
    return chargebackForEvent({ db, eventId, outcome: 'OPEN' });
}

/** Checks whether an upheld chargeback names this payment. */
export function upheldChargebackForEvent({
    db,
    eventId
}: {
    db: DrizzleClient;
    eventId: SQLWrapper;
}) {
    return chargebackForEvent({ db, eventId, outcome: 'UPHELD' });
}

function chargebackForEvent({
    db,
    eventId,
    outcome
}: {
    db: DrizzleClient;
    eventId: SQLWrapper;
    outcome: 'OPEN' | 'UPHELD';
}) {
    return exists(
        db
            .select({ one: sql`1` })
            .from(reconciliationMarks)
            .leftJoin(
                reconciliationMarkPayments,
                eq(reconciliationMarkPayments.markId, reconciliationMarks.id)
            )
            .where(
                and(
                    eq(reconciliationMarks.reason, 'CONTRACARGO'),
                    outcome === 'OPEN'
                        ? isNull(reconciliationMarks.liftedAt)
                        : eq(reconciliationMarks.chargebackOutcome, 'UPHELD'),
                    sql`coalesce(${reconciliationMarkPayments.paymentId}, ${paymentNamedByOpening(reconciliationMarks.id)}) = ${eventId}`
                )
            )
    );
}

/** The payments lost to a chargeback within the bounds, with the mark that lost each one. */
function lostPaymentsQuery(input: {
    readonly from?: Date;
    readonly to?: Date;
    readonly db: DrizzleClient;
}) {
    const { from, to, db } = input;
    const isLost = (mark: {
        readonly reason: AnyPgColumn;
        readonly chargebackOutcome: AnyPgColumn;
    }) => and(eq(mark.reason, 'CONTRACARGO'), eq(mark.chargebackOutcome, 'UPHELD'));
    const lost = db
        .select({
            markId: reconciliationMarks.id,
            at: reconciliationMarks.liftedAt,
            addonInstanceId: reconciliationMarks.addonInstanceId,
            paymentId:
                sql<string>`coalesce(${reconciliationMarkPayments.paymentId}, ${paymentNamedByOpening(reconciliationMarks.id)})`.as(
                    'lost_payment_id'
                )
        })
        .from(reconciliationMarks)
        .leftJoin(
            reconciliationMarkPayments,
            eq(reconciliationMarkPayments.markId, reconciliationMarks.id)
        )
        .where(
            and(
                isLost(reconciliationMarks),
                isNotNull(reconciliationMarks.liftedAt),
                from ? gte(reconciliationMarks.liftedAt, from) : undefined,
                to ? lt(reconciliationMarks.liftedAt, to) : undefined
            )
        )
        .as('lost');
    const earlierMark = alias(reconciliationMarks, 'earlier_mark');
    const earlierPayment = alias(reconciliationMarkPayments, 'earlier_payment');
    const lostBefore = exists(
        db
            .select({ one: sql`1` })
            .from(earlierMark)
            .leftJoin(earlierPayment, eq(earlierPayment.markId, earlierMark.id))
            .where(
                and(
                    isLost(earlierMark),
                    sql`(${earlierMark.liftedAt}, ${earlierMark.id}) < (${lost.at}, ${lost.markId})`,
                    or(
                        eq(earlierPayment.paymentId, lost.paymentId),
                        and(
                            isNull(earlierPayment.paymentId),
                            eq(earlierMark.addonInstanceId, lost.addonInstanceId),
                            sql`${paymentNamedByOpening(earlierMark.id)} = ${lost.paymentId}`
                        )
                    )
                )
            )
    );
    return { lost, lostBefore };
}

/**
 * HOS-3711 (T5): the executed refunds and the lost chargebacks of credited payments, dated when
 * the money left. A payment is lost once, by its first mark, for its amount minus the refunds
 * executed until then; `payment.refunded_amount` is today's figure and is not used.
 *
 * @param input - Optional half-open bounds `[from, to)` over the date the money left, whether
 *   team accounts come in, and an optional transaction.
 * @returns Both lists, oldest first.
 */
export async function readMoneyEventAdjustments(
    input: {
        readonly from?: Date;
        readonly to?: Date;
        readonly includeInternal?: boolean;
        readonly executor?: DrizzleClient;
    } = {}
): Promise<MoneyEventAdjustments> {
    const { from, to, includeInternal, executor } = adjustmentsInputSchema.parse(input);
    const db = executor ?? getDb();
    const events = moneyEventsQuery({ includeInternal });
    const adjusted = {
        eventId: events.id,
        source: events.source,
        subscriptionId: events.subscriptionId,
        addonInstanceId: events.addonInstanceId,
        userId: events.userId,
        internal: events.internal
    };
    const refundRows = await db
        .select({
            ...adjusted,
            refundId: refunds.id,
            amountMinor: refunds.amount,
            executedAt: refunds.executedAt,
            // Migration 0266 copied `created_at`; a refund born executed keeps version 1.
            approximate: sql<boolean>`${refunds.executedAt} = ${refunds.createdAt} AND ${refunds.version} > 1`
        })
        .from(refunds)
        .innerJoin(
            events,
            and(
                eq(events.id, sql`coalesce(${refunds.paymentId}, ${refunds.manualPaymentId})`),
                eq(events.bucket, 'CREDITED')
            )
        )
        .where(
            and(
                eq(refunds.status, 'EXECUTED'),
                from ? gte(refunds.executedAt, from) : undefined,
                to ? lt(refunds.executedAt, to) : undefined
            )
        )
        .orderBy(asc(refunds.executedAt), asc(refunds.id));

    const { lost, lostBefore } = lostPaymentsQuery({ from, to, db });
    const refundedByThen = sql`(SELECT coalesce(sum(${refunds.amount}), 0) FROM ${refunds} WHERE ${refunds.paymentId} = ${lost.paymentId} AND ${refunds.status} = 'EXECUTED' AND ${refunds.executedAt} <= ${lost.at})`;
    const lostRows = await db
        .select({
            ...adjusted,
            markId: lost.markId,
            lostAt: lost.at,
            amountMinor: sql<number>`${events.amountMinor} - ${refundedByThen}`.mapWith(Number)
        })
        .from(lost)
        .innerJoin(
            events,
            and(
                eq(events.id, lost.paymentId),
                eq(events.source, 'PROVIDER'),
                eq(events.bucket, 'CREDITED')
            )
        )
        .where(not(lostBefore))
        .orderBy(asc(lost.at), asc(lost.markId));
    return {
        refunds: refundRows.flatMap((row) =>
            row.executedAt ? [{ ...row, executedAt: row.executedAt }] : []
        ),
        lostChargebacks: lostRows.flatMap((row) =>
            row.lostAt ? [{ ...row, lostAt: row.lostAt }] : []
        )
    };
}
