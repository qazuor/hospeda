/**
 * @file plan-offer-jsonld.ts
 * @description The structured data of a public pricing page (HOS-3152): one
 * schema.org `Service` per page whose `offers` hold one `Offer` per sellable
 * plan, each with its monthly and (when sold) annual recurring price.
 *
 * ## Every amount comes from the catalogue the cards render
 *
 * The input is the SAME `PublicPlanData[]` the page hands `PricingCardsGrid`
 * (`fetchAudiencePlans`), so an operator's price edit in admin changes the
 * card and the structured data in the same render. There is no amount in this
 * file: only the cents-to-pesos conversion schema.org requires.
 *
 * ## The published price is the list price
 *
 * Every discount Hospeda sells is a promo CODE redeemed per subscription
 * (`promo_code` / `promo_redemption`). No discount applies to a visitor who
 * types nothing, so the catalogue amount is what that visitor is charged.
 *
 * ## What is never published
 *
 * - A plan without a positive, finite monthly amount (the tourist free tier,
 *   a malformed row): an `Offer` at `0` would advertise a price nobody pays.
 * - An annual amount that is absent, zero or not finite: that plan is
 *   monthly-only, exactly as the card says.
 * - Anything at all on a `consult` page (price on request) or when no plan
 *   qualifies, which includes a failed catalogue read (`fetchAudiencePlans`
 *   returns `[]`). The caller then renders no block.
 */

import type { PublicPlanData } from '../billing/fetch-plans';
import type { PricingPriceMode } from '../billing/price-on-request-audiences';
import { buildOrganizationIdentity } from './entity-jsonld';

/** ISO 4217 currency of every amount in the plan catalogue. */
export const PLAN_OFFER_CURRENCY = 'ARS';

/** The catalogue stores amounts in cents; schema.org `price` is in major units. */
const CENTS_PER_UNIT = 100;

/** UN/CEFACT Common Code of each billing cycle the catalogue sells. */
export const PLAN_BILLING_UNIT_CODE = {
    monthly: 'MON',
    annual: 'ANN'
} as const;

/** Localized, user-facing texts of one plan (the ones its card shows). */
export interface PlanOfferText {
    readonly name: string;
    readonly description: string;
}

/** Input of {@link buildPlanOffersJsonLd}. */
export interface BuildPlanOffersJsonLdInput {
    /** The page's catalogue plans, as rendered by its cards. */
    readonly plans: readonly PublicPlanData[];
    /** Resolves a plan's visible name and description (never the raw API prose). */
    readonly describePlan: (plan: PublicPlanData) => PlanOfferText;
    /** Whether the page shows amounts (`amount`) or withholds them (`consult`). */
    readonly priceMode: PricingPriceMode;
    /** Absolute canonical URL of the pricing page. */
    readonly pageUrl: string;
    /** The configured public site URL (`getSiteUrl()`), for the Organization `@id`. */
    readonly siteUrl: string;
    /** Name of the service the page sells (its title). */
    readonly name: string;
}

/** Converts a catalogue amount to a publishable price, or `undefined` when it must not be published. */
function toPublishablePrice(cents: number | null | undefined): number | undefined {
    if (typeof cents !== 'number' || !Number.isFinite(cents) || cents <= 0) return undefined;
    return cents / CENTS_PER_UNIT;
}

/** One recurring price: `price` ARS per one `unitCode` period. */
function buildUnitPriceSpecification({
    price,
    unitCode
}: {
    readonly price: number;
    readonly unitCode: string;
}) {
    return {
        '@type': 'UnitPriceSpecification',
        price,
        priceCurrency: PLAN_OFFER_CURRENCY,
        unitCode,
        referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitCode }
    };
}

/**
 * Builds the pricing page's `Service` node with one `Offer` per publishable plan.
 *
 * Each `Offer` carries the monthly amount as its `price` and one
 * `UnitPriceSpecification` per billing cycle the plan sells (monthly, plus
 * annual when the catalogue has one). Hospeda's Organization is the `seller`
 * and the `provider`, with the same `@id` the HOS-3084 graph uses. Its name
 * and URL travel with it because the full Organization node is only emitted
 * on the home page, and a bare `@id` here would be a dangling reference.
 *
 * @param input - See {@link BuildPlanOffersJsonLdInput}.
 * @returns The JSON-LD object, or `undefined` when there is nothing truthful to publish.
 */
export function buildPlanOffersJsonLd({
    plans,
    describePlan,
    priceMode,
    pageUrl,
    siteUrl,
    name
}: BuildPlanOffersJsonLdInput): Record<string, unknown> | undefined {
    if (priceMode !== 'amount') return undefined;

    const { logo: _logo, ...identity } = buildOrganizationIdentity({ siteUrl });
    const organization = { '@type': 'Organization', ...identity };

    const offers = plans.flatMap((plan) => {
        const monthly = toPublishablePrice(plan.monthlyPriceArs);
        if (monthly === undefined) return [];
        const annual = toPublishablePrice(plan.annualPriceArs);
        const text = describePlan(plan);
        return [
            {
                '@type': 'Offer',
                '@id': `${pageUrl}#offer-${plan.slug}`,
                name: text.name,
                description: text.description,
                url: pageUrl,
                price: monthly,
                priceCurrency: PLAN_OFFER_CURRENCY,
                seller: organization,
                priceSpecification: [
                    buildUnitPriceSpecification({
                        price: monthly,
                        unitCode: PLAN_BILLING_UNIT_CODE.monthly
                    }),
                    ...(annual === undefined
                        ? []
                        : [
                              buildUnitPriceSpecification({
                                  price: annual,
                                  unitCode: PLAN_BILLING_UNIT_CODE.annual
                              })
                          ])
                ]
            }
        ];
    });

    if (offers.length === 0) return undefined;

    return {
        '@context': 'https://schema.org',
        '@type': 'Service',
        '@id': `${pageUrl}#service`,
        name,
        url: pageUrl,
        provider: organization,
        offers
    };
}
