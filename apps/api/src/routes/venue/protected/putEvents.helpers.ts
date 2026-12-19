import type { VenueEventPublic, VenueEventsReplacePayload } from '@repo/schemas';

/** Stored fields needed to compare a submitted weekly with the current agenda. */
type StoredWeeklyEvent = Pick<VenueEventPublic, 'id' | 'recurrence' | 'isActive'>;

/**
 * Whether replacing an agenda introduces weekly content that needs the recurrence trait.
 *
 * A kept stored weekly remains editable without the trait. Converting a one-off,
 * submitting an unknown id, omitting ids, or reactivating a parked weekly all count
 * as new weekly content. Removing weeklies and emptying the agenda never require it.
 *
 * @param input.body - Validated whole-agenda payload.
 * @param input.storedEvents - Current events of THIS venue only.
 * @returns `true` when the `recurrence` section trait must be required.
 */
export function venueEventsPayloadCarriesNewWeekly(input: {
    readonly body: VenueEventsReplacePayload;
    readonly storedEvents: readonly StoredWeeklyEvent[];
}): boolean {
    const storedById = new Map(input.storedEvents.map((event) => [event.id, event]));
    for (const event of input.body.events ?? []) {
        if (event.recurrence !== 'weekly') continue;
        const stored = event.id === undefined ? undefined : storedById.get(event.id);
        if (stored?.recurrence !== 'weekly') return true;
        if (!stored.isActive && (event.isActive ?? true)) return true;
    }
    return false;
}
