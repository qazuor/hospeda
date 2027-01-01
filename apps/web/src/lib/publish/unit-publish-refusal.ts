/**
 * @file unit-publish-refusal.ts
 * @description Why the API did not publish a complex or hotel, as what its owner can do about it
 * (HOS-55). The texts live in the dialog.
 */

import {
    type AccommodationPublishRequirementId,
    DUPLICATE_LOCATION_REASON,
    parsePublishRequirementsReason
} from '@repo/schemas';
import {
    type IncompleteUnit,
    nameMissingFields,
    readIncompleteUnits,
    readPlanMaximum,
    readPlanUse,
    readRefusalCode
} from '@/components/host/editor/units/unit-refusal-text';
import type { ApiError } from '@/lib/api/types';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import { joinList } from '@/lib/units/unit-beds';
import { NO_PLANS_AVAILABLE_MESSAGE } from './subscribe-button';

/** A refusal choosing other units does not solve. */
export type FinalUnitPublishRefusal =
    /** The plan does not include complexes or hotels. */
    | { readonly kind: 'noPlan' }
    /** The trial was used and there is no plan. */
    | { readonly kind: 'subscriptionRequired' }
    /** There is no plan on sale. */
    | { readonly kind: 'noPlans' }
    /** New signups are paused. */
    | { readonly kind: 'paused' }
    /** The listing itself lacks something. */
    | { readonly kind: 'missing'; readonly ids: readonly AccommodationPublishRequirementId[] }
    /** Another published listing of the owner has this address. */
    | { readonly kind: 'duplicateLocation' };

/** Why a complex or hotel was not published. */
export type UnitPublishRefusal =
    | FinalUnitPublishRefusal
    /** The chosen units do not fit in the plan. */
    | { readonly kind: 'overCap'; readonly max: number; readonly used: number }
    /** Some chosen unit lacks something. */
    | { readonly kind: 'incomplete'; readonly units: readonly IncompleteUnit[] }
    /** Every chosen unit is in repair. */
    | { readonly kind: 'allInRepair' }
    /** A chosen unit, or the listing, is not there any more. */
    | { readonly kind: 'gone' }
    /** The listing was no longer waiting to be published. */
    | { readonly kind: 'stateChanged' }
    | { readonly kind: 'other' };

/**
 * Reads the refusal of a publication.
 *
 * @param input.error - What the API answered
 */
export function readUnitPublishRefusal({
    error
}: {
    readonly error: ApiError;
}): UnitPublishRefusal {
    const { status, code, message } = error;
    if (status === 403 && message === 'subscription_required') {
        return { kind: 'subscriptionRequired' };
    }
    if (status === 403 && message === NO_PLANS_AVAILABLE_MESSAGE) return { kind: 'noPlans' };
    if (code === 'NEW_PAID_SIGNUPS_FROZEN') return { kind: 'paused' };
    const max = readPlanMaximum({ error });
    if (max !== null) {
        return max === 0
            ? { kind: 'noPlan' }
            : { kind: 'overCap', max, used: readPlanUse({ error }) };
    }
    if (status === 400 && code === 'VALIDATION_ERROR') {
        const ids = parsePublishRequirementsReason({ reason: error.reason });
        return ids.length > 0 ? { kind: 'missing', ids } : { kind: 'other' };
    }
    if (status === 404) return { kind: 'gone' };
    switch (readRefusalCode(error)) {
        case DUPLICATE_LOCATION_REASON:
            return { kind: 'duplicateLocation' };
        case 'UNIT_INCOMPLETE':
            return { kind: 'incomplete', units: readIncompleteUnits({ error }) };
        case 'LAST_OPERATIVE_UNIT':
            return { kind: 'allInRepair' };
        case 'ALREADY_EXISTS':
            return { kind: 'stateChanged' };
        default:
            return { kind: 'other' };
    }
}

/**
 * Names the units that lack something, with what each one lacks: "Coral 1 y Coral 2: Precio".
 *
 * @param input.incomplete - The units of the refusal
 * @param input.names - The name of each unit by id
 * @returns The text, or `null` when no unit can be named
 */
export function describeIncompleteUnits({
    incomplete,
    names,
    locale,
    t
}: {
    readonly incomplete: readonly IncompleteUnit[];
    readonly names: ReadonlyMap<string, string>;
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
}): string | null {
    // The units of a group lack the same: they are told together.
    const namesByFields = new Map<string, string[]>();
    for (const { id, missing } of incomplete) {
        const name = names.get(id);
        const fields = joinList({ items: nameMissingFields({ missing, t }), locale });
        if (!name || !fields) continue;
        namesByFields.set(fields, [...(namesByFields.get(fields) ?? []), name]);
    }
    if (namesByFields.size === 0) return null;
    return [...namesByFields]
        .map(([fields, unitNames]) =>
            t('publish.units.notice.missing', undefined, {
                names: joinList({ items: unitNames, locale }),
                fields
            })
        )
        .join('. ');
}
