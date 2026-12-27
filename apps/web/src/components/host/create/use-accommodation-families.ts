/**
 * @file use-accommodation-families.ts
 * @description Client-side read of whether this account can publish complexes
 * and hotels (HOS-55). Read in the browser so `/publicar/` stays session-blind.
 */

import { ACCOMMODATION_FAMILIES_FLAG_KEY } from '@repo/schemas';
import { useEffect, useState } from 'react';
import { featureFlagsApi } from '@/lib/api/endpoints-feature-flags';

/**
 * Whether the account can publish complexes and hotels.
 *
 * @param input.onEnabled - Runs right before the answer turns `true`
 * @returns `false` while the read is in flight, signed out, when it fails and
 *   when the function is off
 */
export function useAccommodationFamilies({
    onEnabled
}: {
    readonly onEnabled: () => void;
}): boolean {
    const [enabled, setEnabled] = useState(false);

    // biome-ignore lint/correctness/useExhaustiveDependencies: one read per mount; `onEnabled` only reads refs
    useEffect(() => {
        let cancelled = false;
        const read = async (): Promise<void> => {
            const result = await featureFlagsApi.getMine();
            if (cancelled || !result.ok) return;
            if (result.data?.[ACCOMMODATION_FAMILIES_FLAG_KEY] !== true) return;
            onEnabled();
            setEnabled(true);
        };
        void read();
        return () => {
            cancelled = true;
        };
    }, []);

    return enabled;
}
