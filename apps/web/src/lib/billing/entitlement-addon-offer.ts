/**
 * @file entitlement-addon-offer.ts
 * @description Which add-on, if any, unlocks an entitlement in one vertical (HOS-2938). Pure
 * decision over the catalog offers read from `GET /protected/billing/addons/offers`: the
 * compatible verticals and the granted keys come from the DB catalog, never from a map in code.
 * Names and prices are the catalog's. The entitlement twin of `findLimitAddonOffer`.
 *
 * @module lib/billing/entitlement-addon-offer
 */

import type {
    CapAddonCatalogOffer,
    CapAddonOffer,
    CapVertical
} from '@/lib/billing/addon-cap-offer';
import { purchasableOffers } from '@/lib/billing/addon-purchase';

/**
 * Picks the add-on that grants `entitlementKey` in `vertical`: a saleable catalog offer that is
 * compatible with the vertical AND grants that key. When several qualify the cheapest leads
 * (ties by slug, so the answer is stable). `null` when the catalog sells none: the caller then
 * offers the plan change alone.
 *
 * @param input.offers - The catalog offers (`billingAddonApi.offers()` items).
 * @param input.vertical - The vertical the entitlement is needed in.
 * @param input.entitlementKey - The entitlement key the API reported as missing.
 * @returns The add-on to offer, or `null`.
 */
export function findEntitlementAddonOffer(input: {
    readonly offers: readonly CapAddonCatalogOffer[];
    readonly vertical: CapVertical;
    readonly entitlementKey: string;
}): CapAddonOffer | null {
    const { offers, vertical, entitlementKey } = input;
    const [best] = purchasableOffers(offers)
        .filter(
            (offer) =>
                offer.compatibleVerticals.includes(vertical) &&
                offer.grantedKeys.includes(entitlementKey)
        )
        .sort((a, b) => a.price - b.price || a.slug.localeCompare(b.slug));
    return best
        ? { slug: best.slug, name: best.name, price: best.price, currency: best.currency }
        : null;
}
