/**
 * @file tracking-mode.ts
 * @description The ONE place that decides whether Umami may measure this
 * visitor (HOS-3216, `.specs/HOS-3216-tracking-mode-switch`).
 *
 * The platform has a switch, `analytics.trackingMode`, with two values:
 * - `consent` (default): only visitors who accepted the `analytics` cookie
 *   category are measured (HOS-2681);
 * - `all`: every visitor is measured, accepted or not. There is no opt-out.
 *
 * The page HTML is session-blind and edge-cached, so the mode cannot be baked
 * into it: this module reads it at runtime from
 * `GET /api/v1/public/tracking-mode`, from the browser only. No SSR page may
 * import it (`analytics-permission.guard.test.ts`).
 *
 * {@link isAnalyticsAllowed} is the single synchronous decision used by the
 * loader, the pageview, the event/identify client and the identity gate. The
 * session recorder (`umami-recorder.ts`) deliberately does NOT use it: it
 * reads the consent directly and needs it in BOTH modes.
 *
 * ## Fail closed
 *
 * The in-memory mode starts as `consent`, and any failure to read it (non-200,
 * body that is not exactly `{ mode }`, network error, timeout) resolves
 * `consent`. There is no "unknown" state, so a bug that leaves the mode
 * unread can only under-measure, never over-measure.
 *
 * ## Freshness
 *
 * A read is reused for {@link TRACKING_MODE_TTL_MS}; the next call to
 * {@link ensureTrackingModeLoaded} after that (made on `astro:page-load` by the
 * pageview) reads it again, so a document left open for hours is not stuck in
 * `all`. {@link TRACKING_MODE_CHANGED_EVENT} fires only when the mode changes.
 */

import { PublicTrackingModeResponseSchema, type TrackingMode } from '@repo/schemas';
import { getConsent } from '@/lib/cookie-consent';
import { getApiUrl } from '@/lib/env';
import { webLogger } from '@/lib/logger';

/** Path of the public tracking mode endpoint. */
export const TRACKING_MODE_ENDPOINT_PATH = '/api/v1/public/tracking-mode';

/** Time limit for the mode request; past it the mode is `consent`. */
export const TRACKING_MODE_TIMEOUT_MS = 2000;

/** How long a read is reused before the next page load reads it again. */
export const TRACKING_MODE_TTL_MS = 120_000;

/** `window` event dispatched when the effective mode changes. `detail` is `{ mode }`. */
export const TRACKING_MODE_CHANGED_EVENT = 'analytics-tracking-mode:changed';

/** Input of {@link loadTrackingMode}. */
export interface LoadTrackingModeInput {
    /** Injected fetch (tests). Defaults to the global `fetch`. */
    readonly fetchImpl?: typeof fetch;
    /** Request timeout in ms. Defaults to {@link TRACKING_MODE_TIMEOUT_MS}. */
    readonly timeoutMs?: number;
}

/** Effective mode of this document. Starts closed. */
let currentMode: TrackingMode = 'consent';
/** `Date.now()` of the last settled read, `null` before the first. */
let loadedAt: number | null = null;
/** The read in flight, shared by every caller. */
let inflight: Promise<TrackingMode> | null = null;

/**
 * The api answers inside its standard `{ success, data }` envelope; `data`
 * must be exactly `{ mode: 'consent' | 'all' }`.
 */
function parseModeEnvelope(body: unknown): TrackingMode | null {
    if (typeof body !== 'object' || body === null) return null;
    if (Reflect.get(body, 'success') !== true) return null;
    const parsed = PublicTrackingModeResponseSchema.safeParse(Reflect.get(body, 'data'));
    return parsed.success ? parsed.data.mode : null;
}

/**
 * Reads the mode from the api. Never throws: every failure (non-200, bad
 * body, network error, timeout) resolves `'consent'`. Does NOT touch the
 * module state, see {@link ensureTrackingModeLoaded} for that.
 *
 * @param input - Optional fetch and timeout injections.
 * @returns The mode the api answered, or `'consent'`.
 */
