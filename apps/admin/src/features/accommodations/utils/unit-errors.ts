/**
 * What the team reads when the API refuses a change to the units of a listing (HOS-55, U13.3).
 */
import { resolveValidationMessage, type TranslationKey } from '@repo/i18n';
import {
    isUnlimitedLimit,
    MAX_NAMED_UNITS,
    type UnitFutureOccupancyDetails,
    UnitFutureOccupancyDetailsSchema,
    type UnitGroupFormIssue
} from '@repo/schemas';
import {
    isApiError,
    parseApiValidationErrors,
    readApiRefusal,
    translateAdminApiError
} from '@/lib/errors';
import { mayHaveHappened, UnitWriteError } from './unit-write-error';

const ROOT = 'admin-pages.accommodations.units.errors';

/** How numbers are written in the panel: its texts, with their examples, are only in Spanish. */
export const UNIT_FORM_LOCALE = 'es';

/** What a group may need, by the name of its text. */
const MISSING_VALUES = ['name', 'price', 'capacity', 'bedrooms', 'bathrooms', 'photo'] as const;

/** One of {@link MISSING_VALUES}. */
type MissingValue = (typeof MISSING_VALUES)[number];

/** The `t` of `useTranslations()`. */
export type AdminTranslate = (key: TranslationKey, params?: Record<string, unknown>) => string;

/** A refused change, ready to show. */
export interface UnitFailure {
    readonly message: string;
    /** The message of each field of the form it marks. */
    readonly fieldErrors: Readonly<Record<string, string>>;
    /** The group changed since it was read: the form has to load it again. */
    readonly isStale: boolean;
}

/**
 * Names what a group still needs, as one text.
 *
 * @param input.missing - What the API lists. What it does not know is left out
 * @param input.t - Translations of the panel
 * @param input.isByBed - The group is sold by the bed, so its capacity counts beds
 */
export function describeMissing({
    missing,
    t,
    isByBed = false
}: {
    readonly missing: readonly unknown[];
    readonly t: AdminTranslate;
    readonly isByBed?: boolean;
}): string {
    return MISSING_VALUES.filter((value) => missing.includes(value))
        .map((value) =>
            isByBed && value === 'capacity'
                ? t('accommodation-units.editor.form.bedCapacity')
                : t(`accommodation-units.editor.status.missing.${value}`)
        )
        .join(', ');
}

/** The missing values of every unit of a `UNIT_INCOMPLETE`. */
function missingOfUnits(units: unknown): readonly unknown[] {
    if (!Array.isArray(units)) return [];
    return units.flatMap((unit: { readonly missing?: unknown } | null) =>
        Array.isArray(unit?.missing) ? unit.missing : []
    );
}

/**
 * Explains a refused change. Everything the API gives as a reason is told, never a generic text.
 *
 * @param input.error - What the call threw
 * @param input.t - Translations of the panel
 */
export function describeUnitError({
    error,
    t
}: {
    readonly error: unknown;
    readonly t: AdminTranslate;
}): UnitFailure {
    const tell = (
        message: string,
        extra: Partial<Omit<UnitFailure, 'message'>> = {}
    ): UnitFailure => ({ message, fieldErrors: {}, isStale: false, ...extra });

    if (error instanceof UnitWriteError) {
        const key =
            error.kind === 'areaAlreadyCreated'
                ? (`admin-pages.accommodations.commonAreas.errors.${error.kind}` as const)
                : (`${ROOT}.${error.kind}` as const);
        return tell(t(key, error.params));
    }
    if (mayHaveHappened(error)) return tell(t(`${ROOT}.unconfirmed`));

    const refusal = readApiRefusal(error);
    const details = refusal?.details ?? {};
    switch (refusal?.reason ?? refusal?.code) {
        case 'LIMIT_REACHED': {
            const { currentCount: current, maxAllowed: max } = details;
            if (typeof current !== 'number' || typeof max !== 'number') break;
            if (isUnlimitedLimit({ value: max })) break;
            return tell(max === 0 ? t(`${ROOT}.limitZero`) : t(`${ROOT}.limit`, { current, max }));
        }
        case 'STALE_VERSION':
            return tell(t(`${ROOT}.stale`), { isStale: true });
        case 'PUBLISHED_UNIT_REQUIREMENT': {
            const missing = Array.isArray(details.missing) ? details.missing : [];
            const fields = describeMissing({ missing, t });
            if (!fields) break;
            return tell(t(`${ROOT}.published`, { fields }), {
                fieldErrors: Object.fromEntries(
                    MISSING_VALUES.filter(
                        (value): value is Exclude<MissingValue, 'photo'> =>
                            value !== 'photo' && missing.includes(value)
                    ).map((value) => [value, t(`${ROOT}.requiredField`)])
                )
            });
        }
        case 'UNIT_INCOMPLETE': {
            const fields = describeMissing({ missing: missingOfUnits(details.units), t });
            if (!fields) break;
            return tell(t(`${ROOT}.incomplete`, { fields }));
        }
        case 'UNIT_COUNT_EXCEEDED':
            if (typeof details.max !== 'number') break;
            // The same code tells the maximum of groups and the one of units.
            return tell(
                t(`${ROOT}.${details.max === MAX_NAMED_UNITS ? 'maxUnits' : 'maxGroups'}`, {
                    max: details.max
                })
            );
        case 'UNIT_CURRENCY_MISMATCH':
            if (typeof details.currency !== 'string') break;
            return tell(t(`${ROOT}.currency`, { currency: details.currency }));
        default:
    }

    const fieldErrors = parseApiValidationErrors({
        error: isApiError(error) ? error.body : null,
        t: (key, params) => t(key as TranslationKey, params)
    });
    if (Object.keys(fieldErrors).length > 0) return tell(t(`${ROOT}.fields`), { fieldErrors });
    return tell(
        translateAdminApiError({
            error: refusal && { code: refusal.code, reason: refusal.reason ?? undefined },
            t
        })
    );
}

/**
 * Reads the dates of a deletion refused because of future occupancy.
 *
 * @param error - What the call threw
 * @returns The dates with their token, or `null` when it was refused for something else
 */
export function readFutureOccupancy(error: unknown): UnitFutureOccupancyDetails | null {
    const refusal = readApiRefusal(error);
    if ((refusal?.reason ?? refusal?.code) !== 'UNIT_HAS_FUTURE_OCCUPANCY') return null;
    const details = UnitFutureOccupancyDetailsSchema.safeParse(refusal?.details);
    return details.success ? details.data : null;
}

/**
 * Turns the issues of a form into the message of each field, by its full path.
 *
 * @param input.issues - What the schema of the API found
 * @param input.t - Translations of the panel
 */
export function describeFormIssues({
    issues,
    t
}: {
    readonly issues: readonly UnitGroupFormIssue[];
    readonly t: AdminTranslate;
}): Record<string, string> {
    const errors: Record<string, string> = {};
    for (const { path, message } of issues) {
        const field = path.map(String).join('.');
        errors[field] ??= resolveValidationMessage({
            key: message,
            t: (key, params) => t(key as TranslationKey, params)
        });
    }
    return errors;
}
