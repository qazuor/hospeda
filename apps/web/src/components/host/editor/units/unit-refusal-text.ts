/**
 * @file unit-refusal-text.ts
 * @description What the owner reads when the API refuses a change on one unit, and the facts those
 * refusals carry: the room of the plan and the taken dates (HOS-55).
 */

import { type UnitFutureOccupancyDetails, UnitFutureOccupancyDetailsSchema } from '@repo/schemas';
import type { ApiError } from '@/lib/api/types';
import { translateApiError } from '@/lib/api-errors';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import { joinList } from '@/lib/units/unit-beds';
import { describeUnitGroupError } from './unit-group-errors';
import type { UnitWords } from './unit-words';

const ROOT = 'accommodation-units.editor';

/** What a unit can lack to be published, in the order of the page. */
const MISSING_FIELDS = ['name', 'price', 'capacity', 'bedrooms', 'bathrooms', 'photo'] as const;

/** Reads one public detail of an error of the API. */
function readDetail({ error, key }: { readonly error: ApiError; readonly key: string }): unknown {
    const { details } = error;
    return details && typeof details === 'object'
        ? (details as Record<string, unknown>)[key]
        : undefined;
}

/** The name of a refusal: the reason when the API gives one. */
export function readRefusalCode({ reason, code }: ApiError): string | undefined {
    return reason ?? code;
}

/**
 * How many units the plan allows, from a `LIMIT_REACHED`. `0` is a plan without complexes.
 *
 * @param input.error - What the API answered
 * @returns The number of the answer, or `null` when it is another refusal or it brings none
 */
export function readPlanMaximum({ error }: { readonly error: ApiError }): number | null {
    if (readRefusalCode(error) !== 'LIMIT_REACHED') return null;
    const max = readDetail({ error, key: 'maxAllowed' });
    return typeof max === 'number' ? max : null;
}

/** How many units used the plan when a `LIMIT_REACHED` was answered. */
export function readPlanUse({ error }: { readonly error: ApiError }): number {
    const used = readDetail({ error, key: 'currentCount' });
    return typeof used === 'number' ? used : 0;
}

/** The status of the listing, from a `LISTING_NOT_PUBLISHED`. */
export function readListingStatus({ error }: { readonly error: ApiError }): string | null {
    if (readRefusalCode(error) !== 'LISTING_NOT_PUBLISHED') return null;
    const status = readDetail({ error, key: 'status' });
    return typeof status === 'string' ? status : null;
}

/**
 * The taken dates that stopped a deletion, and the proof that they were shown.
 *
 * @param input.error - What the API answered
 * @returns The dates, or `null` when it is another refusal
 */
export function readFutureOccupancy({
    error
}: {
    readonly error: ApiError;
}): UnitFutureOccupancyDetails | null {
    if (readRefusalCode(error) !== 'UNIT_HAS_FUTURE_OCCUPANCY') return null;
    const details = UnitFutureOccupancyDetailsSchema.safeParse(error.details);
    return details.success ? details.data : null;
}

/** A unit that a refused publication names, with what it lacks. */
export interface IncompleteUnit {
    readonly id: string;
    readonly missing: readonly string[];
}

/** The units a `UNIT_INCOMPLETE` names. Empty for another refusal. */
export function readIncompleteUnits({
    error
}: {
    readonly error: ApiError;
}): readonly IncompleteUnit[] {
    if (readRefusalCode(error) !== 'UNIT_INCOMPLETE') return [];
    const units = readDetail({ error, key: 'units' });
    return (Array.isArray(units) ? units : []).flatMap((unit: Partial<IncompleteUnit> | null) =>
        typeof unit?.id === 'string' && Array.isArray(unit.missing)
            ? [{ id: unit.id, missing: unit.missing }]
            : []
    );
}

/** The names of what is missing to publish, in the order of the page. */
export function nameMissingFields({
    missing,
    t
}: {
    readonly missing: readonly string[];
    readonly t: TranslationFn;
}): readonly string[] {
    return MISSING_FIELDS.filter((field) => missing.includes(field)).map((field) =>
        t(`${ROOT}.status.missing.${field}`)
    );
}

/**
 * Explains why a change on a unit was refused. The refusals that open a dialog (the plan, the last
 * one shown and the taken dates) are not here.
 *
 * @param input.error - What the API answered
 * @param input.words - The word for the units
 * @param input.fallback - The text when the error says nothing the owner can use
 */
export function describeUnitRefusal({
    error,
    words,
    fallback,
    locale,
    t
}: {
    readonly error: ApiError;
    readonly words: UnitWords;
    readonly fallback: string;
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
}): string {
    switch (readRefusalCode(error)) {
        case 'UNIT_NAME_TAKEN':
            return t(`${ROOT}.units.error.taken.${words.gender}`);
        case 'LISTING_NOT_PUBLISHED':
            return t(`${ROOT}.units.error.listing`);
        case 'UNIT_COUNT_EXCEEDED':
            return describeUnitGroupError({ error, words, t }).message;
        case 'UNIT_INCOMPLETE': {
            const missing = readIncompleteUnits({ error }).flatMap((unit) => unit.missing);
            const fields = nameMissingFields({ missing, t });
            if (fields.length === 0) break;
            return t(`${ROOT}.units.error.incomplete`, undefined, {
                fields: joinList({ items: fields, locale })
            });
        }
        default:
    }
    return translateApiError({ error, locale, fallback });
}
