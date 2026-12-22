/**
 * @fileoverview The single trial length the plan index may advertise for publishing (HOS-3088).
 *
 * The meta description of `/suscriptores/planes/` says "Para publicar, empezás con N días de
 * prueba gratis". That sentence covers the three publishing audiences at once, so it is true
 * only when all three advertise a trial and all three trials are the same length. Anything
 * else (a failed fetch, an audience without a trial, two different lengths) resolves to
 * `null` and the page falls back to a description that states no trial at all. The number is
 * read from the catalogue like the card trial lines, never written in a locale file (HOS-525).
 */
import type { AudienceCardId, AudienceTrialDays } from './audience-plans';

/** The audiences that publish a listing; the tourist audience is not one of them. */
export const PUBLISHING_AUDIENCES: readonly AudienceCardId[] = [
    'host',
    'venue',
    'experience'
] as const;

/**
 * Resolve the trial length shared by every publishing audience.
 *
 * @param input.trialDays - Trial days per audience card, `null` where none may be advertised.
 * @returns `{ days }` when every publishing audience advertises the same trial, else `{ days: null }`.
 */
export function resolvePublishingTrialDays({
    trialDays
}: {
    readonly trialDays: AudienceTrialDays;
}): { readonly days: number | null } {
    const lengths = PUBLISHING_AUDIENCES.map((id) => trialDays[id]);
    const [first] = lengths;
    if (first === null || first === undefined || first <= 0) return { days: null };
    return { days: lengths.every((days) => days === first) ? first : null };
}
