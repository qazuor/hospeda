/**
 * Builds the label for a set of units in the owner's chosen word, in the
 * viewer's language (HOS-55).
 *
 * One function is the single source of "1 cabin", "12 cabins", "0 cabins",
 * "all the cabins" and "all the apartments" — the last one changes with
 * grammatical gender in Spanish and Portuguese. Every screen that shows units
 * goes through here so the word and the number can never drift apart.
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

/** Grammatical gender of a unit noun, used to agree the whole-listing article. */
export type UnitNounGender = 'feminine' | 'masculine';

/**
 * The word for a unit without any number, in the viewer's language: its
 * singular ("cabaña"), plural ("cabañas") and gender. Screens that need the
 * bare word — "Cabañas" as a section title, "por cabaña" as a rate — use this
 * instead of re-reading the namespace themselves.
 */
export interface UnitNounWord {
    readonly singular: string;
    readonly plural: string;
    readonly gender: UnitNounGender;
}

/** Replaces `{{name}}` placeholders with their values; unknown ones stay put. */
function interpolate(text: string, values: Record<string, unknown>): string {
    return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) =>
        name in values ? String(values[name]) : match
    );
}

/** The flattened translation dictionary for a locale, falling back to Spanish. */
function dictionaryFor(locale: Locale): Record<string, string> {
    return (webTrans[locale] ?? webTrans[defaultLocale]) as Record<string, string>;
}

/**
 * The word for a unit noun in the viewer's language, without a number.
 *
 * @param input.noun - The unit word chosen by the owner.
 * @param input.locale - The viewer's language; unknown locales fall back to Spanish.
 * @returns The singular, plural and grammatical gender for that noun.
 */
export function unitNounWord(input: {
    readonly noun: UnitNoun;
    readonly locale: Locale;
}): UnitNounWord {
    const dictionary = dictionaryFor(input.locale);
    const prefix = `accommodation-units.unit_noun.${input.noun}`;
    const gender = dictionary[`${prefix}.gender`] ?? 'feminine';
    return {
        singular: dictionary[`${prefix}.singular`] ?? '',
        plural: dictionary[`${prefix}.plural`] ?? '',
        gender: gender === 'masculine' ? 'masculine' : 'feminine'
    };
}

/**
 * Renders a unit label with number and gender agreement.
 *
 * `count` `'all'` returns the whole-listing phrase ("todas las cabañas",
 * "all the cabins"); `count` `0` returns the plural with the number ("0
 * cabañas"); `1` returns the singular; anything else returns the plural.
 *
 * @param input.noun - The unit word chosen by the owner.
 * @param input.count - How many units, or `'all'` for the whole-listing phrase.
 * @param input.locale - The viewer's language; unknown locales fall back to Spanish.
 * @returns The localized label, e.g. "1 cabaña", "12 cabañas", "0 cabañas".
 */
export function unitNounLabel(input: {
    readonly noun: UnitNoun;
    readonly count: number | 'all';
    readonly locale: Locale;
}): string {
    const dictionary = dictionaryFor(input.locale);
    const { singular, plural, gender } = unitNounWord(input);

    if (input.count === 'all') {
        const template = dictionary[`accommodation-units.all.${gender}`] ?? '';
        return interpolate(template, { noun: plural });
    }

    const label = input.count === 1 ? singular : plural;
    return `${input.count} ${label}`;
}
