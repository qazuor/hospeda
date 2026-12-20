/**
 * @file addon-cap-offer.ts
 * @description Which add-on, if any, a host is offered when they hit the publishing cap of a
 * vertical (HOS-2632). Pure decisions over the catalog offers read from
 * `GET /protected/billing/addons/offers`: the compatible verticals and the granted limit keys
 * come from the DB catalog, never from a map in code. Names and prices are the catalog's.
 *
 * @module lib/billing/addon-cap-offer
 */

import type { AddonOffersResponse } from '@repo/schemas';
import { LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL, LimitKeyEnum } from '@repo/schemas';
import { purchasableOffers } from '@/lib/billing/addon-purchase';
import type { SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';

/** The verticals reachable from the header's "Publicar" menu. */
export type CapVertical = 'accommodation' | 'venue' | 'experience';

/** One catalog offer, as the offers endpoint returns it. */
export type CapAddonCatalogOffer = AddonOffersResponse['items'][number];

/** The slice of an offer the cap panel and the publish error need to render it. */
export interface CapAddonOffer {
    readonly slug: string;
    /** Catalog name: the fallback when a locale has no copy for the slug. */
    readonly name: string;
    /** Price in centavos, as the catalog stores it. */
    readonly price: number;
    readonly currency: string;
}

/** i18n key of the add-on action label, shared by the precheck panel and the publish error. */
export const CAP_ADDON_CTA_KEY = 'publish.capAddon.cta';

/** The publishing-cap limit key of each vertical. */
export const PUBLISH_CAP_LIMIT_KEY: Readonly<Record<CapVertical, string>> = {
    accommodation: LimitKeyEnum.MAX_ACCOMMODATIONS,
    venue: LimitKeyEnum.MAX_VENUES,
    experience: LimitKeyEnum.MAX_EXPERIENCES
};

/**
 * The vertical each unambiguous limit key belongs to: publishing, photos, venue events, guest-list places and
 * experience departures. Shared promotion limits deliberately stay out of this table and require
 * the call-site vertical. Which add-on grants a key is still the catalog's call.
 */
export const LIMIT_KEY_VERTICAL: Readonly<Record<string, CapVertical>> = {
    ...Object.fromEntries(
        (['accommodation', 'venue', 'experience'] as const).flatMap((vertical) => [
            [PUBLISH_CAP_LIMIT_KEY[vertical], vertical],
            [LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL[vertical], vertical]
        ])
    ),
    [LimitKeyEnum.MAX_VENUE_ACTIVE_EVENTS]: 'venue',
    [LimitKeyEnum.MAX_VENUE_GUEST_LIST_SIZE]: 'venue',
    [LimitKeyEnum.MAX_EXPERIENCE_DEPARTURES]: 'experience'
};

/** Resolve the vertical a limit offer may use. Shared limits require the call-site vertical. */
export function resolveLimitAddonVertical(input: {
    readonly limitKey: string;
    readonly vertical?: CapVertical;
}): CapVertical | null {
    const mapped = LIMIT_KEY_VERTICAL[input.limitKey];
    if (mapped) return input.vertical && input.vertical !== mapped ? null : mapped;
    if (
        input.limitKey === LimitKeyEnum.MAX_ACTIVE_PROMOTIONS &&
        (input.vertical === 'venue' || input.vertical === 'experience')
    ) {
        return input.vertical;
    }
    return null;
}

/** A catalog offer the limit hit can be raised with, plus the vertical it is bought on. */
export interface LimitAddonOffer extends CapAddonOffer {
    readonly vertical: CapVertical;
}

/**
 * Picks the add-on offered when a plan limit is hit (HOS-2677): a saleable catalog offer that is
 * compatible with the limit's vertical AND grants that limit key. When several qualify the
 * cheapest leads (ties by slug, so the answer is stable). `null` when none exists, or when the
 * limit key belongs to no vertical: the caller then offers the plan change alone.
 *
 * @param input.offers - The catalog offers (`billingAddonApi.offers()` items).
 * @param input.limitKey - The limit key the API reported.
 * @param input.vertical - Call-site vertical; required for limits shared by verticals.
 * @returns The add-on to offer, or `null`.
 */
export function findLimitAddonOffer(input: {
    readonly offers: readonly CapAddonCatalogOffer[];
    readonly limitKey: string;
    readonly vertical?: CapVertical;
}): LimitAddonOffer | null {
    const { offers, limitKey } = input;
    const vertical = resolveLimitAddonVertical({ limitKey, vertical: input.vertical });
    if (!vertical) return null;
    const [best] = purchasableOffers(offers)
        .filter(
            (offer) =>
                offer.compatibleVerticals.includes(vertical) && offer.grantedKeys.includes(limitKey)
        )
        .sort((a, b) => a.price - b.price || a.slug.localeCompare(b.slug));
    return best
        ? {
              slug: best.slug,
              name: best.name,
              price: best.price,
              currency: best.currency,
              vertical
          }
        : null;
}

/**
 * Picks the add-on offered at the publishing cap of a vertical: `findLimitAddonOffer` for that
 * vertical's cap limit key. `null` when none exists: the caller then offers the plan change alone.
 *
 * @param input.offers - The catalog offers (`billingAddonApi.offers()` items).
 * @param input.vertical - The vertical whose cap was hit.
 * @returns The add-on to offer, or `null`.
 */
export function findCapAddonOffer(input: {
    readonly offers: readonly CapAddonCatalogOffer[];
    readonly vertical: CapVertical;
}): CapAddonOffer | null {
    const found = findLimitAddonOffer({
        offers: input.offers,
        limitKey: PUBLISH_CAP_LIMIT_KEY[input.vertical],
        vertical: input.vertical
    });
    return found
        ? { slug: found.slug, name: found.name, price: found.price, currency: found.currency }
        : null;
}

/**
 * Where the cap add-on is bought: the add-on purchase section of the vertical on the
 * «Complementos» tab (HOS-2698 moved the purchase there from the subscription page).
 *
 * @param input.locale - The page locale.
 * @param input.vertical - The vertical.
 * @param input.slug - Optional catalog slug to preselect on the purchase screen.
 * @returns The URL with the optional product query and section anchor.
 */
export function capAddonHref(input: {
    readonly locale: SupportedLocale;
    readonly vertical: CapVertical;
    readonly slug?: string;
}): string {
    const base = buildUrl({ locale: input.locale, path: 'mi-cuenta/complementos' });
    const query = input.slug ? `?product=${encodeURIComponent(input.slug)}` : '';
    return `${base}${query}#addons-${input.vertical}`;
}
