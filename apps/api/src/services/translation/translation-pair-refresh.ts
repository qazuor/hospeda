/**
 * Which `(field, locale)` pairs a gap-filling translation run must translate
 * (HOS-3199).
 *
 * The admin batch fills gaps (`onlyMissing`). Before HOS-3199 a gap was only an
 * EMPTY value, so an AI translation stayed forever on the Spanish it was first
 * written for: the `sourceHash` was recorded but never read. A pair is now
 * also a gap when it is a STALE machine translation: its meta says
 * `autoTranslated: true` and either carries a `sourceHash` that differs from
 * the hash of the current Spanish source, or carries no `sourceHash` at all.
 *
 * The hashless case (HOS-3202) is an AI translation written before HOS-2658
 * started recording the hash (prod, 2026-12-22: 57 pairs, all
 * `{ autoTranslated: true, translatedAt, provider, model }`). Nothing says
 * which Spanish it was written for, so it is refreshed ONCE: the refresh goes
 * through `writeTranslationPairs`, which records the hash, and from then on
 * the pair follows the normal hash comparison.
 *
 * Two kinds of pair are never touched, whatever their value:
 * - a MANUAL pair (`autoTranslated: false`), empty ones included, with or
 *   without a `sourceHash`: an editor who deliberately cleared a value must
 *   not see a batch refill it;
 * - a pair with a value and NO meta, or meta whose `autoTranslated` is not
 *   exactly `true`: nothing says who wrote it, so it is treated as
 *   hand-written. Values written by the SeoEditor before HOS-3199 are exactly
 *   this case.
 *
 * @module services/translation/translation-pair-refresh
 */

import type { TranslationMeta } from '@repo/schemas';

/** The stored meta of ONE pair (`translationMeta[field][locale]`). */
export type TranslationPairMeta = TranslationMeta[string][string];

/**
 * Whether a pair is a machine translation of a Spanish source that changed.
 *
 * @param input.pairMeta - The pair's stored meta, if any.
 * @param input.currentSourceHash - Hash of the current Spanish source
 *   (`computeTranslationSourceHash`).
 * @returns `true` only for `autoTranslated: true` whose `sourceHash` is
 *   absent (or empty: written before HOS-2658, HOS-3202) or different from
 *   `currentSourceHash`. Always `false` for a MANUAL pair and for a pair
 *   without meta or with an unknown origin.
 */
export function isStaleMachinePair({
    pairMeta,
    currentSourceHash
}: {
    readonly pairMeta: TranslationPairMeta | null | undefined;
    readonly currentSourceHash: string;
}): boolean {
    if (pairMeta?.autoTranslated !== true) return false;
    const stored = pairMeta.sourceHash;
    // HOS-3202: a machine pair without a hash predates HOS-2658, so it is stale.
    if (typeof stored !== 'string' || stored === '') return true;
    return stored !== currentSourceHash;
}

/**
 * Whether a gap-filling run must translate a pair.
 *
 * @param input.value - The pair's current translated value (`''` when absent).
 * @param input.pairMeta - The pair's stored meta, if any.
 * @param input.currentSourceHash - Hash of the current Spanish source.
 * @param input.refreshStale - When `true`, a stale machine pair counts as a
 *   gap (the batch). When `false`, only an empty pair does (the legacy
 *   `onlyMissing` behaviour of the single-entity routes).
 * @returns `false` for any MANUAL pair; `true` for an empty pair; otherwise
 *   `true` only when `refreshStale` and the pair is a stale machine pair.
 */
export function shouldTranslatePair({
    value,
    pairMeta,
    currentSourceHash,
    refreshStale
}: {
    readonly value: string | null | undefined;
    readonly pairMeta: TranslationPairMeta | null | undefined;
    readonly currentSourceHash: string;
    readonly refreshStale: boolean;
}): boolean {
    if (pairMeta?.autoTranslated === false) return false;
    if (!value?.trim()) return true;
    return refreshStale && isStaleMachinePair({ pairMeta, currentSourceHash });
}
