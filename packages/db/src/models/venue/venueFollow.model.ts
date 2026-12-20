import type { VenueFollowRow } from '@repo/schemas';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { venueFollows } from '../../schemas/venue/venue_follow.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** The facts of one live follow the notice jobs need beyond the user id. */
export interface ActiveVenueFollowFacts {
    /** `venue_follow.id`: the subject of the one-click unfollow token. */
    readonly followId: string;
    readonly userId: string;
    /** When the user started following: events older than this are not "new" to them. */
    readonly createdAt: Date;
}

/**
 * VenueFollowModel — DB access for "follow a venue" rows (HOS-2266).
 *
 * Thin `BaseModelImpl` wrapper; soft delete applies (`deleted_at`). The partial
 * unique index on `(user_id, venue_id)` guarantees one live follow per pair.
 */
export class VenueFollowModel extends BaseModelImpl<VenueFollowRow> {
    protected table = venueFollows;
    public entityName = 'venueFollows';

    protected getTableName(): string {
        return 'venueFollows';
    }

    /**
     * Reads the live follow rows of ONE venue for a set of users. The audience
     * reader returns user ids only; the digest needs the follow id (unfollow
     * token) and the follow date (the "new since you followed" rule).
     *
     * @param input.venueId - The venue.
     * @param input.userIds - Users returned by the audience reader.
     * @param tx - Optional transaction.
     * @returns One entry per live follow among `userIds`.
     */
    async listActiveForUsers(
        input: { readonly venueId: string; readonly userIds: readonly string[] },
        tx?: DrizzleClient
    ): Promise<readonly ActiveVenueFollowFacts[]> {
        if (input.userIds.length === 0) return [];
        const rows = await this.getClient(tx)
            .select({
                followId: venueFollows.id,
                userId: venueFollows.userId,
                createdAt: venueFollows.createdAt
            })
            .from(venueFollows)
            .where(
                and(
                    eq(venueFollows.venueId, input.venueId),
                    inArray(venueFollows.userId, [...input.userIds]),
                    isNull(venueFollows.deletedAt)
                )
            );
        return rows;
    }
}

/** Singleton instance of VenueFollowModel. */
export const venueFollowModel = new VenueFollowModel();
