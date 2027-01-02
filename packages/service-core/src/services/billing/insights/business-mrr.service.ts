import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    courtesyGrants,
    coveredPeriods,
    type DrizzleClient,
    eq,
    getDb,
    gt,
    inArray,
    isNull,
    permanentGrants,
    plans,
    subscriptionPauses,
    subscriptions,
    users
} from '@repo/db';
import type { Actor } from '../../../types/index.js';
import { resolvePlanDisplayName } from '../plan-display-name.js';
import { assertAdminSubscriptionReadPermitted } from '../subscription/admin-subscription-read-authorization.js';
import { computeMrr, type Mrr, type RecurringLine } from './mrr.js';
import { priceSubscriptions, type SubscriptionPrice } from './price-subscriptions.js';
import { type MoneySubscriptionRow, readMoneySubscriptions } from './read-money-subscriptions.js';

/** The revenue of a group of subscriptions and how many they are. */
export interface MrrGroup {
    readonly mrrMinor: number;
    readonly subscriptions: number;
}

/** The monthly recurring revenue of the business. Amounts in centavos. */
export interface BusinessMrr {
    readonly total: MrrGroup & Pick<Mrr, 'annualRunRateMinor'>;
    readonly byKind: {
        readonly principal: MrrGroup;
        readonly addon: MrrGroup;
        /** Agreement payers, whose amount belongs to no vertical or plan. */
        readonly agreement: MrrGroup;
    };
    readonly byVertical: readonly (MrrGroup & { readonly vertical: string | null })[];
    /** Principals only: an add-on has no plan. */
    readonly byPlan: readonly (MrrGroup & {
        readonly planId: string;
        readonly planName: string;
        readonly vertical: string | null;
    })[];
    /** Distinct customers among the subscriptions that add up. */
    readonly customers: number;
    /** What scheduled cancellations used to bring. It is not in the total. */
    readonly leaving: MrrGroup & { readonly unpricedCount: number };
    /** How much the total grows once the promos with a limited number of charges run out. */
    readonly temporaryPromosMinor: number;
    /** Distinct customers who pay nothing; one with both benefits counts once in `customers`. */
    readonly free: {
        /** On a temporary courtesy right now: the pause it opened is still open. */
        readonly courtesy: number;
        readonly permanentGrant: number;
        readonly customers: number;
    };
    /** Charging subscriptions left out of every amount because their price is not known. */
    readonly unpricedCount: number;
    /** Subscriptions in the total that never had a paid period. */
    readonly withoutFirstCharge: number;
}

interface PricedRow extends MoneySubscriptionRow {
    readonly price: Extract<SubscriptionPrice, { kind: 'PRICED' }>;
}

const CHARGING = new Set(['ACTIVE', 'GRACE_PERIOD']);

const lineOf = ({ price }: PricedRow): RecurringLine => ({
    amountMinor: price.amountMinor,
    everyMonths: price.everyMonths
});

function groupOf(rows: readonly PricedRow[]): MrrGroup {
    return { mrrMinor: computeMrr(rows.map(lineOf)).mrrMinor, subscriptions: rows.length };
}

/** Groups the rows by a key, the group that brings the most first. */
function groupsBy<K>(
    rows: readonly PricedRow[],
    keyOf: (row: PricedRow) => K
): readonly { readonly key: K; readonly first: PricedRow; readonly group: MrrGroup }[] {
    const byKey = new Map<K, [PricedRow, ...PricedRow[]]>();
    for (const row of rows) {
        const key = keyOf(row);
        const members = byKey.get(key);
        if (members) members.push(row);
        else byKey.set(key, [row]);
    }
    return [...byKey]
        .map(([key, members]) => ({ key, first: members[0], group: groupOf(members) }))
        .sort(
            (a, b) =>
                b.group.mrrMinor - a.group.mrrMinor || String(a.key).localeCompare(String(b.key))
        );
}

async function readPlanNames(input: {
    readonly planIds: readonly string[];
    readonly db: DrizzleClient;
}): Promise<ReadonlyMap<string, string>> {
    if (input.planIds.length === 0) return new Map();
    const rows = await input.db
        .select({ id: plans.id, slug: plans.slug, name: plans.name, vertical: plans.vertical })
        .from(plans)
        .where(inArray(plans.id, [...input.planIds]));
    return new Map(
        await Promise.all(
            rows.map(
                async ({ id, vertical, ...plan }) =>
                    [id, await resolvePlanDisplayName({ vertical, plan })] as const
            )
        )
    );
}

/**
 * Customers on a courtesy or with an unrevoked permanent grant, without team accounts. A courtesy
 * keeps its end date when the customer cancels, so it counts only as coverage reads it: a paused
 * principal whose open pause is that courtesy.
 */
