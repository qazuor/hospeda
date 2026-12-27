/**
 * The names units get when the owner creates several at once: "Cabaña 1", "Cabaña 2" (HOS-55).
 *
 * @module services/accommodation-unit/unit-default-names
 */
import type { UnitNoun } from '@repo/schemas';

/**
 * Spanish singulars of the unit words. Loaded lazily and by subpath, like the other copy of this
 * package: a static import of `@repo/i18n` pulls every locale into the module graph.
 */
const loadNouns = async (): Promise<Readonly<Record<UnitNoun, { readonly singular: string }>>> => {
    const { default: copy } = await import('@repo/i18n/locales/es/accommodation-units.json', {
        with: { type: 'json' }
    });
    return copy.unit_noun;
};

/** The form in which the database compares names: no outer spaces and no case. */
const comparable = (name: string): string => name.trim().toLowerCase();

/** Input of {@link buildUnitNames}. */
export interface BuildUnitNamesInput {
    /** The word that goes before the number, in any case. */
    readonly word: string;
    readonly count: number;
    /** The names of every live unit of the LISTING: a name is unique per listing, not per group. */
    readonly takenNames: readonly string[];
}

/**
 * Builds the names with the first free numbers, so a gap left by a deleted unit is used again.
 *
 * @param input - {@link BuildUnitNamesInput}
 * @returns `count` different names, none of them taken
 */
export function buildUnitNames({
    word,
    count,
    takenNames
}: BuildUnitNamesInput): readonly string[] {
    const taken = new Set(takenNames.map(comparable));
    const label = `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
    const names: string[] = [];
    for (let number = 1; names.length < count; number += 1) {
        const name = `${label} ${number}`;
        if (!taken.has(comparable(name))) names.push(name);
    }
    return names;
}

/**
 * Names new units with the word the owner chose for the listing.
 *
 * The name is stored data that only the owner sees and can change, so it is written in Spanish,
 * the default language, and not in the one of the request.
 *
 * @param input.unitNoun - The word of the listing
 * @param input.count - How many units are created
 * @param input.takenNames - The names of every live unit of the listing
 * @returns The names, in order
 */
export async function resolveNextUnitNames({
    unitNoun,
    count,
    takenNames
}: Omit<BuildUnitNamesInput, 'word'> & { readonly unitNoun: UnitNoun }): Promise<
    readonly string[]
> {
    const nouns = await loadNouns();
    return buildUnitNames({ word: nouns[unitNoun].singular, count, takenNames });
}
