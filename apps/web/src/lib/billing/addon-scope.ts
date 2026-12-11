/**
 * What an add-on applies to and how (HOS-2988): the pure decisions behind the scope badge of the
 * unified add-on store and of the active list. Nothing here knows a vertical by name; the
 * verticals come from the catalog rows (`compatibleVerticals`) and the canonical `VerticalEnum`.
 *
 * @module lib/billing/addon-scope
 */

import { VERTICAL_OWNS_PUBLICATIONS, VerticalEnum } from '@repo/schemas';

/** The add-on scopes the API reports. */
export type AddonScopeType = 'LISTING' | 'VERTICAL_SUBSCRIPTION' | 'USER' | 'GLOBAL';

/** How an add-on is attached: to one listing, to a subscription, or to the whole account. */
export type AddonScopeHow = 'listing' | 'subscription' | 'account';

/** What an add-on applies to: every vertical, or a (possibly empty) list of them. */
export type AddonScopeAppliesTo =
    | { readonly kind: 'all' }
    | { readonly kind: 'verticals'; readonly verticals: readonly string[] };

/** The two facts a scope badge says. */
export interface AddonScopeDescription {
    /** How it attaches. */
    readonly how: AddonScopeHow;
    /** Which verticals it covers. */
    readonly appliesTo: AddonScopeAppliesTo;
}

/**
 * The verticals add-ons are sold for: the ones that own publications, from the canonical
 * `VERTICAL_OWNS_PUBLICATIONS` rule. An add-on covering all of them reads «all verticals», in the
 * store and in the active list alike.
 */
export const ADDON_STORE_VERTICALS: readonly string[] = Object.values(VerticalEnum).filter(
    (vertical) => VERTICAL_OWNS_PUBLICATIONS[vertical]
);

const HOW_BY_SCOPE: Readonly<Record<AddonScopeType, AddonScopeHow>> = {
    LISTING: 'listing',
    VERTICAL_SUBSCRIPTION: 'subscription',
    USER: 'account',
    GLOBAL: 'account'
};

/**
 * Describe a scope as the badge needs it. «All» when the scope is `GLOBAL`, or when the add-on
 * covers every vertical add-ons are sold for (`allVerticals`, see {@link ADDON_STORE_VERTICALS};
 * it needs at least two to mean anything). An add-on whose list is
 * empty (an orphaned listing add-on that fits several verticals) promises no vertical.
 *
 * @param input.scopeType - The add-on scope.
 * @param input.verticals - The verticals it applies to (catalog or resolved by the API).
 * @param input.allVerticals - Every vertical add-ons are sold for.
 * @returns The how and the applies-to of the badge.
 */
export function describeAddonScope(input: {
    readonly scopeType: AddonScopeType;
    readonly verticals: readonly string[];
    readonly allVerticals: readonly string[];
}): AddonScopeDescription {
    const verticals = [...new Set(input.verticals)];
    const coversAll =
        input.allVerticals.length > 1 &&
        input.allVerticals.every((vertical) => verticals.includes(vertical));
    return {
        how: HOW_BY_SCOPE[input.scopeType],
        appliesTo:
            input.scopeType === 'GLOBAL' || coversAll
                ? { kind: 'all' }
                : { kind: 'verticals', verticals }
    };
}

/** The verticals of a set of add-ons, distinct, in the canonical `VerticalEnum` order. */
export function storeVerticals(input: {
    readonly verticalLists: readonly (readonly string[])[];
}): string[] {
    const seen = new Set(input.verticalLists.flat());
    const canonical: string[] = Object.values(VerticalEnum);
    return [
        ...canonical.filter((vertical) => seen.has(vertical)),
        ...[...seen].filter((vertical) => !canonical.includes(vertical))
    ];
}

/**
 * D-5 order of the store: the add-ons that apply to a vertical where the account holds a plan
 * first, then by ascending price. Stable: equal offers keep the order the API gave them.
 *
 * @param input.offers - The offers to order (not mutated).
 * @param input.accountVerticals - The account's verticals, or `null` when unknown (all apply).
 * @returns A new, ordered array.
 */
export function orderAddonOffers<
    T extends { readonly price: number; readonly compatibleVerticals: readonly string[] }
>(input: {
    readonly offers: readonly T[];
    readonly accountVerticals: readonly string[] | null;
}): T[] {
    const { accountVerticals } = input;
    const applies = (offer: T): boolean =>
        accountVerticals === null ||
        offer.compatibleVerticals.length === 0 ||
        offer.compatibleVerticals.some((vertical) => accountVerticals.includes(vertical));
    return input.offers
        .map((offer, index) => ({ offer, index, applies: applies(offer) }))
        .sort(
            (a, b) =>
                Number(b.applies) - Number(a.applies) ||
                a.offer.price - b.offer.price ||
                a.index - b.index
        )
        .map((entry) => entry.offer);
}

/** The offers that apply to one vertical; `null` means no vertical filter. */
export function filterOffersByVertical<
    T extends { readonly compatibleVerticals: readonly string[] }
>(input: { readonly offers: readonly T[]; readonly vertical: string | null }): T[] {
    const { vertical } = input;
    return vertical === null
        ? [...input.offers]
        : input.offers.filter((offer) => offer.compatibleVerticals.includes(vertical));
}

const VERTICAL_ANCHOR_PREFIX = '#addons-';

/**
 * D-3: the vertical a link asks the store to open on. `?vertical=<slug>` wins; the legacy
 * `#addons-<slug>` anchor of the cap offers resolves to the same filter. A slug the store does
 * not sell add-ons for is ignored (the store opens unfiltered).
 *
 * @param input.search - `location.search`.
 * @param input.hash - `location.hash`.
 * @param input.available - The verticals the store has chips for.
 * @returns The vertical to preselect, or `null`.
 */
export function verticalFromLocation(input: {
    readonly search: string;
    readonly hash: string;
    readonly available: readonly string[];
}): string | null {
    const fromQuery = new URLSearchParams(input.search).get('vertical');
    const fromHash = input.hash.startsWith(VERTICAL_ANCHOR_PREFIX)
        ? input.hash.slice(VERTICAL_ANCHOR_PREFIX.length)
        : null;
    const wanted = fromQuery ?? fromHash;
    return wanted !== null && input.available.includes(wanted) ? wanted : null;
}
