import type { VenueFollowRow } from '@repo/schemas';
import { BaseModelImpl } from '../../base/base.model.ts';
import { venueFollows } from '../../schemas/venue/venue_follow.dbschema.ts';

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
}

/** Singleton instance of VenueFollowModel. */
export const venueFollowModel = new VenueFollowModel();
