/**
 * Builds the label for a set of units in the owner's chosen word, in the
 * viewer's language (HOS-55).
 *
 * One function is the single source of "1 cabin", "12 cabins", "all the
 * cabins" and "all the apartments" — the last one changes with grammatical
 * gender in Spanish and Portuguese. Every screen that shows units goes through
 * here so the word and the number can never drift apart.
 *
 * The table lives in the `accommodation-units` namespace, keyed by `unit_noun`:
 * `singular`, `plural` and `gender`. English has no grammatical gender, so its
 * `all` templates are identical for both genders and the per-noun gender value
 * is only metadata that keeps the namespace shape uniform across locales.
 *
 * @module unit-noun-label
 */
import type { Locale } from './config.shared';
import { defaultLocale, webTrans } from './config.shared';

/** The word the owner picks to call their units. Mirrors `UNIT_NOUNS` in `@repo/schemas`. */
export type UnitNoun = 'CABIN' | 'APARTMENT' | 'BUNGALOW' | 'HOUSE' | 'ROOM';

/** Replaces `{{name}}` placeholders with their values; unknown ones stay put. */
function interpolate(text: string, values: Record<string, unknown>): string {
    return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) =>
        name in values ? String(values[name]) : match
    );
}

/**
 * Renders a unit label with number and gender agreement.
 *
 * `count` 0 means "all units" and returns the whole-listing phrase ("todas las
 * cabañas", "all the cabins"); `count` 1 returns the singular; anything else
 * returns the plural.
 *
 * @param input.noun - The unit word chosen by the owner.
 * @param input.count - How many units, or `0` for "all".
 * @param input.locale - The viewer's language; unknown locales fall back to Spanish.
 * @returns The localized label, e.g. "1 cabaña", "12 cabañas", "todos los departamentos".
 */
export function unitNounLabel(input: {
    readonly noun: UnitNoun;
    readonly count: number;
    readonly locale: Locale;
}): string {
    const dictionary = (webTrans[input.locale] ?? webTrans[defaultLocale]) as Record<
        string,
        string
    >;
    const singular = dictionary[`accommodation-units.unit_noun.${input.noun}.singular`] ?? '';
    const plural = dictionary[`accommodation-units.unit_noun.${input.noun}.plural`] ?? '';

    if (input.count === 0) {
        const gender = dictionary[`accommodation-units.unit_noun.${input.noun}.gender`] ?? '';
        const template = dictionary[`accommodation-units.all.${gender}`] ?? '';
        return interpolate(template, { noun: plural });
    }

    const label = input.count === 1 ? singular : plural;
    return `${input.count} ${label}`;
}
