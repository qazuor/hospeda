import type { VenueGuestListConfig } from '@repo/schemas';
import { BaseModelImpl } from '../../base/base.model.ts';
import { venueEventGuestLists } from '../../schemas/venue/venue_event_guest_list.dbschema.ts';

/**
 * VenueEventGuestListModel — DB access for the guest list of a venue event (HOS-2274).
 *
 * Thin `BaseModelImpl` wrapper. The capacity-critical operations (the
 * `SELECT ... FOR UPDATE` on the list row plus the party-size sum) are NOT here:
 * they must run inside the service's own transaction, which passes its `tx`.
 */
export class VenueEventGuestListModel extends BaseModelImpl<VenueGuestListConfig> {
    protected table = venueEventGuestLists;
    public entityName = 'venueEventGuestLists';

    protected getTableName(): string {
        return 'venueEventGuestLists';
    }
}

/** Singleton instance of VenueEventGuestListModel. */
export const venueEventGuestListModel = new VenueEventGuestListModel();
