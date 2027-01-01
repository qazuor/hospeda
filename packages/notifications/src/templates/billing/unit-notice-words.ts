/**
 * Shared wording of the unit notices (HOS-55). The sentences never give the noun a gender: the
 * owner's word can be "cabaña" or "departamento", and only the word itself changes.
 *
 * @module templates/billing/unit-notice-words
 */

/** The word the owner chose for their units. */
export interface UnitNoticeNoun {
    readonly singular: string;
    readonly plural: string;
}

/** The word that fits any unit, for an owner whose listings use different ones. */
export const GENERIC_UNIT_NOUN: UnitNoticeNoun = { singular: 'unidad', plural: 'unidades' };

/** How many names one list of a notice shows before it only counts the rest. */
export const UNIT_NAMES_SHOWN = 20;

/** The word every listing shares, or {@link GENERIC_UNIT_NOUN} when they differ. */
export function resolveSharedNoun(input: {
    readonly nouns: readonly UnitNoticeNoun[];
}): UnitNoticeNoun {
    const [first, ...rest] = input.nouns;
    return first && rest.every(({ plural }) => plural === first.plural) ? first : GENERIC_UNIT_NOUN;
}

/** `1 cabaña`, `2 cabañas`. */
export function countUnits(input: {
    readonly count: number;
    readonly noun: UnitNoticeNoun;
}): string {
    const { count, noun } = input;
    return `${count} ${count === 1 ? noun.singular : noun.plural}`;
}

/** Joins names, up to {@link UNIT_NAMES_SHOWN}, and counts the rest: `A, B y 34 más`. */
export function joinUnitNames(input: { readonly names: readonly string[] }): string {
    const { names } = input;
    const hidden = names.length - UNIT_NAMES_SHOWN;
    if (hidden > 0) return `${names.slice(0, UNIT_NAMES_SHOWN).join(', ')} y ${hidden} más`;
    return names.join(', ');
}
