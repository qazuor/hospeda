import { useSyncExternalStore } from 'react';
import { watchDepartureClock } from '@/components/experience/departure-visibility';
import { readSoldOut, subscribeToSoldOut } from '@/lib/experience/sold-out-store';

function subscribe(onChange: () => void): () => void {
    const unsubscribe = subscribeToSoldOut(onChange);
    const stopClock = watchDepartureClock({ document });
    return () => {
        unsubscribe();
        stopClock();
    };
}

/** Pages without departures neither listen nor run the clock. */
const subscribeNever = () => () => {};

/**
 * The live «sold out» of the experience page.
 *
 * @param initial - What the server decided. `undefined` on pages without
 *   departures, which never turn sold out.
 */
export function useLiveSoldOut(initial: boolean | undefined): boolean {
    return useSyncExternalStore(
        initial === undefined ? subscribeNever : subscribe,
        () => (initial === undefined ? false : readSoldOut({ fallback: initial })),
        () => initial === true
    );
}
