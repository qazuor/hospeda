/**
 * What the form of a new accommodation does with its category (HOS-55, U13.4). Pure: no React, no
 * network.
 */
import {
    ACCOMMODATION_TYPES_BY_FAMILY,
    type AccommodationFamily,
    type AccommodationTypeEnum,
    type UnitNoun
} from '@repo/schemas';

/** The words each category can use for its units, in the order they are offered. */
export const UNIT_NOUNS_BY_FAMILY: Readonly<Record<AccommodationFamily, readonly UnitNoun[]>> = {
    SINGLE: [],
    COMPLEX: ['CABIN', 'APARTMENT', 'BUNGALOW', 'HOUSE'],
    HOTEL: ['ROOM']
};

/** The values of the form. */
type FormValues = Readonly<Record<string, unknown>>;

/** Reads the category of the form. Anything else is a common listing. */
export function readFormFamily(values: FormValues): AccommodationFamily {
    return values.family === 'COMPLEX' || values.family === 'HOTEL' ? values.family : 'SINGLE';
}

/**
 * The classes a category can have, or `null` for all of them. An owner without the function keeps
 * creating common listings of any class, as always.
 *
 * @param input.family - The category
 * @param input.isAvailable - Whether the owner has the function
 */
export function getFamilyTypes({
    family,
    isAvailable
}: {
    readonly family: AccommodationFamily;
    readonly isAvailable: boolean;
}): readonly AccommodationTypeEnum[] | null {
    if (family === 'SINGLE' && !isAvailable) return null;
    return ACCOMMODATION_TYPES_BY_FAMILY[family];
}

/**
 * Drops what the chosen owner and category do not allow, so nothing that is not offered stays
 * chosen.
 *
 * @param input.values - The values of the form
 * @param input.availableOwnerId - The owner known to have the function, or `null`
 * @returns The same object when there is nothing to drop
 */
export function reconcileFamilyValues({
    values,
    availableOwnerId
}: {
    readonly values: Record<string, unknown>;
    readonly availableOwnerId: string | null;
}): Record<string, unknown> {
    const isAvailable = availableOwnerId !== null && values.ownerId === availableOwnerId;
    const chosen = readFormFamily(values);
    const family = isAvailable ? chosen : 'SINGLE';
    const changes: Record<string, unknown> = {};
    if (family !== chosen) changes.family = family;

    const nouns = UNIT_NOUNS_BY_FAMILY[family];
    const noun = nouns.find((one) => one === values.unitNoun);
    // With only one word there is nothing to choose.
    const nextNoun = noun ?? (nouns.length === 1 ? nouns[0] : undefined);
    if (nextNoun !== values.unitNoun) changes.unitNoun = nextNoun;

    const types = getFamilyTypes({ family, isAvailable });
    if (types && values.type && !types.some((type) => type === values.type)) {
        changes.type = undefined;
    }
    return Object.keys(changes).length > 0 ? { ...values, ...changes } : values;
}

/**
 * Shapes the body of the creation. A common listing sends exactly what it always did: without the
 * category and without a word for its units.
 *
 * @param values - The values of the form
 */
export function toFamilyPayload(values: Record<string, unknown>): Record<string, unknown> {
    if (readFormFamily(values) !== 'SINGLE') return values;
    const { family: _family, unitNoun: _unitNoun, ...body } = values;
    return body;
}
