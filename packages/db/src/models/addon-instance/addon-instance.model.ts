import { and, eq, gt, inArray, isNotNull } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { addonVersionEntitlements } from '../../schemas/vertical/addon-catalog.dbschema.ts';
import { addonInstances } from '../../schemas/vertical/addon-product.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** The entitlement key that marks an add-on as a "featured event" boost (HOS-2288). */
export const FEATURED_EVENT_ENTITLEMENT_KEY = 'featured_event' as const;

/** Input of {@link AddonInstanceModel.findActiveEventBoosts}. */
export interface FindActiveEventBoostsInput {
    /** The venue event ids to check. An empty list answers an empty list without a query. */
    readonly eventIds: readonly string[];
    /** The instant "active" is measured against (`ends_at` must be strictly after it). */
    readonly now: Date;
    /** Optional transaction client. */
    readonly tx?: DrizzleClient;
}

/**
 * Reads over `addon_instance` that are not owned by a billing service.
 */
export class AddonInstanceModel {
    /**
     * Returns the ids, among `eventIds`, of the events that carry a live featured-event
     * boost: an `addon_instance` with `event_id` in the list, `status = 'ACTIVE'`,
     * `ends_at > now`, whose pinned add-on version carries the `featured_event` entitlement.
     *
     * The result has no duplicates and no particular order. The "7 days or until the event
     * date" cut is NOT applied here: the caller decides it from the event's own date.
     *
     * @param input - The event ids, the instant and an optional transaction client.
     * @returns The distinct ids of the boosted events.
     */
    async findActiveEventBoosts(input: FindActiveEventBoostsInput): Promise<readonly string[]> {
        const { eventIds, now, tx } = input;
        if (eventIds.length === 0) return [];
        const rows = await (tx ?? getDb())
            .selectDistinct({ eventId: addonInstances.eventId })
            .from(addonInstances)
            .innerJoin(
                addonVersionEntitlements,
                and(
                    eq(addonVersionEntitlements.addonVersionId, addonInstances.addonVersionId),
                    eq(addonVersionEntitlements.key, FEATURED_EVENT_ENTITLEMENT_KEY)
                )
            )
            .where(
                and(
                    inArray(addonInstances.eventId, [...eventIds]),
                    isNotNull(addonInstances.eventId),
                    eq(addonInstances.status, 'ACTIVE'),
                    gt(addonInstances.endsAt, now)
                )
            );
        return rows.flatMap((row) => (row.eventId === null ? [] : [row.eventId]));
    }
}

/** Shared instance of {@link AddonInstanceModel}. */
export const addonInstanceModel = new AddonInstanceModel();
