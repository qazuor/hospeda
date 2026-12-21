/**
 * @file plan-offer-jsonld.test.ts
 * @description Unit tests for the pricing pages' Offer builder (HOS-3152).
 *
 * Every amount asserted here is DERIVED from the fixture, never typed twice:
 * the point under test is that the structured data reads the catalogue plans
 * the cards render, so a price edit reaches both.
 */

import { describe, expect, it } from 'vitest';
import type { PublicPlanData } from '../../../src/lib/billing/fetch-plans';
import { buildOrganizationIdentity } from '../../../src/lib/seo/entity-jsonld';
import {
    type BuildPlanOffersJsonLdInput,
    buildPlanOffersJsonLd
} from '../../../src/lib/seo/plan-offer-jsonld';

const SITE_URL = 'https://hospeda.example';
const PAGE_URL = `${SITE_URL}/es/planes/anfitriones/precios/`;
const IDENTITY = buildOrganizationIdentity({ siteUrl: SITE_URL });
const ORGANIZATION_ID = IDENTITY['@id'];
/** The Organization as every node references it: the graph `@id` plus enough to not dangle. */
const ORGANIZATION = {
    '@type': 'Organization',
    '@id': ORGANIZATION_ID,
    name: IDENTITY.name,
    url: IDENTITY.url
};

/** A catalogue plan as `fetchAudiencePlans` returns it. */
function plan(overrides: Partial<PublicPlanData> & Pick<PublicPlanData, 'slug'>): PublicPlanData {
    return {
        id: `id-${overrides.slug}`,
        vertical: 'accommodation',
        name: `Internal ${overrides.slug}`,
        description: 'internal prose',
        category: 'owner',
        monthlyPriceArs: 1_234_500,
        annualPriceArs: null,
        hasTrial: false,
        trialDays: 0,
        sortOrder: 1,
        isActive: true,
        inheritsTouristVip: false,
        entitlements: [],
        limits: {},
        ...overrides
    };
}

const BASICO = plan({
    slug: 'owner-basico',
    monthlyPriceArs: 1_500_000,
    annualPriceArs: 15_000_000
});
const PRO = plan({ slug: 'owner-pro', monthlyPriceArs: 2_990_000, annualPriceArs: null });

function build(overrides: Partial<BuildPlanOffersJsonLdInput> = {}) {
    return buildPlanOffersJsonLd({
        plans: [BASICO, PRO],
        describePlan: (p) => ({ name: `Visible ${p.slug}`, description: `About ${p.slug}` }),
        priceMode: 'amount',
        pageUrl: PAGE_URL,
        siteUrl: SITE_URL,
        name: 'Planes para anfitriones',
        ...overrides
    });
}

type OfferNode = {
    readonly '@id': string;
    readonly name: string;
    readonly description: string;
    readonly price: number;
    readonly priceCurrency: string;
    readonly url: string;
    readonly seller: Record<string, unknown>;
    readonly priceSpecification: ReadonlyArray<{
        readonly '@type': string;
        readonly price: number;
        readonly priceCurrency: string;
        readonly unitCode: string;
        readonly referenceQuantity: { readonly value: number; readonly unitCode: string };
    }>;
};

function offersOf(data: Record<string, unknown> | undefined): readonly OfferNode[] {
    return (data?.offers ?? []) as readonly OfferNode[];
}

