import type { VenueGuestListEntry } from '@repo/schemas';
import { BaseModelImpl } from '../../base/base.model.ts';
import { venueGuestListEntries } from '../../schemas/venue/venue_event_guest_list.dbschema.ts';

/**
 * VenueGuestListEntryModel — DB access for the sign-ups of a venue guest list (HOS-2274).
 *
 * Thin `BaseModelImpl` wrapper; soft delete applies (`deleted_at`). The
 * partial unique index on `(guest_list_id, occurrence_date, user_id)` is what
 * guarantees one live entry per guest and date.
 */
export class VenueGuestListEntryModel extends BaseModelImpl<VenueGuestListEntry> {
    protected table = venueGuestListEntries;
    public entityName = 'venueGuestListEntries';

    protected getTableName(): string {
        return 'venueGuestListEntries';
    }
}

/** Singleton instance of VenueGuestListEntryModel. */
export const venueGuestListEntryModel = new VenueGuestListEntryModel();