export async function loadTrackingMode(input: LoadTrackingModeInput = {}): Promise<TrackingMode> {
    const fetchImpl = input.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? TRACKING_MODE_TIMEOUT_MS);
    try {
        const response = await fetchImpl(`${getApiUrl()}${TRACKING_MODE_ENDPOINT_PATH}`, {
            method: 'GET',
            credentials: 'omit',
            signal: controller.signal
        });
        if (response.status !== 200) {
            webLogger.debug('[tracking-mode] endpoint answered', response.status);
            return 'consent';
        }
        const mode = parseModeEnvelope(await response.json());
        if (mode === null) {
            webLogger.debug('[tracking-mode] body is not { mode }');
            return 'consent';
        }
        return mode;
    } catch (cause) {
        webLogger.debug('[tracking-mode] endpoint unavailable', cause);
        return 'consent';
    } finally {
        clearTimeout(timer);
    }
}

/** Stores the mode and announces it when it changed. */
function applyMode(mode: TrackingMode): void {
    if (mode === currentMode) return;
    currentMode = mode;
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent(TRACKING_MODE_CHANGED_EVENT, { detail: { mode } }));
}

/**
 * Makes sure the mode of this document is read and fresh, and resolves it.
 * Concurrent callers share one request; a read is reused for
 * {@link TRACKING_MODE_TTL_MS}. Never throws, and resolves `'consent'` on the
 * server.
 *
 * @param input - Optional fetch and timeout injections (tests).
 * @returns The effective mode once the read settled.
 */
export async function ensureTrackingModeLoaded(
    input: LoadTrackingModeInput = {}
): Promise<TrackingMode> {
    if (typeof window === 'undefined') return 'consent';
    if (inflight) return inflight;
    if (loadedAt !== null && Date.now() - loadedAt < TRACKING_MODE_TTL_MS) return currentMode;
    const read = (async (): Promise<TrackingMode> => {
        try {
            applyMode(await loadTrackingMode(input));
        } finally {
            loadedAt = Date.now();
            inflight = null;
        }
        return currentMode;
    })();
    inflight = read;
    return read;
}

/**
 * A document left open for hours never navigates, so the TTL refresh made on
 * `astro:page-load` never runs and an admin switch `all` -> `consent` would not
 * take effect. Re-reading when the tab becomes visible again (respecting the
 * TTL) closes that gap. Registered once, when the module loads in a browser.
 */
function refreshWhenVisible(): void {
    if (document.visibilityState === 'visible') void ensureTrackingModeLoaded();
}

if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', refreshWhenVisible);
}

/**
 * The effective mode right now, synchronously. `'consent'` until the first
 * successful read.
 *
 * @returns The current mode.
 */
export function getTrackingMode(): TrackingMode {
    return currentMode;
}

/**
 * Whether the visitor themselves granted the `analytics` cookie category,
 * regardless of the mode. Only for callers that must skip the mode read (the
 * pageview does not wait for the mode when the visitor consented). Never use
 * it to decide whether to measure: that is {@link isAnalyticsAllowed}.
 *
 * @returns `true` when the stored consent has `analytics: true`.
 */
export function hasOwnAnalyticsConsent(): boolean {
    return getConsent()?.analytics === true;
}

/**
 * THE decision: may Umami measure this visitor? True with `analytics` consent
 * or when the mode is `all`. Synchronous, so every caller can use it in a
 * gate. The session recorder must NOT use it (it always needs consent).
 *
 * @returns Whether Umami may load, count pageviews, send events and identify.
 */
export function isAnalyticsAllowed(): boolean {
    return hasOwnAnalyticsConsent() || currentMode === 'all';
}

/**
 * TEST-ONLY: forgets the read, so each test starts as a fresh document with
 * the closed default. Never called in production.
 *
 * @param input - Optionally the mode to start from (tests of `all`).
 */
export function resetTrackingModeForTests(input: { readonly mode?: TrackingMode } = {}): void {
    currentMode = input.mode ?? 'consent';
    loadedAt = input.mode === undefined ? null : Date.now();
    inflight = null;
}
