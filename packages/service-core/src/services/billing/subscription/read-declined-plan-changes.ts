import {
    and,
    desc,
    eq,
    getDb,
    gt,
    inArray,
    ne,
    plans,
    planVersions,
    subscriptions
} from '@repo/db';
import { notExists } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DECLINED_SIGNUP_NOTICE_DAYS } from './declined-signup-notices';

const DAY_MS = 86_400_000;

/** The last plan change of a subscription, when its payment could not be completed. */
export interface DeclinedPlanChange {
    readonly declinedAt: string;
    readonly target: { readonly slug: string; readonly name: string };
}

/**
 * Reads, for each subscription, its LAST plan change when that one ended `CHARGE_DECLINED` less
 * than {@link DECLINED_SIGNUP_NOTICE_DAYS} days ago (HOS-4525). Any newer attempt, whatever its
 * status, silences it. `declined-signup-notices.ts` leaves plan changes out on purpose: they are
 * told on the card of the plan that stays.
 *
 * @param input.predecessorIds - The subscriptions being changed
 * @param input.now - The caller's clock instant
 * @returns The declined plan change of each subscription that has one to tell
 */
export async function readDeclinedPlanChanges(input: {
    readonly predecessorIds: readonly string[];
    readonly now: Date;
}): Promise<ReadonlyMap<string, DeclinedPlanChange>> {
    if (input.predecessorIds.length === 0) return new Map();
    const newer = alias(subscriptions, 'newer_successor');
    const db = getDb();
    const declinedSuccessors = await db
        .select({
            succeedsId: subscriptions.succeedsId,
            updatedAt: subscriptions.updatedAt,
            slug: plans.slug,
            name: plans.name
        })
        .from(subscriptions)
        .innerJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
        .innerJoin(plans, eq(plans.id, planVersions.planId))
        .where(
            and(
                inArray(subscriptions.succeedsId, [...input.predecessorIds]),
                eq(subscriptions.class, 'PRINCIPAL'),
                ne(subscriptions.paymentMethod, 'AGREEMENT'),
                eq(plans.visibility, 'PUBLIC'),
                eq(subscriptions.status, 'CHARGE_DECLINED'),
                notExists(
                    db
                        .select({ id: newer.id })
                        .from(newer)
                        .where(
                            and(
                                eq(newer.succeedsId, subscriptions.succeedsId),
                                ne(newer.status, 'CHARGE_DECLINED'),
                                gt(newer.createdAt, subscriptions.createdAt)
                            )
                        )
                )
            )
        )
        .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id));
    const seen = new Set<string>();
    const declined = new Map<string, DeclinedPlanChange>();
    for (const row of declinedSuccessors) {
        if (row.succeedsId === null || seen.has(row.succeedsId)) continue;
        seen.add(row.succeedsId);
        const age = input.now.getTime() - row.updatedAt.getTime();
        if (age >= DECLINED_SIGNUP_NOTICE_DAYS * DAY_MS) continue;
        declined.set(row.succeedsId, {
            declinedAt: row.updatedAt.toISOString(),
            target: { slug: row.slug, name: row.name }
        });
    }
    return declined;
}
