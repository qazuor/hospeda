/**
 * The counting unit of the monthly follower-notice cap (HOS-2268).
 *
 * PROVISIONAL UNIT (HOS-2281 open question 3 is unanswered by the owner): one
 * "aviso" = ONE EVENT announced to followers, counted when at least one
 * follower received it (`new_notice_recipients > 0`). An event announced to
 * nobody costs nothing. If the owner decides another unit (one mail per
 * follower, or one per venue per day), change ONLY this file.
 *
 * @module utils/venue-notifications/follower-notice-count
 */
import { type DrizzleClient, venueEvents, venues } from '@repo/db';
import { and, count, eq, gt, gte, lt } from 'drizzle-orm';
import { marketMonthBounds } from './notice-cap';

/**
 * Counts the notices an owner already announced in the Argentina calendar month
 * of `now`: events of the owner's venues stamped inside the month with at least
 * one recipient.
 *
 * @param input.tx - Transaction (or client) to read with.
 * @param input.ownerId - The venue owner.
 * @param input.now - Reference instant; selects the month.
 * @returns The number of notices used this month.
 */
export async function countFollowerNoticesThisMonth(input: {
    readonly tx: DrizzleClient;
    readonly ownerId: string;
    readonly now: Date;
}): Promise<number> {
    const { start, end } = marketMonthBounds({ now: input.now });
    const rows = await input.tx
        .select({ used: count() })
        .from(venueEvents)
        .innerJoin(venues, eq(venues.id, venueEvents.venueId))
        .where(
            and(
                eq(venues.ownerId, input.ownerId),
                gte(venueEvents.newNoticeAt, start),
                lt(venueEvents.newNoticeAt, end),
                gt(venueEvents.newNoticeRecipients, 0)
            )
        );
    return Number(rows[0]?.used ?? 0);
}
