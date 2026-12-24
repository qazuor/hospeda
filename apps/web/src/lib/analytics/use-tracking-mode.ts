/**
 * @file use-tracking-mode.ts
 * @description React hook over the platform tracking mode (HOS-3216), for the
 * islands that must show copy true for the mode in force (the cookie banner and
 * the legal notices). Client-only: it returns `null` on the server and on the
 * first client render (so hydration matches the SSR HTML) and the effective mode
 * once `ensureTrackingModeLoaded` resolves.
 */

import type { TrackingMode } from '@repo/schemas';
import { useEffect, useState } from 'react';
import {
    ensureTrackingModeLoaded,
    TRACKING_MODE_CHANGED_EVENT
} from '@/lib/analytics/tracking-mode';

/**
 * Subscribes a component to the effective tracking mode.
 *
 * @returns `null` until the mode was read, then the mode in force (`'consent'`
 *   when the read failed: fail closed).
 */
export function useTrackingMode(): TrackingMode | null {
    const [mode, setMode] = useState<TrackingMode | null>(null);

    useEffect(() => {
        let active = true;
        void ensureTrackingModeLoaded().then((loaded) => {
            if (active) setMode(loaded);
        });
        const onChanged = (event: Event): void => {
            const next = (event as CustomEvent<{ mode?: TrackingMode }>).detail?.mode;
            if (next) setMode(next);
        };
        window.addEventListener(TRACKING_MODE_CHANGED_EVENT, onChanged);
        return () => {
            active = false;
            window.removeEventListener(TRACKING_MODE_CHANGED_EVENT, onChanged);
        };
    }, []);

    return mode;
}
