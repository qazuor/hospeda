import type { VenueEventSubscriptionRow } from '@repo/schemas';
import { BaseModelImpl } from '../../base/base.model.ts';
import { venueEventSubscriptions } from '../../schemas/venue/venue_follow.dbschema.ts';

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
}

/** Singleton instance of VenueEventSubscriptionModel. */
export const venueEventSubscriptionModel = new VenueEventSubscriptionModel();
