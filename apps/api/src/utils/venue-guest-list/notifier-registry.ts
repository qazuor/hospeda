/**
 * Registry of the venue guest list notifier (HOS-2274).
 *
 * The notifications phase calls {@link setVenueGuestListNotifier} at boot; the
 * service reads it through {@link getVenueGuestListNotifier}. The default is a
 * no-op so the feature works without notifications wired.
 *
 * @module utils/venue-guest-list/notifier-registry
 */
import type { VenueGuestListNotifier } from '@repo/service-core';

const NOOP_NOTIFIER: VenueGuestListNotifier = {
    confirmed: async () => undefined,
    cancelledByVenue: async () => undefined,
    cancelledByGuest: async () => undefined
};

let current: VenueGuestListNotifier = NOOP_NOTIFIER;

/** Installs the notifier used by the guest list service. */
export const setVenueGuestListNotifier = ({
    notifier
}: {
    readonly notifier: VenueGuestListNotifier;
}): void => {
    current = notifier;
};

/** Returns the installed notifier (no-op when none was set). */
export const getVenueGuestListNotifier = (): VenueGuestListNotifier => current;

/** Restores the no-op notifier (tests). */
export const resetVenueGuestListNotifier = (): void => {
    current = NOOP_NOTIFIER;
};
