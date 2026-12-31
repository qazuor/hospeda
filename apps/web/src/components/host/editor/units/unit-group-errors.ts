/**
 * @file unit-group-errors.ts
 * @description What the owner reads when a unit group cannot be saved (HOS-55).
 */

import { MAX_NAMED_UNITS } from '@repo/schemas';
import type { ApiError } from '@/lib/api/types';
import { translateApiError } from '@/lib/api-errors';
import { apiErrorToFieldErrors, type FieldErrors } from '@/lib/forms/field-errors';
import type { TranslationFn } from '@/lib/i18n';
import type { UnitWords } from './unit-words';

const ROOT = 'accommodation-units.editor.form.error';

/** The fields of the form a published unit cannot be without. The photos are not in it. */
const REQUIRED_FIELDS: readonly string[] = ['name', 'price', 'capacity', 'bedrooms', 'bathrooms'];

/** A failed save: the message of the bar and the fields it marks. */
export interface UnitGroupFailure {
    readonly message: string;
    readonly fieldErrors: FieldErrors;
}

/** Reads one public detail of an error of the API. */
function readDetail({ error, key }: { readonly error: ApiError; readonly key: string }): unknown {
    const { details } = error;
    return details && typeof details === 'object'
        ? (details as Record<string, unknown>)[key]
        : undefined;
}

/**
 * Explains why the API refused a group.
 *
 * @param input.error - What the API answered
 * @param input.words - The word for the units
 * @param input.t - Translations of the page
 */
export function describeUnitGroupError({
    error,
    words,
    t
}: {
    readonly error: ApiError;
    readonly words: UnitWords;
    readonly t: TranslationFn;
}): UnitGroupFailure {
    const { noun, nouns, gender } = words;
    const tell = (key: string, params?: Record<string, unknown>): string =>
        t(`${ROOT}.${key}`, undefined, { noun, nouns, ...params });
    const only = (message: string): UnitGroupFailure => ({ message, fieldErrors: {} });

    switch (error.reason ?? error.code) {
        case 'STALE_VERSION':
            return only(tell(`stale.${gender}`));
        case 'PUBLISHED_UNIT_REQUIREMENT': {
            const missing = readDetail({ error, key: 'missing' });
            const fields = REQUIRED_FIELDS.filter(
                (field) => Array.isArray(missing) && missing.includes(field)
            );
            if (fields.length === 0) break;
            return {
                message: tell(`published.${gender}`),
                fieldErrors: Object.fromEntries(
                    fields.map((field) => [field, tell(`requiredField.${gender}`)])
                )
            };
        }
        case 'UNIT_COUNT_EXCEEDED': {
            const max = readDetail({ error, key: 'max' });
            if (typeof max !== 'number') break;
            return only(tell(max === MAX_NAMED_UNITS ? 'maxUnits' : 'maxGroups', { max }));
        }
        case 'UNIT_CURRENCY_MISMATCH': {
            const currency = readDetail({ error, key: 'currency' });
            if (typeof currency !== 'string') break;
            return only(tell(`currency.${gender}`, { currency }));
        }
        case 'BED_SALE_REQUIRES_HOTEL':
            return only(tell('bedSale'));
        default:
    }

    const fieldErrors = apiErrorToFieldErrors(error, t);
    return Object.keys(fieldErrors).length > 0
        ? { message: tell('fields'), fieldErrors }
        : only(translateApiError({ error, t, fallback: tell('save') }));
}
