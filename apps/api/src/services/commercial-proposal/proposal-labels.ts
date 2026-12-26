/**
 * @module services/commercial-proposal/proposal-labels
 *
 * Names a commercial proposal prints for plans, features, limits and add-ons
 * (HOS-3283), resolved from the `billing.*` keys of `@repo/i18n` in the
 * proposal's language, with the `es` fallback of `translateCatalogKey`.
 */

import type { ProposalLabelResolverPort } from '@repo/service-core';
import { humanizeCode, translateCatalogKey } from '../ai-context/listing-labels';

/** The label of the first key that has one, or `null`. */
function firstLabel({
    keys,
    locale
}: {
    readonly keys: readonly string[];
    readonly locale: Parameters<typeof translateCatalogKey>[0]['locale'];
}): string | null {
    for (const key of keys) {
        const { label } = translateCatalogKey({ key, locale });
        if (label !== null) return label;
    }
    return null;
}

/**
 * Builds the label resolver of the proposal service.
 *
 * Plan and add-on names fall back to the catalog row's name, features and limits
 * to their humanized key, so a proposal never prints a raw code.
 *
 * @returns The resolver
 */
export function createProposalLabelResolver(): ProposalLabelResolverPort {
    return {
        planName: ({ slug, fallback, locale }) =>
            firstLabel({ keys: [`billing.plan.${slug}.name`], locale }) ?? fallback,
        entitlementLabel: ({ vertical, key, locale }) =>
            firstLabel({
                keys: [
                    `billing.entitlementByAudience.${vertical}.${key}`,
                    `billing.entitlement.${key}`
                ],
                locale
            }) ?? humanizeCode({ code: key }).label,
        limitLabel: ({ key, locale }) =>
            firstLabel({ keys: [`billing.comparison.limitLabel.${key}`], locale }) ??
            humanizeCode({ code: key }).label,
        addonName: ({ slug, fallback, locale }) =>
            firstLabel({ keys: [`billing.addon.${slug}.name`], locale }) ?? fallback
    };
}
