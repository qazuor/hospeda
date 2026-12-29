/**
 * An edit cannot give a complex or hotel a price, capacity or rooms of its own (HOS-55): they come
 * from its units, and `recompute-unit-derived-fields.ts` is the only one that stores them.
 *
 * Pure: the caller reads the listing under its lock and writes what this module answers.
 *
 * @module services/accommodation-unit/derived-fields-guard
 */
import { isDeepStrictEqual } from 'node:util';
import { type AccommodationFamily, ServiceErrorCode } from '@repo/schemas';
import type { ServiceError } from '../../types';
import { UNIT_DERIVED_EXTRA_INFO_KEYS } from './unit-derived-fields';
import { unitRefusal } from './unit-listing-lock';

type FieldGroup = Readonly<Record<string, unknown>>;

/** The stored listing, as its row holds it. */
export interface DerivedFieldsListing {
    readonly id: string;
    readonly family: AccommodationFamily;
    readonly price: FieldGroup | null | undefined;
    readonly extraInfo: FieldGroup | null | undefined;
}

/** Input of {@link dropDerivedFields}. */
export interface DropDerivedFieldsInput<TChange extends FieldGroup> {
    readonly stored: DerivedFieldsListing;
    readonly change: TChange;
    /** The currency was filled in by the server: the client did not send one. */
    readonly isCurrencyDefaulted?: boolean;
}

/** What {@link dropDerivedFields} answers. */
export type DropDerivedFieldsResult<TChange extends FieldGroup> =
    | { readonly change: TChange; readonly error?: undefined }
    | { readonly change?: undefined; readonly error: ServiceError };

/** An empty value of the row and one that is missing are the same answer: "none". */
function isSame(left: unknown, right: unknown): boolean {
    return isDeepStrictEqual(left ?? null, right ?? null);
}

/** Whether the change carries a price that is not the stored one. */
function isPriceDifferent({
    stored,
    sent,
    isCurrencyDefaulted
}: {
    readonly stored: FieldGroup | null | undefined;
    readonly sent: FieldGroup | null;
    readonly isCurrencyDefaulted: boolean;
}): boolean {
    if (sent === null) return !isSame(stored, null);
    return Object.entries(sent).some(
        ([key, value]) =>
            value !== undefined &&
            !(key === 'currency' && isCurrencyDefaulted) &&
            !isSame(value, stored?.[key])
    );
}

/** The derived keys of `extraInfo` the change gives another value. */
function findDifferentExtraInfo({
    stored,
    sent
}: {
    readonly stored: FieldGroup | null | undefined;
    readonly sent: FieldGroup | null;
}): readonly string[] {
    return UNIT_DERIVED_EXTRA_INFO_KEYS.filter((key) => {
        // `null` clears the whole column, the derived values with it.
        const value = sent === null ? null : sent[key];
        return value !== undefined && !isSame(value, stored?.[key]);
    });
}

/** The group without its derived keys; `undefined` when nothing else was sent. */
function withoutDerivedKeys(sent: FieldGroup | null): FieldGroup | null | undefined {
    if (sent === null) return null;
    const derived: ReadonlySet<string> = new Set(UNIT_DERIVED_EXTRA_INFO_KEYS);
    const rest = Object.entries(sent).filter(
        ([key, value]) => value !== undefined && !derived.has(key)
    );
    return rest.length === 0 ? undefined : Object.fromEntries(rest);
}

/**
 * Takes the derived fields out of an edit of a complex or hotel, or refuses the whole edit when one
 * of them has another value.
 *
 * Only the keys the client sent are compared, so a client that returns the whole listing can go on
 * saving the rest of it. The edit of a common listing comes back untouched.
 *
 * A key that goes away comes back as `undefined` and not missing: the caller merges the answer over
 * the original change.
 *
 * @param input - {@link DropDerivedFieldsInput}
 * @returns The change to store, or the `DERIVED_FROM_UNITS` (422) refusal with
 *   `{ fields, editPath }`
 */
export function dropDerivedFields<TChange extends FieldGroup>({
    stored,
    change,
    isCurrencyDefaulted = false
}: DropDerivedFieldsInput<TChange>): DropDerivedFieldsResult<TChange> {
    if (stored.family === 'SINGLE') return { change };

    const price = change.price as FieldGroup | null | undefined;
    const extraInfo = change.extraInfo as FieldGroup | null | undefined;
    if (price === undefined && extraInfo === undefined) return { change };

    const fields = [
        ...(price !== undefined &&
        isPriceDifferent({ stored: stored.price, sent: price, isCurrencyDefaulted })
            ? ['price']
            : []),
        ...(extraInfo === undefined
            ? []
            : findDifferentExtraInfo({ stored: stored.extraInfo, sent: extraInfo }).map(
                  (key) => `extraInfo.${key}`
              ))
    ];
    if (fields.length > 0) {
        return {
            error: unitRefusal({
                code: ServiceErrorCode.DERIVED_FROM_UNITS,
                message: `Fields that come from the units of the listing: ${fields.join(', ')}`,
                details: {
                    fields,
                    editPath: `/mi-cuenta/propiedades/${stored.id}/editar/unidades`
                }
            })
        };
    }

    return {
        change: {
            ...change,
            ...(price === undefined ? {} : { price: undefined }),
            ...(extraInfo === undefined ? {} : { extraInfo: withoutDerivedKeys(extraInfo) })
        }
    };
}
