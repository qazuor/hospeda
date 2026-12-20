import type { VenueEventSubscriptionRow } from '@repo/schemas';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { venueEventSubscriptions } from '../../schemas/venue/venue_follow.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** The facts of one live subscription the change notice needs beyond the user id. */
export interface ActiveVenueEventSubscriptionFacts {
    /** `venue_event_subscription.id`: the subject of the one-click unsubscribe token. */
    readonly subscriptionId: string;
    readonly userId: string;
}

/**
 * VenueEventSubscriptionModel — DB access for "Avisame" rows (HOS-2266).
 *
 * Thin `BaseModelImpl` wrapper; soft delete applies (`deleted_at`). The partial
 * unique index on `(user_id, venue_event_id)` guarantees one live subscription
 * per pair.
 */
export class VenueEventSubscriptionModel extends BaseModelImpl<VenueEventSubscriptionRow> {
    protected table = venueEventSubscriptions;
    public entityName = 'venueEventSubscriptions';

    protected getTableName(): string {
        return 'venueEventSubscriptions';
    }

    /**
     * Reads the live subscriptions of ONE event for a set of users. The audience
     * reader returns user ids only; the change notice needs the subscription id
     * (unsubscribe token).
     *
     * @param input.venueEventId - The event.
     * @param input.userIds - Users returned by the audience reader.
     * @param tx - Optional transaction.
     * @returns One entry per live subscription among `userIds`.
     */
    async listActiveForUsers(
        input: { readonly venueEventId: string; readonly userIds: readonly string[] },
        tx?: DrizzleClient
    ): Promise<readonly ActiveVenueEventSubscriptionFacts[]> {
        if (input.userIds.length === 0) return [];
        return this.getClient(tx)
            .select({
                subscriptionId: venueEventSubscriptions.id,
                userId: venueEventSubscriptions.userId
            })
            .from(venueEventSubscriptions)
            .where(
                and(
                    eq(venueEventSubscriptions.venueEventId, input.venueEventId),
                    inArray(venueEventSubscriptions.userId, [...input.userIds]),
                    isNull(venueEventSubscriptions.deletedAt)
                )
            );
    }

    /**
     * Points the live subscriptions of an event at a new next date and re-arms
     * them (`reminded_at = NULL`), so the reminder (HOS-2267) goes out for the
     * new date (HOS-2269, spec 6.3 rule 4: "one mail per OCCURRENCE").
     *
     * @param input.venueEventId - The event whose next date changed.
     * @param input.remindForDate - The new next date, `YYYY-MM-DD`.
     * @param input.now - Stamp for `updated_at`.
     * @param tx - The transaction of the edit.
     */
    async rearmForNewDate(
        input: {
            readonly venueEventId: string;
            readonly remindForDate: string;
            readonly now: Date;
        },
        tx?: DrizzleClient
    ): Promise<void> {
        await this.getClient(tx)
            .update(venueEventSubscriptions)
            .set({
                remindForDate: input.remindForDate,
                remindedAt: null,
                updatedAt: input.now
            })
            .where(
                and(
                    eq(venueEventSubscriptions.venueEventId, input.venueEventId),
                    isNull(venueEventSubscriptions.deletedAt)
                )
            );
    }
}

/** Singleton instance of VenueEventSubscriptionModel. */
export const venueEventSubscriptionModel = new VenueEventSubscriptionModel();
