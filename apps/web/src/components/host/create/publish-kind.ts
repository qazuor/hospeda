/**
 * @file publish-kind.ts
 * @description What an owner can publish (HOS-55) and how each choice becomes
 * the draft that `POST /host-onboarding/start` creates. Pure: no React, no network.
 */

import {
    ACCOMMODATION_TYPES_BY_FAMILY,
    type AccommodationFamily,
    AccommodationTypeEnum,
    type UnitNoun
} from '@repo/schemas';
import type { SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';

/** The families that hold units: a complex or a hotel. */
export type UnitFamily = Exclude<AccommodationFamily, 'SINGLE'>;

/** The words a complex can call its units, in the order they are offered. */
export const COMPLEX_UNIT_NOUNS = ['CABIN', 'APARTMENT', 'BUNGALOW', 'HOUSE'] as const;

/** One member of {@link COMPLEX_UNIT_NOUNS}. */
export type ComplexUnitNoun = (typeof COMPLEX_UNIT_NOUNS)[number];

/** The classes published as a hotel. A common listing does not offer them. */
export const HOTEL_TYPES = ACCOMMODATION_TYPES_BY_FAMILY.HOTEL;

/** The class stored for each kind of complex. A bungalow is stored as a cabin. */
const TYPE_BY_UNIT_NOUN: Readonly<Record<ComplexUnitNoun, AccommodationTypeEnum>> = {
    CABIN: AccommodationTypeEnum.CABIN,
    BUNGALOW: AccommodationTypeEnum.CABIN,
    APARTMENT: AccommodationTypeEnum.APARTMENT,
    HOUSE: AccommodationTypeEnum.HOUSE
};

/** What the owner wrote in the form of a complex or hotel. */
export interface UnitListingFields {
    readonly family: UnitFamily;
    /** What a complex rents out; ignored in a hotel. */
    readonly complexNoun: ComplexUnitNoun | undefined;
    /** What the hotel is; ignored in a complex. */
    readonly hotelType: AccommodationTypeEnum | undefined;
    readonly name: string;
    readonly summary: string;
    readonly destinationId: string;
    /** The count as typed. */
    readonly unitCount: string;
}

/**
 * Builds the draft of a complex or hotel. Fields left empty stay invalid, so
 * the schema reports them.
 *
 * @param fields - See {@link UnitListingFields}
 * @returns The unvalidated body of `POST /host-onboarding/start`
 */
export function buildUnitListingDraft(fields: UnitListingFields): Record<string, unknown> {
    const { family, complexNoun, hotelType } = fields;
    const count = fields.unitCount.trim();
    return {
        family,
        ...resolveUnitClass({ family, complexNoun, hotelType }),
        // The API takes a draft without the count; the form asks for it. NaN fails the schema.
        plannedUnitCount: count === '' ? Number.NaN : Number(count),
        name: fields.name.trim(),
        summary: fields.summary.trim(),
        destinationId: fields.destinationId
    };
}

/**
 * The class and the word a complex or hotel is stored with.
 *
 * @param input - What was answered. The other family's answer is ignored
 * @returns `type` and `unitNoun`, `undefined` where the answer is missing
 */
export function resolveUnitClass({
    family,
    complexNoun,
    hotelType
}: Pick<UnitListingFields, 'family' | 'complexNoun' | 'hotelType'>): {
    readonly type: AccommodationTypeEnum | undefined;
    readonly unitNoun: UnitNoun | undefined;
} {
    if (family === 'HOTEL') return { type: hotelType, unitNoun: 'ROOM' };
    return {
        type: complexNoun === undefined ? undefined : TYPE_BY_UNIT_NOUN[complexNoun],
        unitNoun: complexNoun
    };
}

/** What the owner answered when changing what a draft is. */
export interface FamilyChangeFields
    extends Pick<UnitListingFields, 'complexNoun' | 'hotelType' | 'unitCount'> {
    readonly family: AccommodationFamily;
    /** The class of a common listing; ignored in a complex or hotel. */
    readonly singleType: string | undefined;
    /** Whether the listing has units today: then an empty count keeps the saved one. */
    readonly keepsCount: boolean;
}

/**
 * Builds the body of `PUT /family`, not yet validated.
 *
 * A common listing takes no word nor count. Missing answers stay `undefined`, so
 * the schema reports them.
 *
 * @param fields - What was answered
 * @returns The payload for `AccommodationFamilyHttpBodySchema`
 */
export function buildFamilyChange(fields: FamilyChangeFields): Record<string, unknown> {
    const { family, singleType, complexNoun, hotelType, keepsCount } = fields;
    if (family === 'SINGLE') return { family, type: singleType };
    const count = fields.unitCount.trim();
    return {
        family,
        ...resolveUnitClass({ family, complexNoun, hotelType }),
        ...(count === '' && keepsCount
            ? {}
            : { plannedUnitCount: count === '' ? Number.NaN : Number(count) })
    };
}

/** A complex or hotel draft that was just created. */
export interface CreatedUnitDraft {
    readonly accommodationId: string;
    readonly family: UnitFamily;
    readonly type: string;
    readonly name: string;
    readonly unitNoun: UnitNoun;
}

/**
 * Where the owner goes to load the units of a new draft.
 *
 * It opens the unit list of the listing's editor.
 *
 * @param input.locale - Active UI locale
 * @param input.accommodationId - The draft
 * @returns The URL
 */
export function buildUnitsEditorUrl({
    locale,
    accommodationId
}: {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
}): string {
    return buildUrl({ locale, path: `mi-cuenta/propiedades/${accommodationId}/editar/unidades` });
}
