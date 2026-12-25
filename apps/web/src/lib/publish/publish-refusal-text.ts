/**
 * @file publish-refusal-text.ts
 * @description Names, for the owner, what a refused publication was missing. The labels are
 * the ones the editors already use: this file only picks them by requirement and vertical.
 */

import {
    ACCOMMODATION_PUBLISH_REQUIREMENTS,
    DUPLICATE_LOCATION_REASON,
    parsePublishRequirementsReason,
    readPublishRequirementNames
} from '@repo/schemas';
import type { PublishVerticalSlug } from '@/lib/api/endpoints-protected';
import { translateApiError } from '@/lib/api-errors';
import type { TranslationFn } from '@/lib/i18n';
import {
    MISSING_FIELD_FALLBACK_LABEL,
    MISSING_FIELD_I18N_SUFFIX
} from '@/lib/listing/missing-field-labels';

/** Requirement id → its i18n label key, built once from the shared list. */
const REQUIREMENT_LABEL_KEYS: Readonly<Record<string, string>> = Object.fromEntries(
    ACCOMMODATION_PUBLISH_REQUIREMENTS.map((requirement) => [requirement.id, requirement.labelKey])
);

/**
 * Joins the names of the unmet accommodation requirements.
 *
 * @param params.ids - Requirement ids, as `parsePublishRequirementsReason` returns them.
 * @param params.t - Translation function.
 * @returns The localized names separated by commas; empty when there are none.
 */
export function joinPublishRequirementLabels({
    ids,
    t
}: {
    readonly ids: readonly string[];
    readonly t: TranslationFn;
}): string {
    return ids.map((id) => t(REQUIREMENT_LABEL_KEYS[id] ?? id)).join(', ');
}

/** The names of what `reason` says is missing. A name with no label is left out. */
function missingLabels({
    vertical,
    reason,
    t
}: {
    readonly vertical: PublishVerticalSlug;
    readonly reason: string;
    readonly t: TranslationFn;
}): string {
    if (vertical === 'accommodation') {
        return joinPublishRequirementLabels({ ids: parsePublishRequirementsReason({ reason }), t });
    }
    return readPublishRequirementNames({ reason })
        .filter((name) => MISSING_FIELD_I18N_SUFFIX[name] !== undefined)
        .map((name) =>
            t(
                `listing.owner.checklist.field.${MISSING_FIELD_I18N_SUFFIX[name]}`,
                MISSING_FIELD_FALLBACK_LABEL[name]
            )
        )
        .join(', ');
}

/**
 * Explains why a listing was not published.
 *
 * @param params.vertical - The listing's vertical; it decides which labels name its fields.
 * @param params.reason - `error.reason` or code of the refusal.
 * @param params.t - Translation function.
 * @param params.fallback - Localized text for a refusal nobody wrote a text for.
 * @returns A localized sentence, never a raw code.
 */
export function publishRefusalText({
    vertical,
    reason,
    t,
    fallback
}: {
    readonly vertical: PublishVerticalSlug;
    readonly reason: string;
    readonly t: TranslationFn;
    readonly fallback: string;
}): string {
    const fields = missingLabels({ vertical, reason, t });
    if (fields) {
        return t('host.properties.card.publishMissingRequirementsMessage', undefined, { fields });
    }
    switch (reason) {
        case DUPLICATE_LOCATION_REASON:
            return t('listing.owner.locationDuplicate.blocked');
        case 'SUBSCRIPTION_REQUIRED':
            return t('host.properties.card.publishSubscriptionRequiredMessage');
        case 'NO_PLANS_AVAILABLE':
            return t('publish.noPlans.body');
        default:
            return translateApiError({ error: { code: reason, reason }, t, fallback });
    }
}
