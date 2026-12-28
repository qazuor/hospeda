/**
 * @module services/commercial-proposal/proposal-options
 *
 * What the builder offers (HOS-3284, spec section 12, `GET /options`): the
 * quotable catalog with its names resolved in the requested language, and the
 * payment provider's bounds for a card amount. No plan or add-on price exists
 * anywhere in it (AC-1.8).
 */

import {
    type CommercialProposalLocale,
    type CommercialProposalOptions,
    VerticalEnum
} from '@repo/schemas';
import {
    PROVIDER_AMOUNT_CEILING_MINOR,
    PROVIDER_AMOUNT_FLOOR_MINOR
} from '../billing/promo/provider-amount-floor.js';
import type { CommercialProposalServiceDeps } from './commercial-proposal.service.js';

/**
 * Reads the catalog and words it for the builder.
 *
 * @param input.deps - The service's collaborators
 * @param input.locale - Language of every name
 * @returns The options
 */
export async function readProposalOptions({
    deps,
    locale
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly locale: CommercialProposalLocale;
}): Promise<CommercialProposalOptions> {
    const catalog = await deps.catalogReader.readCatalog();
    const labels = deps.labelResolver;

    return {
        verticals: Object.values(VerticalEnum).map((vertical) => {
            const offered = catalog[vertical];
            return {
                vertical,
                plans: offered.plans.map((plan) => ({
                    planId: plan.planId,
                    planVersionId: plan.planVersionId,
                    name: labels.planName({ slug: plan.slug, fallback: plan.name, locale }),
                    inheritsTouristVip: plan.inheritsTouristVip,
                    entitlements: plan.entitlements.map(({ key, quota }) => ({ key, quota })),
                    limits: plan.limits.map(({ key, value }) => ({ key, value }))
                })),
                entitlements: offered.allowedEntitlementKeys.map((key) => ({
                    key,
                    label: labels.entitlementLabel({ vertical, key, locale }),
                    metered: offered.meteredEntitlementKeys.includes(key)
                })),
                limits: offered.allowedLimitKeys.map((key) => ({
                    key,
                    label: labels.limitLabel({ key, locale })
                })),
                complements: offered.complements.map((complement) => ({
                    addonId: complement.addonId,
                    addonVersionId: complement.addonVersionId,
                    slug: complement.slug,
                    name: labels.addonName({
                        slug: complement.slug,
                        fallback: complement.name,
                        locale
                    }),
                    // The catalog only holds the two quotable scopes.
                    scope: complement.scope as 'LISTING' | 'VERTICAL_SUBSCRIPTION',
                    allowsQuantity: complement.allowsQuantity
                }))
            };
        }),
        cardAmountBounds: {
            floorMinor: PROVIDER_AMOUNT_FLOOR_MINOR,
            ceilingMinor: PROVIDER_AMOUNT_CEILING_MINOR
        }
    };
}
