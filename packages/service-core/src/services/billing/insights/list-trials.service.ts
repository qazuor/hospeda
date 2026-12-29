import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    asc,
    count,
    coveredPeriods,
    type DrizzleClient,
    desc,
    eq,
    getDb,
    gt,
    gte,
    isNotNull,
    lt,
    lte,
    or,
    safeIlike,
    sql,
    subscriptions,
    trials,
    users
} from '@repo/db';
import { ServiceErrorCode, TrialStatusEnum, VerticalEnumSchema } from '@repo/schemas';
import { getLocalMonthWindow, startOfMarketDay } from '@repo/utils';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Actor } from '../../../types/index.js';
import { ServiceError } from '../../../types/index.js';
import { assertAdminSubscriptionReadPermitted } from '../subscription/admin-subscription-read-authorization.js';

/** What a trial is, measured against the clock and not against the cron that closes it. */
export const LISTED_TRIAL_STATES = ['ACTIVE', 'EXPIRED', 'CONVERTED'] as const;
/** The deadlines a list of running trials can be narrowed to. */
export const TRIAL_ENDING_WINDOWS = ['today', '7d', 'month'] as const;

/** One state of {@link LISTED_TRIAL_STATES}. */
export type ListedTrialState = (typeof LISTED_TRIAL_STATES)[number];
/** One window of {@link TRIAL_ENDING_WINDOWS}. */
export type TrialEndingWindow = (typeof TRIAL_ENDING_WINDOWS)[number];

const querySchema = z.strictObject({
    state: z.enum(LISTED_TRIAL_STATES).optional(),
    vertical: VerticalEnumSchema.optional(),
    window: z.enum(TRIAL_ENDING_WINDOWS).optional(),
    q: z.string().trim().min(1).max(255).optional(),
    includeInternal: z.boolean().default(false),
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(100).default(20)
});

/** Filters and page of {@link listTrials}. */
export type ListTrialsQuery = z.input<typeof querySchema>;

/** One trial that had a clock. */
export interface ListedTrial {
    readonly id: string;
    readonly customer: {
        readonly id: string;
        readonly email: string;
        readonly displayName: string | null;
        readonly internal: boolean;
        readonly deleted: boolean;
    };
    readonly vertical: string;
    readonly state: ListedTrialState;
    readonly startedAt: Date;
    readonly endsAt: Date;
    /** Argentine calendar days until it ends: 0 when it ends today. Null once it ended. */
    readonly daysLeft: number | null;
    /** The first paid period of the customer in that vertical since the trial started. */
    readonly paidAt: Date | null;
}

const DAY_MS = 86_400_000;

/** The exclusive end of a window: midnight in Argentina after its last day. */
function windowEnd(window: TrialEndingWindow, now: Date): Date {
    switch (window) {
        case 'today':
            return startOfMarketDay({ instant: now, offsetDays: 1 });
        case '7d':
            return startOfMarketDay({ instant: now, offsetDays: 8 });
        case 'month':
            return getLocalMonthWindow({ instant: now }).nextMonthStart;
    }
}

function daysUntil(endsAt: Date, now: Date): number {
    const midnights =
        startOfMarketDay({ instant: endsAt }).getTime() -
        startOfMarketDay({ instant: now }).getTime();
    return Math.round(midnights / DAY_MS);
}

function stateCondition(state: ListedTrialState, now: Date): SQL | undefined {
    const active = eq(trials.status, TrialStatusEnum.TRIAL_ACTIVE);
    switch (state) {
        case 'ACTIVE':
            return and(active, gt(trials.endsAt, now));
        case 'EXPIRED':
            return or(
                eq(trials.status, TrialStatusEnum.TRIAL_EXPIRED),
                and(active, lte(trials.endsAt, now))
            );
        case 'CONVERTED':
            return eq(trials.status, TrialStatusEnum.TRIAL_CONVERTED);
    }
}

function stateOf(row: { readonly status: string; readonly endsAt: Date }, now: Date) {
    if (row.status === TrialStatusEnum.TRIAL_CONVERTED) return 'CONVERTED';
    return row.status === TrialStatusEnum.TRIAL_ACTIVE && row.endsAt > now ? 'ACTIVE' : 'EXPIRED';
}

