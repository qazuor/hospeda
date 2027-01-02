import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    type DrizzleClient,
    eq,
    getDb,
    gt,
    inArray,
    isNull,
    permanentGrants,
    permanentGrantVerticals,
    subscriptionPauses,
    subscriptions,
    trials,
    users
} from '@repo/db';
import { createLogger } from '@repo/logger';
import {
    type BillingCycle,
    SUBSCRIBER_SITUATIONS,
    type SubscriberSituation,
    TrialStatusEnum
} from '@repo/schemas';
import { priceSubscriptions, type SubscriptionPrice } from './price-subscriptions.js';
import { type MoneySubscriptionRow, readMoneySubscriptions } from './read-money-subscriptions.js';

const logger = createLogger('subscriber-population');

/** Past this many rows, reading everything and resolving in memory should be reviewed. */
const LARGE_POPULATION = 5000;

/** A charge the customer has running in the vertical. */
export interface SubscriberCharge {
    readonly subscriptionId: string;
    readonly status: string;
    readonly kind: 'PLAN' | 'ADDON';
    /** The next charge in centavos, with its discounts; null when its price is not known. */
    readonly amountMinor: number | null;
    readonly everyMonths: 1 | 3 | 6 | 12 | null;
    readonly cycle: BillingCycle | null;
    readonly currency: 'ARS' | null;
    readonly nextChargeAt: Date | null;
}

/** The subscription a situation comes from. */
export interface SubscriberTitle {
    readonly subscriptionId: string;
    readonly status: string;
    readonly paymentMethod: string | null;
    readonly planId: string | null;
    /** The stored plan name, not the one to show. */
    readonly plan: string | null;
    /** Null unless it is being charged, even if the row keeps an old date. */
    readonly nextChargeAt: Date | null;
}

/** One customer in one vertical. */
export interface Subscriber {
    readonly userId: string;
    /** Null for whoever pays an agreement. */
    readonly vertical: string | null;
    readonly situation: SubscriberSituation;
    readonly internal: boolean;
    /** Null when the situation comes from a grant, a trial or add-ons alone. */
    readonly title: SubscriberTitle | null;
    /** The agreement that pays this title, or that this payer pays; null otherwise. */
    readonly agreementId: string | null;
    /** Every charge running in the vertical, plans and add-ons, with or without a known price. */
    readonly charging: readonly SubscriberCharge[];
    /** What the charges with a known price add up to in a year, in centavos. */
    readonly annualMinor: number;
}

/** A signup that never became a subscription. Whoever has only this is not a subscriber. */
export interface UnfinishedSignup {
    readonly subscriptionId: string;
    readonly userId: string;
    readonly vertical: string | null;
    readonly status: string;
    readonly internal: boolean;
}

/** The people every subscriber number is counted over. */
export interface SubscriberPopulation {
    readonly rows: readonly Subscriber[];
    readonly unfinishedSignups: readonly UnfinishedSignup[];
}

/** A reason to be in the population: one of a customer's titles, grants or trials. */
interface Claim {
    readonly userId: string;
    readonly vertical: string | null;
    readonly internal: boolean;
    readonly situation: SubscriberSituation;
    readonly row: MoneySubscriptionRow | null;
}

const isCharging = (row: MoneySubscriptionRow): boolean =>
    row.status === 'ACTIVE' || row.status === 'GRACE_PERIOD';
const isAddon = (row: MoneySubscriptionRow): boolean => row.class === 'COMPLEMENTO';
const isAgreementChild = (row: MoneySubscriptionRow): boolean => row.paymentMethod === 'AGREEMENT';
/** The statuses in which a child is covered by its agreement; a closed child is no loss. */
const LIVE_CHILD_STATUSES: ReadonlySet<string> = new Set([
    'ACTIVE',
    'GRACE_PERIOD',
    'SUSPENDED',
    'PAUSED',
    'CANCEL_SCHEDULED'
]);
const effectiveNextCharge = (row: MoneySubscriptionRow): Date | null =>
    isCharging(row) ? row.nextChargeAt : null;
const rankOf = (situation: SubscriberSituation): number => SUBSCRIBER_SITUATIONS.indexOf(situation);
const keyOf = (input: { readonly userId: string; readonly vertical: string | null }): string =>
    `${input.userId}|${input.vertical ?? ''}`;

