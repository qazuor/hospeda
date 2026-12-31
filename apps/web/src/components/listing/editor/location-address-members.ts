/**
 * @file location-address-members.ts
 * @description The postal-address inputs and address-search wiring that the
 * venue `ubicacion` page and the experience `punto-de-encuentro` page hand to
 * `ListingLocationSection` (HOS-2189, HOS-806).
 */

import type { AddressMember } from '@/components/account/editor-fields/ListingLocationSection';
import type { FieldErrors } from '@/lib/forms/field-errors';
import { createT, type SupportedLocale } from '@/lib/i18n';
import type { LocationValues } from './listing-edit-data';

/** One address input: its member, its i18n label, its cap and whether it is optional. */
const ADDRESS_FIELDS = [
    {
        key: 'street',
        label: 'account.editorFields.location.street',
        maxLength: 50,
        optional: false
    },
    {
        key: 'number',
        label: 'account.editorFields.location.number',
        maxLength: 10,
        optional: false
    },
    { key: 'floor', label: 'account.editorFields.location.floor', maxLength: 10, optional: true },
    {
        key: 'apartment',
        label: 'account.editorFields.location.apartment',
        maxLength: 10,
        optional: true
    }
] as const satisfies ReadonlyArray<{
    readonly key: keyof LocationValues;
    readonly label: string;
    readonly maxLength: number;
    readonly optional: boolean;
}>;

/**
 * Builds the address inputs of the shared location section.
 *
 * @param input.locale - UI locale.
 * @param input.location - Current address form state.
 * @param input.errors - Field errors keyed by Zod path (`location.street`).
 * @param input.onLocationChange - Merges a patch into the address state.
 * @param input.allOptional - Marks every input optional (experiences store an
 * address only if the owner wants one).
 * @returns The members, in display order.
 */
export function buildAddressMembers({
    locale,
    location,
    errors,
    onLocationChange,
    allOptional = false
}: {
    readonly locale: SupportedLocale;
    readonly location: LocationValues;
    readonly errors: FieldErrors;
    readonly onLocationChange: (patch: Partial<LocationValues>) => void;
    readonly allOptional?: boolean;
}): readonly AddressMember[] {
    const t = createT(locale);
    return ADDRESS_FIELDS.map((field) => ({
        name: `location.${field.key}`,
        label: t(field.label),
        value: location[field.key],
        onChange: (value: string) => onLocationChange({ [field.key]: value }),
        error: errors[`location.${field.key}`],
        maxLength: field.maxLength,
        optional: allOptional || field.optional
    }));
}

/**
 * Turns a found address into a state patch. Only the parts given are written:
 * `undefined` keeps what was typed (H-117), `''` empties the field (HOS-4567).
 *
 * @param input.found - Street and number to write.
 * @returns The patch; empty when neither part is given.
 */
export function buildFoundAddressPatch({
    found
}: {
    readonly found: { readonly street?: string; readonly number?: string };
}): Partial<LocationValues> {
    return {
        ...(found.street === undefined ? {} : { street: found.street }),
        ...(found.number === undefined ? {} : { number: found.number })
    };
}
