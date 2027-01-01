/**
 * @file use-unit-availability.ts
 * @description The free units of a complex or hotel for the dates of a search (HOS-55).
 */

import { useEffect, useState } from 'react';
import type { UnitStay } from './search-carryover';
import { type FreeUnitCounts, readFreeUnitCounts } from './unit-availability-api';

/** What is known about the dates. Only `ready` says that something is free. */
export type UnitAvailability =
    | { readonly status: 'noDates' | 'loading' | 'failed' }
    | { readonly status: 'ready'; readonly freeCounts: FreeUnitCounts };

/**
 * Follows the free units of a stay. An answer only counts for the stay it was asked for: while
 * the dates change it is `loading` again, and a late answer to the previous ones is dropped.
 *
 * @param input.accommodationId - The listing.
 * @param input.stay - The stay, or `null` without dates: then nothing is asked.
 */
export function useUnitAvailability({
    accommodationId,
    stay
}: {
    readonly accommodationId: string;
    readonly stay: UnitStay | null;
}): UnitAvailability {
    const checkIn = stay?.checkIn;
    const checkOut = stay?.checkOut;
    const request = checkIn && checkOut ? `${accommodationId} ${checkIn} ${checkOut}` : null;
    const [answer, setAnswer] = useState<{
        readonly request: string;
        readonly freeCounts: FreeUnitCounts | null;
    } | null>(null);

    useEffect(() => {
        if (!request || !checkIn || !checkOut) return;
        let isCurrent = true;
        setAnswer(null);
        void (async () => {
            const freeCounts = await readFreeUnitCounts({
                accommodationId,
                stay: { checkIn, checkOut }
            }).catch(() => null);
            if (isCurrent) setAnswer({ request, freeCounts });
        })();
        return () => {
            isCurrent = false;
        };
    }, [accommodationId, checkIn, checkOut, request]);

    if (!request) return { status: 'noDates' };
    if (answer?.request !== request) return { status: 'loading' };
    return answer.freeCounts
        ? { status: 'ready', freeCounts: answer.freeCounts }
        : { status: 'failed' };
}