/** The situation one subscription gives by itself; null when it gives none. */
function situationOf(input: {
    readonly row: MoneySubscriptionRow;
    readonly price: SubscriptionPrice | undefined;
    readonly inCourtesy: boolean;
}): SubscriberSituation | null {
    const { row, price, inCourtesy } = input;
    if (isAddon(row)) return isCharging(row) ? 'ADDON_ONLY' : null;
    // Only the payer counts arrears, cancellations and signups of an agreement (D54).
    if (isAgreementChild(row)) {
        if (!LIVE_CHILD_STATUSES.has(row.status)) return null;
        return isCharging(row) && price?.kind !== 'INCLUDED' ? 'PRICE_UNKNOWN' : 'VIA_AGREEMENT';
    }
    if (isCharging(row)) {
        if (price?.kind !== 'PRICED') return 'PRICE_UNKNOWN';
        return row.status === 'ACTIVE' ? 'PAYING' : 'GRACE';
    }
    switch (row.status) {
        case 'SUSPENDED':
            return 'UNPAID';
        case 'PAUSED':
            return inCourtesy ? 'COURTESY' : 'PAUSED';
        case 'CANCEL_SCHEDULED':
            return 'LEAVING';
        case 'CANCELLED':
            return 'CANCELLED';
        default:
            return null;
    }
}

function chargeOf(
    row: MoneySubscriptionRow,
    price: SubscriptionPrice | undefined
): SubscriberCharge {
    const known = price?.kind === 'PRICED' ? price : null;
    return {
        subscriptionId: row.id,
        kind: isAddon(row) ? 'ADDON' : 'PLAN',
        amountMinor: known?.amountMinor ?? null,
        everyMonths: known?.everyMonths ?? null,
        cycle: known?.cycle ?? null,
        currency: known?.currency ?? null,
        status: row.status,
        nextChargeAt: effectiveNextCharge(row)
    };
}

/** The subscriptions paused by a temporary courtesy right now. */
async function readCourtesyPauses(db: DrizzleClient): Promise<ReadonlySet<string>> {
    const rows = await db
        .select({ id: subscriptionPauses.subscriptionId })
        .from(subscriptionPauses)
        .where(
            and(isNull(subscriptionPauses.actualEndAt), eq(subscriptionPauses.reason, 'COURTESY'))
        );
    return new Set(rows.map((row) => row.id));
}

/** Who is covered without a subscription: a live permanent grant, or a trial still running. */
async function readBenefitClaims(input: {
    readonly now: Date;
    readonly includeInternal: boolean;
    readonly db: DrizzleClient;
}): Promise<readonly Claim[]> {
    const { db } = input;
    const visible = input.includeInternal ? undefined : eq(users.isInternalAccount, false);
    const grants = await db
        .select({
            userId: permanentGrants.beneficiaryUserId,
            vertical: permanentGrantVerticals.vertical,
            internal: users.isInternalAccount
        })
        .from(permanentGrants)
        .innerJoin(
            permanentGrantVerticals,
            eq(permanentGrantVerticals.permanentGrantId, permanentGrants.id)
        )
        .innerJoin(users, eq(users.id, permanentGrants.beneficiaryUserId))
        .where(and(isNull(permanentGrants.revokedAt), visible));
    const running = await db
        .select({
            userId: trials.userId,
            vertical: trials.vertical,
            internal: users.isInternalAccount
        })
        .from(trials)
        .innerJoin(users, eq(users.id, trials.userId))
        .where(
            and(
                eq(trials.status, TrialStatusEnum.TRIAL_ACTIVE),
                gt(trials.endsAt, input.now),
                visible
            )
        );
    return [
        ...grants.map((row) => ({ ...row, situation: 'PERMANENT_GRANT' as const, row: null })),
        ...running.map((row) => ({ ...row, situation: 'TRIAL' as const, row: null }))
    ];
}

/** When each subscription was created, to prefer the newest of two in the same situation. */
async function readCreatedAt(input: {
    readonly ids: readonly string[];
    readonly db: DrizzleClient;
}): Promise<ReadonlyMap<string, number>> {
    if (input.ids.length === 0) return new Map();
    const rows = await input.db
        .select({ id: subscriptions.id, createdAt: subscriptions.createdAt })
        .from(subscriptions)
        .where(inArray(subscriptions.id, [...input.ids]));
    return new Map(rows.map((row) => [row.id, row.createdAt.getTime()]));
}

/** The claims that win their customer and vertical; several when they tie. */
function strongestClaims(claims: readonly Claim[]): ReadonlyMap<string, readonly Claim[]> {
    const strongest = new Map<string, Claim[]>();
    for (const claim of claims) {
        const key = keyOf(claim);
        const current = strongest.get(key);
        const difference = current?.[0]
            ? rankOf(claim.situation) - rankOf(current[0].situation)
            : -1;
        if (difference < 0) strongest.set(key, [claim]);
        else if (difference === 0) current?.push(claim);
    }
    return strongest;
}

