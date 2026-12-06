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
    const readPresentation = (page: 'comer-y-salir' | 'experiencias') =>
        readFileSync(
            new URL(`../../src/pages/[lang]/presentacion/${page}/index.astro`, import.meta.url),
            'utf8'
        );

    describe.each(['comer-y-salir', 'experiencias'] as const)('%s', (page) => {
        it('shows the Spanish totals directly in the page copy', () => {
            const source = readPresentation(page);
            expect(source).toContain(
                '<span>Consultá los totales de visitas y visitantes únicos de tu ficha en los últimos 7 y 30 días.</span>'
            );
            expect(source).not.toContain('listing.presentation.basicViewTotals');
            expect(source).not.toMatch(/(?<!Horarios )día por día/i);
        });

        it('documents when to restore the daily views copy', () => {
            const docblock = readPresentation(page).split('*/', 1)[0];
            expect(docblock).toMatch(/7- and 30-day totals until HOS-1193 ships/);
            expect(docblock).toMatch(/restore the daily views copy/);
        });
    });

    it.each([
        { locale: 'es', listing: esListing },
        { locale: 'en', listing: enListing },
        { locale: 'pt', listing: ptListing }
    ])('keeps the Spanish-only presentation key out of the $locale catalog', ({ listing }) => {
        expect(listing).not.toHaveProperty('presentation.basicViewTotals');
    });

    it('explains that experiences do not show visitor origins or prior searches', () => {
        expect(readPresentation('experiencias')).toContain(
            'De qué destino venían o qué buscaron antes, todavía no.'
        );
    });

    it('explains that venue totals do not show menu section interest or visitor origins', () => {
        expect(readPresentation('comer-y-salir')).toContain(
            'Todavía no podés ver qué sección de la carta se mira más ni de qué destino venían quienes entraron.'
        );
    });

    it('keeps detailed venue analytics in the roadmap', () => {
        const roadmap = readPresentation('comer-y-salir').split('<h2>Lo que se viene</h2>')[1];
        expect(roadmap?.split('</section>', 1)[0]).toContain(
            '<strong>Estadísticas más detalladas.</strong> Qué sección de la carta se mira más y de qué parte del sitio venía el que llegó.'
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
