/**
 * The plan gate of the venue notices (HOS-2266, spec 6.4).
 *
 * A venue sends and accepts notifications only while ALL of these hold:
 *
 * 1. its OWNER's effective plan holds `venue_event_notifications`;
 * 2. the venue is `PUBLISHED`;
 * 3. the venue is not deleted.
 *
 * It fails CLOSED everywhere: an owner whose lookup throws, an unknown key or a
 * venue the caller did not pass is `false`.
 *
 * ## Who must call it
 *
 * - the follow / subscribe routes (through `VenueNotificationSubscriptionService`);
 * - the public payload (`notificationsEnabled`, computed by the projector from the
 *   effective set it already loaded);
 * - EVERY notice job (HOS-2267 reminder, HOS-2268 new event, HOS-2269 changes)
 *   right before enqueueing. That last call is what makes a downgrade cut the
 *   notices without touching a single subscription row. A job must NOT read the
 *   audience before it asks this.
 *
 * The vertical is a PARAMETER of the key lookup, never written as a literal
 * comparison in shared code (guard G1).
 *
 * @module utils/venue-notifications/gate
 */
import { EntitlementKeyEnum, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { readEffectiveKeys } from '../listing-access/user-gate';
import { apiLogger } from '../logger';

/** The facts of a venue the gate reads. */
export interface VenueNotificationGateVenue {
    readonly id: string;
    readonly ownerId: string;
    readonly publicationStatus: string;
    readonly deletedAt: Date | null;
}

/**
 * Evaluates the notification gate for a batch of venues, one effective-set lookup
 * per DISTINCT owner.
 *
 * @param input.venues - The venues to evaluate.
 * @returns One entry per venue: `true` only when the owner's plan holds the key,
 *   the venue is published and it is not deleted.
 */
export async function readVenueNotificationGate(input: {
    readonly venues: readonly VenueNotificationGateVenue[];
}): Promise<Map<string, boolean>> {
    const result = new Map<string, boolean>();
    const candidates = input.venues.filter((venue) => {
        const live =
            venue.publicationStatus === PublicationStatusEnum.PUBLISHED && venue.deletedAt === null;
        if (!live) result.set(venue.id, false);
        return live;
    });
    const ownerHasKey = new Map<string, boolean>();
    await Promise.all(
        [...new Set(candidates.map((venue) => venue.ownerId))].map(async (ownerId) => {
            try {
                const keys = await readEffectiveKeys({
                    userId: ownerId,
                    vertical: VerticalEnum.VENUE,
                    keys: [EntitlementKeyEnum.VENUE_EVENT_NOTIFICATIONS]
                });
                ownerHasKey.set(
                    ownerId,
                    keys[EntitlementKeyEnum.VENUE_EVENT_NOTIFICATIONS] === true
                );
            } catch (error) {
                apiLogger.warn({ err: error, ownerId }, 'Venue notification gate lookup failed');
                ownerHasKey.set(ownerId, false);
            }
        })
    );
    for (const venue of candidates) {
        result.set(venue.id, ownerHasKey.get(venue.ownerId) === true);
    }
    return result;
}
