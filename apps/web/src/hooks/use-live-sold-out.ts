import { useSyncExternalStore } from 'react';
import { readSoldOut, subscribeToSoldOut } from '@/lib/experience/sold-out-store';

/**
 * The live «sold out» of the experience page.
 *
 * @param initial - What the server decided. `undefined` on pages without
 *   departures, which never turn sold out.
 */
export function useLiveSoldOut(initial: boolean | undefined): boolean {
    return useSyncExternalStore(
        subscribeToSoldOut,
        () => (initial === undefined ? false : readSoldOut({ fallback: initial })),
        () => initial === true
    );
}