/**
 * HOS-3726 (M7): the trials that ran, the ones about to end first. A trial born consumed never had
 * a clock and is not listed. One whose end passed is `EXPIRED` even if `trial-machine-expiry` has
 * not closed it yet.
 *
 * @param input - Who reads, the filters and the page. `window` keeps only running trials; `month`
 *   is the current calendar month in Argentina. `includeInternal` brings team accounts, marked.
 * @param ports - The clock, and an optional transaction.
 * @returns The page and how many trials match.
 * @throws {ServiceError} `FORBIDDEN` without `BILLING_SUBSCRIPTION_INSPECT`, `VALIDATION_ERROR`
 *   for an invalid query.
 */
export async function listTrials(
    input: { readonly actor?: Actor } & ListTrialsQuery,
    ports: { readonly clock: Clock; readonly executor?: DrizzleClient }
): Promise<{ readonly items: readonly ListedTrial[]; readonly total: number }> {
    const { actor, ...query } = input;
    assertAdminSubscriptionReadPermitted({ actor });
    const parsed = querySchema.safeParse(query);
    if (!parsed.success)
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Invalid trial list query');
    const { state, vertical, window, q, includeInternal, page, pageSize } = parsed.data;
    const db = ports.executor ?? getDb();
    const now = ports.clock.now();
    const running = sql`(${stateCondition('ACTIVE', now)})`;
    const where = and(
        isNotNull(trials.startedAt),
        includeInternal ? undefined : eq(users.isInternalAccount, false),
        state ? stateCondition(state, now) : undefined,
        window
            ? and(stateCondition('ACTIVE', now), lt(trials.endsAt, windowEnd(window, now)))
            : undefined,
        vertical ? eq(trials.vertical, vertical) : undefined,
        q ? or(safeIlike(users.email, q), safeIlike(users.displayName, q)) : undefined
    );

    const [{ total = 0 } = {}] = await db
        .select({ total: count() })
        .from(trials)
        .innerJoin(users, eq(users.id, trials.userId))
        .where(where);
    const paidAt = db
        .select({ at: sql`min(${coveredPeriods.creditedAt})` })
        .from(coveredPeriods)
        .innerJoin(subscriptions, eq(subscriptions.id, coveredPeriods.subscriptionId))
        .where(
            and(
                eq(subscriptions.class, 'PRINCIPAL'),
                eq(subscriptions.userId, trials.userId),
                eq(subscriptions.vertical, trials.vertical),
                gte(coveredPeriods.creditedAt, trials.startedAt)
            )
        );
    const rows = await db
        .select({
            id: trials.id,
            userId: users.id,
            email: users.email,
            displayName: users.displayName,
            internal: users.isInternalAccount,
            deletedAt: users.deletedAt,
            vertical: trials.vertical,
            status: trials.status,
            startedAt: trials.startedAt,
            endsAt: trials.endsAt,
            paidAt: sql<Date | null>`(${paidAt})`.mapWith(coveredPeriods.creditedAt)
        })
        .from(trials)
        .innerJoin(users, eq(users.id, trials.userId))
        .where(where)
        .orderBy(
            desc(running),
            asc(sql`CASE WHEN ${running} THEN ${trials.endsAt} END`),
            desc(trials.endsAt),
            asc(trials.id)
        )
        .limit(pageSize)
        .offset((page - 1) * pageSize);

    const items = rows.flatMap(({ startedAt, endsAt, ...row }): ListedTrial[] => {
        if (!startedAt || !endsAt) return [];
        const state = stateOf({ status: row.status, endsAt }, now);
        return [
            {
                id: row.id,
                customer: {
                    id: row.userId,
                    email: row.email,
                    displayName: row.displayName,
                    internal: row.internal,
                    deleted: row.deletedAt !== null
                },
                vertical: row.vertical,
                state,
                startedAt,
                endsAt,
                daysLeft: state === 'ACTIVE' ? daysUntil(endsAt, now) : null,
                paidAt: row.paidAt
            }
        ];
    });
    return { items, total };
}
