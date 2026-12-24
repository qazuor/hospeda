/**
 * @file umami-loader.ts
 * @description Loads the Umami tracker when measuring this visitor is allowed:
 * with the `analytics` consent (HOS-2681) or, when the platform tracking mode
 * is `all`, for every visitor (HOS-3216, see `tracking-mode.ts`).
 *
 * `UmamiScript.astro` renders an inert `<meta name="umami-config">` on every
 * page (no per-user data, so pages stay session-blind). This module reads it
 * on the client and:
 * - with consent, injects the tracker `<script>` at start-up for a returning
 *   visitor or on `CONSENT_CHANGED_EVENT` for one who just accepted in the
 *   banner (no reload), without waiting for the tracking mode;
 * - without consent, reads the tracking mode (`ensureTrackingModeLoaded`) and
 *   injects only when it is `all`. In `consent` mode nothing is injected, so
 *   Umami sends and loads nothing. Events fired meanwhile are dropped by the
 *   gates in `umami-client.ts` and `umami-pageview.ts`, never queued;
 * - follows `TRACKING_MODE_CHANGED_EVENT`: a change to `all` injects, a change
 *   to `consent` without consent sets Umami's `umami.disabled` flag;
 * - on a consent revoke, sets the `umami.disabled` localStorage flag ONLY when
 *   {@link isAnalyticsAllowed} is false afterwards (in `all` the measurement
 *   continues), and removes it again on a later grant. The flag is only a
 *   backstop that the Umami tracker is believed to honour (including for its
 *   `data-umami-event` click handlers); the real enforcement is the gates in
 *   `umami-client.ts` and `umami-pageview.ts`. The loaded script cannot be
 *   unloaded.
 *
 * The script carries `data-auto-pageview="false"`: pageviews come from
 * `umami-pageview.ts` (see there for why). It is injected into `<head>` and
 * tracked by a module flag, since the router drops it on the first soft navigation.
 */

import {
    ensureTrackingModeLoaded,
    hasOwnAnalyticsConsent,
    isAnalyticsAllowed,
    TRACKING_MODE_CHANGED_EVENT
} from '@/lib/analytics/tracking-mode';
import {
    installUmamiBeforeSend,
    UMAMI_BEFORE_SEND_GLOBAL
} from '@/lib/analytics/umami-before-send';
import { readUmamiConfig, setUmamiTrackerLoading } from '@/lib/analytics/umami-tracker';
import { CONSENT_CHANGED_EVENT } from '@/lib/cookie-consent';

/** `id` of the injected tracker script. */
export const UMAMI_TRACKER_SCRIPT_ID = 'umami-tracker';

/** localStorage key Umami's tracker reads to disable itself. */
export const UMAMI_DISABLED_STORAGE_KEY = 'umami.disabled';

let started = false;
/**
 * Whether this document already injected the tracker. A module flag, never a
 * DOM lookup: the router drops the injected `<script>` from `<head>` on the
 * first soft navigation (the server renders only the config meta), while the
 * loaded tracker keeps running.
 */
let injected = false;

function setTrackerDisabled(disabled: boolean): void {
    try {
        if (disabled) window.localStorage.setItem(UMAMI_DISABLED_STORAGE_KEY, '1');
        else window.localStorage.removeItem(UMAMI_DISABLED_STORAGE_KEY);
    } catch {
        // Storage can be blocked; the client gates still stop every send.
    }
}

/** Injects the tracker script once. Only called when {@link isAnalyticsAllowed}. */
function injectTracker(): void {
    if (injected || document.getElementById(UMAMI_TRACKER_SCRIPT_ID)) return;
    const config = readUmamiConfig();
    if (!config) return;
    const script = document.createElement('script');
    script.id = UMAMI_TRACKER_SCRIPT_ID;
    script.src = config.scriptUrl;
    script.defer = true;
    script.setAttribute('data-website-id', config.websiteId);
    script.setAttribute('data-auto-pageview', 'false');
    // Every request the tracker makes passes through the URL sanitizer (HOS-3216).
    installUmamiBeforeSend();
    script.setAttribute('data-before-send', UMAMI_BEFORE_SEND_GLOBAL);
    // While it downloads, waits for the tracker keep going past their usual budget.
    const settled = (): void => setUmamiTrackerLoading(false);
    script.addEventListener('load', settled);
    script.addEventListener('error', settled);
    setUmamiTrackerLoading(true);
    injected = true;
    document.head.appendChild(script);
}

function onConsentChanged(event: Event): void {
    const detail = (event as CustomEvent<{ analytics?: boolean }>).detail;
    if (detail?.analytics === true) {
        setTrackerDisabled(false);
        injectTracker();
        return;
    }
    // Revoked (or declined): only a document that loaded the tracker needs the
    // flag, and in `all` the measurement goes on, so it must stay clear.
    if (injected && !isAnalyticsAllowed()) setTrackerDisabled(true);
}

/** The tracking mode changed: start measuring on `all`, stop (flag) on `consent`. */
function onTrackingModeChanged(): void {
    if (isAnalyticsAllowed()) {
        setTrackerDisabled(false);
        injectTracker();
        return;
    }
    if (injected) setTrackerDisabled(true);
}

/** Result of {@link startUmamiLoader}. */
export interface StartUmamiLoaderResult {
    /** Removes the listener and forgets the start (tests). */
    readonly stop: () => void;
}

/**
 * Wires the tracker load (consent, or the `all` tracking mode). Idempotent; a no-op on the server and
 * on pages without the Umami config. Called from the bundled script in
 * `UmamiScript.astro`, which the router never re-runs on a swap.
 *
 * @returns A handle whose `stop` undoes the wiring (tests).
 */
export function startUmamiLoader(): StartUmamiLoaderResult {
    const noop: StartUmamiLoaderResult = { stop: () => undefined };
    if (started || typeof window === 'undefined') return noop;
    if (!readUmamiConfig()) return noop;
    started = true;
    window.addEventListener(CONSENT_CHANGED_EVENT, onConsentChanged);
    window.addEventListener(TRACKING_MODE_CHANGED_EVENT, onTrackingModeChanged);
    if (hasOwnAnalyticsConsent()) {
        setTrackerDisabled(false);
        injectTracker();
    } else {
        // No consent: the tracking mode decides. `consent` leaves it unloaded.
        void ensureTrackingModeLoaded().then(() => {
            if (started && isAnalyticsAllowed()) {
                setTrackerDisabled(false);
                injectTracker();
            }
        });
    }
    return {
        stop: () => {
            window.removeEventListener(CONSENT_CHANGED_EVENT, onConsentChanged);
            window.removeEventListener(TRACKING_MODE_CHANGED_EVENT, onTrackingModeChanged);
            started = false;
            injected = false;
            setUmamiTrackerLoading(false);
        }
    };
}
