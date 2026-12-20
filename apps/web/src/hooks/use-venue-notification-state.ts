/**
 * @file use-venue-notification-state.ts
 * @description Reads the shared notification state of one venue (HOS-2266).
 * Mounting any number of buttons for the same venue triggers ONE
 * `notification-state` call (see `venue-notification-store.ts`).
 */

import { useEffect, useSyncExternalStore } from 'react';
import {
    ensureVenueNotificationState,
    getVenueNotificationSnapshot,
    subscribeVenueNotificationStore,
    type VenueNotificationSnapshot
} from '@/lib/venue/venue-notification-store';

const SERVER_SNAPSHOT: VenueNotificationSnapshot = { status: 'loading' };

/**
 * The visitor's notification state for a venue, resolved after mount.
 *
 * @param input.venueId - The venue id.
 * @returns The snapshot (`loading` during SSR and until the API answers).
 */
export function useVenueNotificationState({
    venueId
}: {
    readonly venueId: string;
}): VenueNotificationSnapshot {
    useEffect(() => {
        void ensureVenueNotificationState({ venueId });
    }, [venueId]);
    return useSyncExternalStore(
        subscribeVenueNotificationStore,
        () => getVenueNotificationSnapshot({ venueId }),
        () => SERVER_SNAPSHOT
    );
}
