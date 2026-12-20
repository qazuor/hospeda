/**
 * Audience reader of the venue notifications (HOS-2266).
 *
 * This is the ONE interface the notice jobs consume: the event reminder
 * (HOS-2267), the new-event digest (HOS-2268) and the change notices
 * (HOS-2269). It returns user ids and nothing else: never an email, never a
 * name. The job resolves the address and the locale from the user when it
 * queues the mail.
 *
 * ## The caller MUST consult the gate
 *
 * A venue that drops to a plan without `venue_event_notifications` KEEPS its
 * rows (downgrade is reversible, AC-6). So the reader returns followers of a
 * venue whose plan no longer sends anything. The caller MUST ask the gate
 * (`IsNotificationsEnabled`) right before enqueueing each batch and skip the
 * venue when it answers `false`. Reading the gate once at the start of a long
 * run is not enough.
 *
 * ## Weekly events
 *
 * "Avisame" on a weekly event yields ONE reminder, for its next date. After
 * sending, the reminder job (HOS-2267) soft-deletes the subscription, so the
 * button on the page returns to "Avisame". This reader does not do that: it
 * only reads active rows.
 *
 * Pagination is keyset on the user id: pass the `nextAfterId` of the previous
 * page as `afterId`. Closed accounts are never returned.
 *
 * @module services/venue-notification/audience
 */
import { getDb, users, venueEventSubscriptions, venueFollows } from '@repo/db';
import { VenueNotificationAudiencePageSchema } from '@repo/schemas';
import { and, asc, eq, gt, isNull } from 'drizzle-orm';

/** One page of user ids. `nextAfterId` is `null` on the last page. */
export interface VenueNotificationAudiencePage {
    readonly userIds: readonly string[];
    readonly nextAfterId: string | null;
}

/** The ordered, de-duplicated page of a keyset query over a user id column. */
function toPage(input: {
    readonly ids: readonly string[];
    readonly limit: number;
}): VenueNotificationAudiencePage {
    const userIds = input.ids.slice(0, input.limit);
    const hasMore = input.ids.length > input.limit;
    return { userIds, nextAfterId: hasMore ? (userIds.at(-1) ?? null) : null };
}

/**
 * Lists the users that follow a venue. Only active rows, only open accounts.
 *
 * The caller MUST consult the plan gate before enqueueing (see the module doc).
 *
 * @param input.venueId - The venue.
 * @param input.afterId - Cursor: the last user id of the previous page.
 * @param input.limit - Page size, 1 to `VENUE_NOTIFICATION_AUDIENCE_PAGE_MAX`.
 * @returns User ids ordered ascending, and the cursor of the next page.
 * @throws {Error} When `limit` or `afterId` is out of range.
 */
export async function listFollowerUserIds(input: {
    readonly venueId: string;
    readonly afterId?: string;
    readonly limit: number;
}): Promise<VenueNotificationAudiencePage> {
    const page = VenueNotificationAudiencePageSchema.parse({
        afterId: input.afterId,
        limit: input.limit
    });
    const rows = await getDb()
        .select({ userId: venueFollows.userId })
        .from(venueFollows)
        .innerJoin(users, eq(users.id, venueFollows.userId))
        .where(
            and(
                eq(venueFollows.venueId, input.venueId),
                isNull(venueFollows.deletedAt),
                isNull(users.deletedAt),
                page.afterId ? gt(venueFollows.userId, page.afterId) : undefined
            )
        )
        .orderBy(asc(venueFollows.userId))
        .limit(page.limit + 1);
    return toPage({ ids: rows.map((row: { userId: string }) => row.userId), limit: page.limit });
}

/**
 * Lists the users subscribed ("Avisame") to one venue event. Only active rows,
 * only open accounts.
 *
 * The caller MUST consult the plan gate before enqueueing (see the module doc).
 * Following the venue and subscribing to an event are independent: a subscriber
 * is not necessarily a follower.
 *
 * @param input.eventId - The venue event.
 * @param input.afterId - Cursor: the last user id of the previous page.
 * @param input.limit - Page size, 1 to `VENUE_NOTIFICATION_AUDIENCE_PAGE_MAX`.
 * @returns User ids ordered ascending, and the cursor of the next page.
 * @throws {Error} When `limit` or `afterId` is out of range.
 */
export async function listEventSubscriberUserIds(input: {
    readonly eventId: string;
    readonly afterId?: string;
    readonly limit: number;
}): Promise<VenueNotificationAudiencePage> {
    const page = VenueNotificationAudiencePageSchema.parse({
        afterId: input.afterId,
        limit: input.limit
    });
    const rows = await getDb()
        .select({ userId: venueEventSubscriptions.userId })
        .from(venueEventSubscriptions)
        .innerJoin(users, eq(users.id, venueEventSubscriptions.userId))
        .where(
            and(
                eq(venueEventSubscriptions.venueEventId, input.eventId),
                isNull(venueEventSubscriptions.deletedAt),
                isNull(users.deletedAt),
                page.afterId ? gt(venueEventSubscriptions.userId, page.afterId) : undefined
            )
        )
        .orderBy(asc(venueEventSubscriptions.userId))
        .limit(page.limit + 1);
    return toPage({ ids: rows.map((row: { userId: string }) => row.userId), limit: page.limit });
}

/**
 * The audience reader as an object, for jobs that take their dependencies by
 * injection. Same functions as the named exports.
 */
export const venueNotificationAudienceReader = {
    listFollowerUserIds,
    listEventSubscriberUserIds
} as const;

/** Type of {@link venueNotificationAudienceReader}. */
export type VenueNotificationAudienceReader = typeof venueNotificationAudienceReader;
