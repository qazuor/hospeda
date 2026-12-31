/**
 * @file unit-words.ts
 * @description The owner's word for the units, from the keys the page ships to the browser
 * (HOS-55). The full catalog behind `unitNounWord` stays out of the island.
 */

import type { UnitNoun } from '@repo/schemas';
import type { TranslationFn } from '@/lib/i18n';

/** The word for the units, with the gender its sentences agree with. */
export interface UnitWords {
    readonly noun: string;
    readonly nouns: string;
    readonly gender: 'feminine' | 'masculine';
}

/**
 * Reads the word for the units.
 *
 * @param input.unitNoun - The word the owner chose
 * @param input.t - Translations of the page
 */
export function readUnitWords({
    unitNoun,
    t
}: {
    readonly unitNoun: UnitNoun;
    readonly t: TranslationFn;
}): UnitWords {
    const root = `accommodation-units.unit_noun.${unitNoun}`;
    return {
        noun: t(`${root}.singular`),
        nouns: t(`${root}.plural`),
        gender: t(`${root}.gender`) === 'masculine' ? 'masculine' : 'feminine'
    };
}