/**
 * HOS-3708 (M2): one row per customer and vertical with the situation it is in, the first that
 * applies of `SUBSCRIBER_SITUATIONS`. Cards, filters, list and totals all count over it.
 *
 * It reads everything with a fixed number of queries and resolves in memory, because a price with
 * its discounts cannot be computed in SQL. A person paying in two verticals has two rows: count
 * distinct `userId` for people. Every number leaves `includeInternal` out; only a list asks it.
 *
 * @param input - Whether team accounts come in, marked, and an optional transaction.
 * @param ports.clock - Decides which trials are still running: the cron may be late.
 * @returns The subscribers and, apart, the signups nobody finished.
 */
export async function readSubscriberPopulation(
    input: { readonly includeInternal?: boolean; readonly executor?: DrizzleClient },
    ports: { readonly clock: Clock }
): Promise<SubscriberPopulation> {
    const includeInternal = input.includeInternal ?? false;
    const db = input.executor ?? getDb();
    const population = await readMoneySubscriptions({
        statuses: [
            'ACTIVE',
            'GRACE_PERIOD',
            'SUSPENDED',
            'PAUSED',
            'CANCEL_SCHEDULED',
            'CANCELLED',
            'PENDING_AUTHORIZATION',
            'ABANDONED',
            'CHARGE_DECLINED'
        ],
        includeInternal,
        executor: db
    });
    if (population.length > LARGE_POPULATION)
        logger.warn(
            { rows: population.length },
            'The subscriber population is resolved in memory and is getting large'
        );
    const prices = await priceSubscriptions({
        rows: population.filter(
            (row) => isCharging(row) || isAgreementChild(row) || row.class === 'ACUERDO'
        ),
        executor: db
    });
    const courtesyPauses = await readCourtesyPauses(db);

    const claims: Claim[] = [
        ...(await readBenefitClaims({ now: ports.clock.now(), includeInternal, db }))
    ];
    const unfinishedSignups: UnfinishedSignup[] = [];
    const charges = new Map<string, SubscriberCharge[]>();
    for (const row of population) {
        const { id, userId, vertical, internal, status } = row;
        if (!userId) continue;
        const price = prices.get(id);
        const situation = situationOf({ row, price, inCourtesy: courtesyPauses.has(id) });
        if (situation) claims.push({ userId, vertical, internal, situation, row });
        else if (!isAddon(row) && !isAgreementChild(row))
            unfinishedSignups.push({ subscriptionId: id, userId, vertical, status, internal });
        if (isCharging(row) && price?.kind !== 'INCLUDED') {
            const key = keyOf({ userId, vertical });
            charges.set(key, [...(charges.get(key) ?? []), chargeOf(row, price)]);
        }
    }

    const strongest = strongestClaims(claims);
    const createdAt = await readCreatedAt({
        ids: [...strongest.values()].flatMap((tied) =>
            tied.length > 1 ? tied.flatMap(({ row }) => (row ? [row.id] : [])) : []
        ),
        db
    });
    const newest = (a: Claim, b: Claim): Claim => {
        const [first, second] = [a.row?.id ?? '', b.row?.id ?? ''];
        const difference = (createdAt.get(second) ?? 0) - (createdAt.get(first) ?? 0);
        return difference > 0 || (difference === 0 && second > first) ? b : a;
    };
    const rows = [...strongest].map(([key, tied]): Subscriber => {
        const { userId, vertical, internal, situation, row } = tied.reduce(newest);
        const charging = charges.get(key) ?? [];
        return {
            userId,
            vertical,
            situation,
            internal,
            agreementId: (row && prices.get(row.id)?.agreementId) ?? null,
            title:
                row && !isAddon(row)
                    ? {
                          subscriptionId: row.id,
                          status: row.status,
                          paymentMethod: row.paymentMethod,
                          planId: row.planId,
                          plan: row.plan,
                          nextChargeAt: effectiveNextCharge(row)
                      }
                    : null,
            charging,
            annualMinor: charging.reduce(
                (total, { amountMinor, everyMonths }) =>
                    amountMinor === null || everyMonths === null
                        ? total
                        : total + amountMinor * (12 / everyMonths),
                0
            )
        };
    });
    return { rows, unfinishedSignups };
}
