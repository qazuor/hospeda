/**
 * @file PriceSpecificationJsonLd.test.ts
 * @description Source-based unit tests for PriceSpecificationJsonLd.astro.
 *
 * SPEC-096 / REQ-096-41 (T-052), reworked by HOS-3152: the component no longer
 * builds the schema.org shape itself (that is `buildPlanOffersJsonLd`, unit
 * tested in `test/lib/seo/plan-offer-jsonld.test.ts`). What is asserted here is
 * the wiring that the builder cannot see: the catalogue plans go in untouched,
 * and the page URL comes from the configured site origin, never the request.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTranslations } from '../../../src/lib/i18n';

const src = readFileSync(
    resolve(__dirname, '../../../src/components/seo/PriceSpecificationJsonLd.astro'),
    'utf8'
);

describe('PriceSpecificationJsonLd.astro', () => {
    it('delegates rendering to the JsonLd wrapper', () => {
        expect(src).toContain("import JsonLd from './JsonLd.astro'");
    });

    it('takes the catalogue plans, the price mode and the page path', () => {
        expect(src).toContain('readonly plans: readonly PublicPlanData[]');
        expect(src).toContain('readonly priceMode: PricingPriceMode');
        expect(src).toContain('readonly pagePath: string');
        expect(src).toContain('readonly describePlan: (plan: PublicPlanData) => PlanOfferText');
    });

    it('builds the Offers through buildPlanOffersJsonLd', () => {
        expect(src).toMatch(/buildPlanOffersJsonLd\(\{[\s\S]*?plans,[\s\S]*?priceMode,/);
    });

    it('names each cycle Offer through the billing.planOffer i18n keys in the request locale (HOS-3191)', () => {
        expect(src).toContain('createTranslations(Astro.locals.locale as SupportedLocale)');
        expect(src).toMatch(
            /nameCycleOffer: \(\{ planName, cycle \}\) =>\s*t\(`billing\.planOffer\.name\.\$\{cycle\}`, undefined, \{ plan: planName \}\)/
        );
    });

    it.each([
        ['es', 'Pro — mensual', 'Pro — anual'],
        ['en', 'Pro — monthly', 'Pro — yearly'],
        ['pt', 'Pro — mensal', 'Pro — anual']
    ] as const)('resolves both cycle Offer names in %s', (locale, monthly, annual) => {
        const { t } = createTranslations(locale);

        expect(t('billing.planOffer.name.monthly', undefined, { plan: 'Pro' })).toBe(monthly);
        expect(t('billing.planOffer.name.annual', undefined, { plan: 'Pro' })).toBe(annual);
    });

    it('derives the page URL from the configured site URL, never the request', () => {
        expect(src).toContain('const siteUrl = getSiteUrl();');
        expect(src).toContain('pageUrl: buildCanonicalUrl({ path: pagePath, siteUrl })');
        expect(src).not.toMatch(/Astro\.(url|site)/);
    });

    it('renders nothing when the builder has nothing to publish', () => {
        expect(src).toContain('{data && <JsonLd data={data} />}');
    });
});