async function readFreeCustomers(input: {
    readonly now: Date;
    readonly db: DrizzleClient;
}): Promise<BusinessMrr['free']> {
    const { now, db } = input;
    const courtesies = await db
        .selectDistinct({ userId: courtesyGrants.beneficiaryUserId })
        .from(courtesyGrants)
        .innerJoin(users, eq(users.id, courtesyGrants.beneficiaryUserId))
        .innerJoin(subscriptions, eq(subscriptions.id, courtesyGrants.subscriptionId))
        .innerJoin(subscriptionPauses, eq(subscriptionPauses.subscriptionId, subscriptions.id))
        .where(
            and(
                eq(users.isInternalAccount, false),
                eq(subscriptions.class, 'PRINCIPAL'),
                eq(subscriptions.status, 'PAUSED'),
                eq(subscriptionPauses.reason, 'COURTESY'),
                isNull(subscriptionPauses.actualEndAt),
                isNull(courtesyGrants.balanceMonths),
                gt(courtesyGrants.endsAt, now)
            )
        );
    const permanent = await db
        .selectDistinct({ userId: permanentGrants.beneficiaryUserId })
        .from(permanentGrants)
        .innerJoin(users, eq(users.id, permanentGrants.beneficiaryUserId))
        .where(and(eq(users.isInternalAccount, false), isNull(permanentGrants.revokedAt)));
    return {
        courtesy: courtesies.length,
        permanentGrant: permanent.length,
        customers: new Set([...courtesies, ...permanent].map((row) => row.userId)).size
    };
}

async function countWithoutFirstCharge(input: {
    readonly subscriptionIds: readonly string[];
    readonly db: DrizzleClient;
}): Promise<number> {
    if (input.subscriptionIds.length === 0) return 0;
    const charged = await input.db
        .selectDistinct({ id: coveredPeriods.subscriptionId })
        .from(coveredPeriods)
        .where(inArray(coveredPeriods.subscriptionId, [...input.subscriptionIds]));
    return input.subscriptionIds.length - charged.length;
}

/**
 * HOS-3712 (M1, HOS-2354): the monthly recurring revenue, from the shared population and prices.
 *
 * Only `ACTIVE` and `GRACE_PERIOD` add up, with every discount applied, and a first credited
 * charge is not required. Each subtotal is rounded on its own, so they may differ from the total
 * by some centavos: the total is the figure. An agreement adds once, on its payer and in
 * `byKind.agreement`; its children add nothing and are not unknown.
 *
 * @param input.actor - Whoever reads; needs `BILLING_SUBSCRIPTION_INSPECT`.
 * @param ports - The clock that decides which courtesies are live, and an optional transaction.
 * @returns The revenue, its breakdowns and what was left out of it.
 * @throws {ServiceError} `FORBIDDEN` without the permission.
 */
export async function readBusinessMrr(
    input: { readonly actor?: Actor },
    ports: { readonly clock: Clock; readonly executor?: DrizzleClient }
): Promise<BusinessMrr> {
    assertAdminSubscriptionReadPermitted({ actor: input.actor });
    const db = ports.executor ?? getDb();
    const rows = await readMoneySubscriptions({
        statuses: ['ACTIVE', 'GRACE_PERIOD', 'CANCEL_SCHEDULED'],
        executor: db
    });
    const prices = await priceSubscriptions({ rows, executor: db });
    const counted: PricedRow[] = [];
    const leaving: PricedRow[] = [];
    const unknown = { charging: 0, leaving: 0 };
    for (const row of rows) {
        const charging = CHARGING.has(row.status);
        const price = prices.get(row.id);
        if (price?.kind === 'INCLUDED') continue;
        if (price?.kind === 'PRICED') (charging ? counted : leaving).push({ ...row, price });
        else unknown[charging ? 'charging' : 'leaving'] += 1;
    }

    const total = computeMrr(counted.map(lineOf));
    const withoutTemporaryPromos = computeMrr(
        counted.map(({ price }) => ({
            amountMinor: price.amountWithoutTemporaryPromosMinor,
            everyMonths: price.everyMonths
        }))
    );
    const planGroups = groupsBy(
        counted.filter((row) => row.price.source === 'PLAN'),
        (row) => row.planId
    );
    const planNames = await readPlanNames({
        planIds: planGroups.flatMap(({ key }) => (key ? [key] : [])),
        db
    });

    return {
        total: { ...total, subscriptions: counted.length },
        byKind: {
            principal: groupOf(counted.filter((row) => row.price.source === 'PLAN')),
            addon: groupOf(counted.filter((row) => row.price.source === 'ADDON')),
            agreement: groupOf(counted.filter((row) => row.price.source === 'AGREEMENT'))
        },
        byVertical: groupsBy(
            counted.filter((row) => row.price.source !== 'AGREEMENT'),
            (row) => row.vertical
        ).map(({ key, group }) => ({
            vertical: key,
            ...group
        })),
        byPlan: planGroups.flatMap(({ key, first, group }) =>
            key
                ? [
                      {
                          planId: key,
                          planName: planNames.get(key) ?? first.plan ?? key,
                          vertical: first.vertical,
                          ...group
                      }
                  ]
                : []
        ),
        customers: new Set(counted.map((row) => row.userId)).size,
        leaving: { ...groupOf(leaving), unpricedCount: unknown.leaving },
        temporaryPromosMinor: withoutTemporaryPromos.mrrMinor - total.mrrMinor,
        free: await readFreeCustomers({ now: ports.clock.now(), db }),
        unpricedCount: unknown.charging,
        withoutFirstCharge: await countWithoutFirstCharge({
            subscriptionIds: counted.map((row) => row.id),
            db
        })
    };
}
