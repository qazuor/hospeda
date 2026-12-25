/**
 * @file TrackingModeNotice.client.tsx
 * @description Legal paragraph that tells the truth of the active analytics
 * tracking mode (HOS-3216 §6.6).
 *
 * The legal pages are SSR, cached and session-blind, so they cannot read the
 * mode. The server renders the `neutral` text (true in both modes, also for
 * readers without JavaScript). In the browser the island reads the mode and
 * swaps in the exact text: `consent` or `all`. The wording is the owner's
 * (D-4); `all` says plainly that every visit is measured and that there is no
 * opt-out (D-3).
 */

import { useTrackingMode } from '@/lib/analytics/use-tracking-mode';

/** Props of {@link TrackingModeNotice}. */
export interface TrackingModeNoticeProps {
    /** Text true in both modes, rendered by the server. */
    readonly neutral: string;
    /** Text for the `consent` mode. */
    readonly consent: string;
    /** Text for the `all` mode. */
    readonly all: string;
}

/**
 * Renders the paragraph of the tracking mode in force.
 *
 * @param props - The three texts, resolved from `@repo/i18n` by the page.
 */
export function TrackingModeNotice({ neutral, consent, all }: TrackingModeNoticeProps) {
    // `null` until the mode is read: the first paint stays the neutral SSR text.
    const mode = useTrackingMode();
    const text = mode === null ? neutral : mode === 'all' ? all : consent;
    return (
        <p
            data-testid="tracking-mode-notice"
            data-tracking-mode={mode ?? 'neutral'}
        >
            {text}
        </p>
    );
}
