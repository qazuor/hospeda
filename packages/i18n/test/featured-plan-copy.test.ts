import { describe, expect, it } from 'vitest';
import enBilling from '../src/locales/en/billing.json';
import esAdmin from '../src/locales/es/admin-billing.json';
import esBilling from '../src/locales/es/billing.json';
import ptBilling from '../src/locales/pt/billing.json';

const locales = [
    { locale: 'es', billing: esBilling },
    { locale: 'en', billing: enBilling },
    { locale: 'pt', billing: ptBilling }
] as const;
const featuredPattern = /destacad|featured|destaque/iu;

describe('HOS-2943 featured plan copy', () => {
    it.each(locales)('does not promise featured on any Pro plan: $locale', ({ billing }) => {
        for (const slug of ['owner-pro', 'venue-pro', 'experience-pro'] as const) {
            expect(billing.plan[slug].description).not.toMatch(featuredPattern);
        }
    });

    it('does not promise featured on the Pro plan in the admin panel, which is only in es', () => {
        expect(esAdmin.plans.descriptions['owner-pro']).not.toMatch(featuredPattern);
    });

    it.each(locales)('keeps featured explicit on accommodation Premium: $locale', ({ billing }) => {
        expect(billing.plan['owner-premium'].description).toMatch(featuredPattern);
    });
});
