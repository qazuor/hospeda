/**
 * @file opening-fields.ts
 * @description What the booking fields of the contact panel of a complex or hotel (HOS-55) hold
 * when it opens: what the page says, and what the visitor typed by hand.
 */

import type { PageUnitSearch } from '@/lib/units/page-unit-search';
import type { FieldValues } from './ListingContactFields';

/** Which fields, and whether the units, the visitor set instead of bringing them from the page. */
export type TypedFields = Readonly<Record<keyof FieldValues | 'units', boolean>>;

/** Nothing typed yet. */
export const NOTHING_TYPED: TypedFields = {
    checkIn: false,
    checkOut: false,
    guests: false,
    units: false
};

/**
 * Marks the fields that changed by hand.
 *
 * @param input.typed - The ones typed before.
 * @param input.values - What the form had.
 * @param input.next - What it has now.
 * @param input.nextChoice - What the visitor has just picked to ask about, if that is the change.
 */
export function markTypedFields({
    typed,
    values,
    next,
    nextChoice
}: {
    readonly typed: TypedFields;
    readonly values: FieldValues;
    readonly next: FieldValues;
    readonly nextChoice?: string;
}): TypedFields {
    return {
        checkIn: typed.checkIn || next.checkIn !== values.checkIn,
        checkOut: typed.checkOut || next.checkOut !== values.checkOut,
        guests: typed.guests || next.guests !== values.guests,
        units: typed.units || nextChoice !== undefined
    };
}

/**
 * Resolves the fields for an opening. What the page says replaces what was there. Where it says
 * nothing, only what the visitor typed in that very field stays, even if the dates end up
 * incomplete.
 *
 * @param input.page - What the opening brings.
 * @param input.previous - For an opening that is not about a unit, what the page said the last
 *   time: a value the visitor already saw and typed over is not news.
 * @param input.typed - The fields typed by hand.
 * @param input.values - What the form has.
 * @returns The fields and which of them are still the visitor's, or `undefined` when the page says
 *   what it said and the form stays as it is.
 */
export function resolveOpeningFields({
    page,
    previous,
    typed,
    values
}: {
    readonly page: PageUnitSearch;
    readonly previous?: PageUnitSearch;
    readonly typed: TypedFields;
    readonly values: FieldValues;
}): { readonly fields: FieldValues; readonly typed: TypedFields } | undefined {
    const isSameStay = previous?.checkIn === page.checkIn && previous?.checkOut === page.checkOut;
    const isSameParty = previous?.guests === page.guests;
    if (previous && isSameStay && isSameParty) return undefined;
    const isStayKept = !page.checkIn || (previous !== undefined && isSameStay);
    const isPartyKept = !page.guests || (previous !== undefined && isSameParty);
    const kept: TypedFields = {
        checkIn: typed.checkIn && isStayKept,
        checkOut: typed.checkOut && isStayKept,
        guests: typed.guests && isPartyKept,
        // An opening about a unit replaces whatever was chosen.
        units: typed.units && previous !== undefined
    };
    return {
        fields: {
            checkIn: kept.checkIn ? values.checkIn : (page.checkIn ?? ''),
            checkOut: kept.checkOut ? values.checkOut : (page.checkOut ?? ''),
            guests: kept.guests ? values.guests : String(page.guests ?? '')
        },
        typed: kept
    };
}
