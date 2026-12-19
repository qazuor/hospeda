import { describe, expect, it } from 'vitest';
import enAdmin from '../src/locales/en/admin-billing.json';
import enBilling from '../src/locales/en/billing.json';
import esAdmin from '../src/locales/es/admin-billing.json';
import esBilling from '../src/locales/es/billing.json';
import ptAdmin from '../src/locales/pt/admin-billing.json';
import ptBilling from '../src/locales/pt/billing.json';

const locales = [
    { locale: 'es', billing: esBilling, admin: esAdmin },
    { locale: 'en', billing: enBilling, admin: enAdmin },
    { locale: 'pt', billing: ptBilling, admin: ptAdmin }
] as const;
const featuredPattern = /destacad|featured|destaque/iu;

describe('HOS-2943 featured plan copy', () => {
    it.each(locales)('does not promise featured on any Pro plan: $locale', ({ billing, admin }) => {
        for (const slug of ['owner-pro', 'venue-pro', 'experience-pro'] as const) {
            expect(billing.plan[slug].description).not.toMatch(featuredPattern);
        }
        expect(admin.plans.descriptions['owner-pro']).not.toMatch(featuredPattern);
    });

    it.each(locales)('keeps featured explicit on accommodation Premium: $locale', ({ billing }) => {
        expect(billing.plan['owner-premium'].description).toMatch(featuredPattern);
    });
});
