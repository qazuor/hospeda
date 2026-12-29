import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    coveredPeriods,
    type DrizzleClient,
    eq,
    getDb,
    gte,
    isNotNull,
    lt,
    sql,
    subscriptions,
    trials,
    users
} from '@repo/db';
import { getLocalMonthWindow, type LocalMonthWindow } from '@repo/utils';
import { exists } from 'drizzle-orm';
import type { Actor } from '../../../types/index.js';
import { assertAdminSubscriptionReadPermitted } from '../subscription/admin-subscription-read-authorization.js';

/** How many months {@link readTrialConversion} answers, the current one included. */
export const TRIAL_CONVERSION_MONTHS = 6;

/** How many trials ended and how many of them led to a payment. */
export interface TrialConversion {
    readonly ended: number;
    readonly converted: number;
    /** `converted / ended`, from 0 to 1. Null when no trial ended: there is no rate to show. */
    readonly rate: number | null;
}

/** The trials that ended in one Argentine month. */
export interface TrialConversionMonth extends TrialConversion {
    /** `YYYY-MM`. */
    readonly month: string;
    /** The month is not over: more trials may still end in it. */
    readonly partial: boolean;
    readonly byVertical: readonly (TrialConversion & { readonly vertical: string })[];
}

const conversionOf = (ended: number, converted: number): TrialConversion => ({
    ended,
    converted,
    rate: ended === 0 ? null : converted / ended
});

/** The last months up to the one of `now`, the oldest first. */
function lastMonths(now: Date): readonly LocalMonthWindow[] {
    const months = [getLocalMonthWindow({ instant: now })];
    for (let first = months[0]; first && months.length < TRIAL_CONVERSION_MONTHS; ) {
        first = getLocalMonthWindow({ instant: new Date(first.monthStart.getTime() - 1) });
        months.unshift(first);
    }
    return months;
}

/**
 * HOS-3725 (M7): of the trials that ended each month, how many led to a payment: a paid period of
 * a principal of that customer in that vertical, credited since the trial started. Only money
 * leaves a `covered_period`, so a courtesy, a loose transfer or a held charge do not convert.
 * `TRIAL_CONVERTED` is not used, because a courtesy sets it too.
 *
 * Whoever pays later improves a month already closed: that is on purpose. A trial with no clock
 * never ran and counts on neither side.
 *
 * @param input.actor - Whoever reads; needs `BILLING_SUBSCRIPTION_INSPECT`.
 * @param ports - The clock, and an optional transaction.
 * @returns Six months, the oldest first, months with nothing included.
 * @throws {ServiceError} `FORBIDDEN` without the permission.
 */
export async function readTrialConversion(
    input: { readonly actor?: Actor },
    ports: { readonly clock: Clock; readonly executor?: DrizzleClient }
): Promise<readonly TrialConversionMonth[]> {
    assertAdminSubscriptionReadPermitted({ actor: input.actor });
    const db = ports.executor ?? getDb();
    const now = ports.clock.now();
    const months = lastMonths(now);
    const since = months[0]?.monthStart ?? now;
    const paid = exists(
        db
            .select({ one: sql`1` })
            .from(coveredPeriods)
            .innerJoin(subscriptions, eq(subscriptions.id, coveredPeriods.subscriptionId))
            .where(
                and(
                    eq(subscriptions.class, 'PRINCIPAL'),
                    eq(subscriptions.userId, trials.userId),
                    eq(subscriptions.vertical, trials.vertical),
                    gte(coveredPeriods.creditedAt, trials.startedAt)
                )
            )
    );
    const ended = await db
        .select({
            vertical: trials.vertical,
            endsAt: trials.endsAt,
            paid: sql<boolean>`${paid}`
        })
        .from(trials)
        .innerJoin(users, eq(users.id, trials.userId))
        .where(
            and(
                isNotNull(trials.startedAt),
                eq(users.isInternalAccount, false),
                gte(trials.endsAt, since),
                lt(trials.endsAt, now)
            )
        );

    return months.map(({ monthStart, nextMonthStart, monthLabel }) => {
        const inMonth = ended.filter(
            ({ endsAt }) => endsAt && endsAt >= monthStart && endsAt < nextMonthStart
        );
        const summary = (rows: typeof inMonth): TrialConversion =>
            conversionOf(rows.length, rows.filter((row) => row.paid).length);
        return {
            month: monthLabel.slice(0, 7),
            partial: nextMonthStart > now,
            ...summary(inMonth),
            byVertical: [...new Set(inMonth.map((row) => row.vertical))].sort().map((vertical) => ({
                vertical,
                ...summary(inMonth.filter((row) => row.vertical === vertical))
            }))
        };
    });
}
