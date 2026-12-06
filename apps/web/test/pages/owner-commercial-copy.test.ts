// @vitest-environment node

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import enBilling from '../../../../packages/i18n/src/locales/en/billing.json';
import enFaq from '../../../../packages/i18n/src/locales/en/faq.json';
import enListing from '../../../../packages/i18n/src/locales/en/listing.json';
import esFaq from '../../../../packages/i18n/src/locales/es/faq.json';
import esListing from '../../../../packages/i18n/src/locales/es/listing.json';
import ptFaq from '../../../../packages/i18n/src/locales/pt/faq.json';
import ptListing from '../../../../packages/i18n/src/locales/pt/listing.json';

describe('HOS-2341 owner reviews FAQ', () => {
    it.each([
        {
            locale: 'es',
            faq: esFaq,
            section: 'Reseñas recibidas',
            gate: /si tu plan permite responder/i
        },
        {
            locale: 'en',
            faq: enFaq,
            section: 'Received reviews',
            gate: /if your plan allows replies/i
        },
        {
            locale: 'pt',
            faq: ptFaq,
            section: 'Avaliações recebidas',
            gate: /se seu plano permitir respostas/i
        }
    ])('points $locale hosts to received reviews and explains the reply gate', ({
        faq,
        section,
        gate
    }) => {
        const { answer } = faq.categories.owners.items.manageReviews;
        expect(answer).toContain(section);
        expect(answer).toMatch(gate);
    });
});

describe('HOS-2708 presentation analytics', () => {
    it.each([
        'comer-y-salir',
        'experiencias'
    ])('shows basic totals on %s without daily promises', (page) => {
        const source = readFileSync(
            new URL(`../../src/pages/[lang]/presentacion/${page}/index.astro`, import.meta.url),
            'utf8'
        );
        expect(source).not.toMatch(/(?<!Horarios )día por día/i);
        expect(source).toContain("t('listing.presentation.basicViewTotals')");
    });

    it.each([
        { locale: 'es', listing: esListing, totals: /totales.*7 y 30 días/i },
        { locale: 'en', listing: enListing, totals: /totals.*7 and 30 days/i },
        { locale: 'pt', listing: ptListing, totals: /totais.*7 e 30 dias/i }
    ])('states both rolling windows in $locale', ({ listing, totals }) => {
        expect(listing).toHaveProperty(
            'presentation.basicViewTotals',
            expect.stringMatching(totals)
        );
    });
});

describe('HOS-986 venue wording', () => {
    it.each([
        'visibility-boost-venue-7d',
        'visibility-boost-venue-30d'
    ] as const)('addresses every kind of venue in %s', (slug) => {
        expect(enBilling.addon[slug].description).toMatch(/your venue/i);
    });

    it('uses the localized publish label in the kit gallery venue example', () => {
        const source = readFileSync(
            new URL(
                '../../src/components/account/kit-gallery/KitGalleryFeedback.tsx',
                import.meta.url
            ),
            'utf8'
        );
        expect(source).not.toContain('Publicá tu restaurante');
        expect(source).toContain("description: t('pricing.index.cards.venue.title')");
    });
});
