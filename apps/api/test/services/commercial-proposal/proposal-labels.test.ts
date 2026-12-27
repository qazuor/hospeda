/**
 * HOS-3283: every name a proposal prints comes from `@repo/i18n` in its language.
 */
import { trans } from '@repo/i18n';
import { CATALOG_KEY_DEFINITIONS, COMMERCIAL_PROPOSAL_LOCALES, VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { createProposalLabelResolver } from '../../../src/services/commercial-proposal/proposal-labels';

const labels = createProposalLabelResolver();

const commercial = CATALOG_KEY_DEFINITIONS.filter((d) => d.keyClass === 'COMMERCIAL');
const commercialEntitlements = commercial.filter((d) => d.kind === 'entitlement').map((d) => d.key);
const commercialLimits = commercial.filter((d) => d.kind === 'limit').map((d) => d.key);

describe('proposal labels: every commercial catalog key is translated', () => {
    it('covers the whole commercial catalog', () => {
        expect(commercialEntitlements.length).toBeGreaterThanOrEqual(70);
        expect(commercialLimits.length).toBeGreaterThanOrEqual(30);
    });

    it.each(COMMERCIAL_PROPOSAL_LOCALES)('names every commercial feature in %s', (locale) => {
        const missing = commercialEntitlements.filter(
            (key) => !trans[locale]?.[`billing.entitlement.${key}`]?.trim()
        );

        expect(missing).toEqual([]);
        for (const key of commercialEntitlements) {
            expect(
                labels.entitlementLabel({ vertical: VerticalEnum.ACCOMMODATION, key, locale })
            ).toBe(trans[locale]?.[`billing.entitlement.${key}`]?.trim());
        }
    });

    it.each(COMMERCIAL_PROPOSAL_LOCALES)('names every commercial limit in %s', (locale) => {
        const missing = commercialLimits.filter(
            (key) => !trans[locale]?.[`billing.comparison.limitLabel.${key}`]?.trim()
        );

        expect(missing).toEqual([]);
        for (const key of commercialLimits) {
            expect(labels.limitLabel({ key, locale })).toBe(
                trans[locale]?.[`billing.comparison.limitLabel.${key}`]?.trim()
            );
        }
    });
});

describe('proposal labels: exact values per language', () => {
    it.each([
        [
            'es',
            'Profesional',
            'Publicar alojamientos',
            'Alojamientos publicados',
            'Pack de fotos extra (+20 fotos)'
        ],
        [
            'en',
            'Professional',
            'Publish accommodations',
            'Published accommodations',
            'Extra Photos Pack (+20 photos)'
        ],
        [
            'pt',
            'Profissional',
            'Publicar hospedagens',
            'Hospedagens publicadas',
            'Pacote de fotos extras (+20 fotos)'
        ]
    ] as const)('resolves plan, feature, limit and add-on in %s', (locale, plan, feature, limit, addon) => {
        expect(labels.planName({ slug: 'owner-pro', fallback: 'ROW NAME', locale })).toBe(plan);
        expect(
            labels.entitlementLabel({
                vertical: VerticalEnum.ACCOMMODATION,
                key: 'publish_accommodations',
                locale
            })
        ).toBe(feature);
        expect(labels.limitLabel({ key: 'max_accommodations', locale })).toBe(limit);
        expect(labels.addonName({ slug: 'extra-photos-20', fallback: 'ROW NAME', locale })).toBe(
            addon
        );
    });

    it.each([
        ['es', 'Consultas de IA sobre tu local'],
        ['en', 'AI answers about your venue listing'],
        ['pt', 'Consultas de IA sobre o seu local']
    ] as const)('prefers the vertical variant of a feature in %s', (locale, expected) => {
        expect(
            labels.entitlementLabel({ vertical: VerticalEnum.VENUE, key: 'ai_chat', locale })
        ).toBe(expected);
    });

    it('uses the shared feature name for a vertical without a variant', () => {
        expect(
            labels.entitlementLabel({
                vertical: VerticalEnum.ACCOMMODATION,
                key: 'ai_chat',
                locale: 'en'
            })
        ).toBe('Ask about your listing (AI)');
    });
});

describe('proposal labels: fallbacks', () => {
    it('falls back to the catalog row name for an unknown plan and add-on', () => {
        expect(labels.planName({ slug: 'no-such-plan', fallback: 'Plan Fila', locale: 'pt' })).toBe(
            'Plan Fila'
        );
        expect(
            labels.addonName({ slug: 'no-such-addon', fallback: 'Extra Fila', locale: 'en' })
        ).toBe('Extra Fila');
    });

    it('humanizes an unknown feature and limit key', () => {
        expect(
            labels.entitlementLabel({
                vertical: VerticalEnum.VENUE,
                key: 'brand_new_feature',
                locale: 'en'
            })
        ).toBe('Brand new feature');
        expect(labels.limitLabel({ key: 'max_new_things', locale: 'es' })).toBe('Max new things');
    });
});