describe('buildPlanOffersJsonLd', () => {
    it('wraps the offers in a Service provided by the Organization of the @id graph', () => {
        // Arrange / Act
        const data = build();

        // Assert
        expect(data).toMatchObject({
            '@context': 'https://schema.org',
            '@type': 'Service',
            '@id': `${PAGE_URL}#service`,
            name: 'Planes para anfitriones',
            url: PAGE_URL,
            provider: ORGANIZATION
        });
        expect(ORGANIZATION_ID).toBe(`${SITE_URL}/#organization`);
    });

    it('publishes one Offer per plan, priced in pesos from the catalogue cents', () => {
        const offers = offersOf(build());

        expect(offers.map((o) => o['@id'])).toEqual([
            `${PAGE_URL}#offer-${BASICO.slug}`,
            `${PAGE_URL}#offer-${PRO.slug}`
        ]);
        expect(offers.map((o) => o.price)).toEqual([
            BASICO.monthlyPriceArs / 100,
            PRO.monthlyPriceArs / 100
        ]);
    });

    it('uses the visible plan texts, never the raw API name', () => {
        const [first] = offersOf(build());

        expect(first?.name).toBe(`Visible ${BASICO.slug}`);
        expect(first?.description).toBe(`About ${BASICO.slug}`);
        expect(JSON.stringify(build())).not.toContain('Internal ');
    });

    it('prices every offer in ARS with the Organization as seller and the page as url', () => {
        for (const offer of offersOf(build())) {
            expect(offer.priceCurrency).toBe('ARS');
            expect(offer.seller).toEqual(ORGANIZATION);
            expect(offer.url).toBe(PAGE_URL);
            for (const spec of offer.priceSpecification) {
                expect(spec.priceCurrency).toBe('ARS');
            }
        }
    });

    it('states the monthly period and adds the annual one only when the plan sells it', () => {
        const [basico, pro] = offersOf(build());

        expect(basico?.priceSpecification).toEqual([
            {
                '@type': 'UnitPriceSpecification',
                price: BASICO.monthlyPriceArs / 100,
                priceCurrency: 'ARS',
                unitCode: 'MON',
                referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitCode: 'MON' }
            },
            {
                '@type': 'UnitPriceSpecification',
                price: (BASICO.annualPriceArs ?? Number.NaN) / 100,
                priceCurrency: 'ARS',
                unitCode: 'ANN',
                referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitCode: 'ANN' }
            }
        ]);
        expect(pro?.priceSpecification.map((s) => s.unitCode)).toEqual(['MON']);
    });

    it('follows a catalogue price change without any other edit', () => {
        const raised = { ...PRO, monthlyPriceArs: PRO.monthlyPriceArs + 100_000 };

        const [, offer] = offersOf(build({ plans: [BASICO, raised] }));

        expect(offer?.price).toBe(raised.monthlyPriceArs / 100);
    });

    it('omits a free plan instead of publishing a zero price', () => {
        const free = plan({ slug: 'tourist-free', monthlyPriceArs: 0 });

        const offers = offersOf(build({ plans: [free, PRO] }));

        expect(offers.map((o) => o['@id'])).toEqual([`${PAGE_URL}#offer-${PRO.slug}`]);
        expect(offers.every((o) => o.price > 0)).toBe(true);
    });

    it('omits a plan whose monthly amount is not a finite number', () => {
        const broken = plan({ slug: 'owner-broken', monthlyPriceArs: Number.NaN });
        const negative = plan({ slug: 'owner-negative', monthlyPriceArs: -1 });

        const offers = offersOf(build({ plans: [broken, negative, PRO] }));

        expect(offers).toHaveLength(1);
    });

    it('drops an annual amount of zero rather than advertising a free year', () => {
        const zeroAnnual = { ...PRO, annualPriceArs: 0 };

        const [offer] = offersOf(build({ plans: [zeroAnnual] }));

        expect(offer?.priceSpecification.map((s) => s.unitCode)).toEqual(['MON']);
    });

    it('publishes nothing when every plan is free', () => {
        expect(
            build({ plans: [plan({ slug: 'tourist-free', monthlyPriceArs: 0 })] })
        ).toBeUndefined();
    });

    it('publishes nothing when the catalogue read failed (empty plan list)', () => {
        expect(build({ plans: [] })).toBeUndefined();
    });

    it('publishes nothing on a price-on-request page, whatever the catalogue holds', () => {
        expect(build({ priceMode: 'consult' })).toBeUndefined();
    });
});
