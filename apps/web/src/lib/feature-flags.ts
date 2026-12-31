/**
 * @file feature-flags.ts
 * @description Asks the API, from the browser, whether a feature is on.
 *
 * Pages are cached at the edge and shared by everybody, so no page or layout may
 * read a flag: only the browser asks, at the moment the feature is used.
 *
 * It fetches on its own instead of through `apiClient`: its first consumer is an
 * island of every page, and that client weighs far more than this question.
 */

import { getFeatureFlagDefinition, type KnownFeatureFlagKey } from '@repo/schemas';
import { getApiUrl } from '@/lib/env';

/** How long an attempt waits for the API before it uses the declared value. */
const FLAG_TIMEOUT_MS = 2_000;

/** Every flag by key; `null` when the API could not be read. */
type FlagsAnswer = Readonly<Record<string, unknown>> | null;

let inFlight: Promise<FlagsAnswer> | null = null;

async function fetchFlags(): Promise<FlagsAnswer> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FLAG_TIMEOUT_MS);
    try {
        const response = await fetch(`${getApiUrl().replace(/\/$/, '')}/api/v1/public/flags/me`, {
            headers: { Accept: 'application/json' },
            signal: controller.signal
        });
        if (!response.ok) return null;
        const body = (await response.json()) as { readonly data?: FlagsAnswer } | null;
        return body?.data ?? null;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

/** Shares the request between simultaneous attempts and forgets it once answered. */
function requestFlags(): Promise<FlagsAnswer> {
    inFlight ??= fetchFlags().finally(() => {
        inFlight = null;
    });
    return inFlight;
}

/**
 * Tells whether a feature is on right now. Never throws.
 *
 * Every call asks again: an island can live for the whole visit
 * (`transition:persist`), so a remembered answer would outlive a cut or a
 * reactivation. When the API fails, answers something else or takes more than two
 * seconds, the value declared in the code decides.
 *
 * The request carries no session, which is enough for `global` flags. A flag with
 * `audience` scope would need it to honour its per-user overrides.
 *
 * @param input.key - A flag declared in the code registry.
 * @returns `true` when the feature is on.
 *
 * @example
 * ```ts
 * if (await isFeatureEnabled({ key: 'feedback-widget' })) open();
 * ```
 */
export async function isFeatureEnabled({
    key
}: {
    readonly key: KnownFeatureFlagKey;
}): Promise<boolean> {
    const value = (await requestFlags())?.[key];
    return typeof value === 'boolean'
        ? value
        : (getFeatureFlagDefinition({ key })?.defaultValue ?? false);
}
