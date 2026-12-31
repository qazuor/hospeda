/**
 * AlertDigestEmail Template Test Suite (SPEC-286 T-009)
 *
 * Covers the daily "alerts & offers" digest email template:
 * - Renders without throwing for price-drop-only, promo-offer-only, and
 *   empty payloads.
 * - Includes accommodation names, promotion titles, and CTA links.
 *
 * @module test/templates/alert-digest-email.test
 */

import { EMAIL_BUTTON_CLASS, EMAIL_BUTTON_SECONDARY_CLASS } from '@repo/email';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import {
    AlertDigestEmail,
    type AlertDigestEmailProps
} from '../../src/templates/alerts/AlertDigestEmail';
import type { PriceDropMatch, PromoOfferMatch } from '../../src/types/alert.types';

const SITE_URL = 'https://staging.example.test';

function makePriceDropMatch(overrides?: Partial<PriceDropMatch>): PriceDropMatch {
    return {
        alertId: 'alert-1',
        userId: 'user-1',
        accommodationId: 'accommodation-1',
        accommodationSlug: 'cabana-del-rio',
        accommodationName: 'Cabaña del Río',
        basePriceSnapshot: 500000,
        currentPrice: 425000,
        dropPercent: 15,
        currency: 'ARS',
        ...overrides
    };
}

function makePromoOfferMatch(overrides?: Partial<PromoOfferMatch>): PromoOfferMatch {
    return {
        promotionId: 'promo-1',
        accommodationId: 'accommodation-2',
        accommodationName: 'Posada del Litoral',
        accommodationSlug: 'posada-del-litoral',
        promotionTitle: '2x1 fin de semana largo',
        discountType: 'percentage',
        discountValue: 20,
        validUntil: null,
        ...overrides
    };
}

function makePayload(overrides?: Partial<AlertDigestEmailProps>): AlertDigestEmailProps {
    return {
        userId: 'user-1',
        userEmail: 'user@example.com',
        locale: 'es',
        priceDrop: [],
        promoOffers: [],
        siteUrl: SITE_URL,
        ...overrides
    };
}

describe('AlertDigestEmail', () => {
    describe('when priceDrop has items and promoOffers is empty', () => {
        const props = makePayload({ priceDrop: [makePriceDropMatch()] });

        it('should render without throwing', () => {
            // Arrange & Act
            const render = () => renderToStaticMarkup(AlertDigestEmail(props));

            // Assert
            expect(render).not.toThrow();
        });

        it('should include the accommodation name and drop percentage', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(AlertDigestEmail(props));

            // Assert
            expect(html).toContain('Cabaña del Río');
            expect(html).toContain('15%');
        });

        it('should include a CTA link built from the accommodation slug', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(AlertDigestEmail(props));

            // Assert
            expect(html).toContain('/alojamientos/cabana-del-rio');
        });

        it('should not render the promo-offer section', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(AlertDigestEmail(props));

            // Assert
            expect(html).not.toContain('Ofertas activas para vos');
        });
    });

    describe('when promoOffers has items and priceDrop is empty', () => {
        const props = makePayload({ promoOffers: [makePromoOfferMatch()] });

        it('should render without throwing', () => {
            // Arrange & Act
            const render = () => renderToStaticMarkup(AlertDigestEmail(props));

            // Assert
            expect(render).not.toThrow();
        });

        it('should include the accommodation name and promotion title', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(AlertDigestEmail(props));

            // Assert
            expect(html).toContain('Posada del Litoral');
            expect(html).toContain('2x1 fin de semana largo');
        });

        it('should include the discount description', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(AlertDigestEmail(props));

            // Assert
            expect(html).toContain('20% de descuento');
        });

        it('should show "Sin vencimiento" when validUntil is null', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(AlertDigestEmail(props));

            // Assert
            expect(html).toContain('Sin vencimiento');
        });

        it('should not render the price-drop section', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(AlertDigestEmail(props));

            // Assert
            expect(html).not.toContain('Bajó el precio de tus alojamientos guardados');
        });
    });

    describe('when both priceDrop and promoOffers have items', () => {
        const props = makePayload({
            priceDrop: [makePriceDropMatch()],
            promoOffers: [makePromoOfferMatch()]
        });

        it('should render both sections without throwing', () => {
            // Arrange & Act
            const render = () => renderToStaticMarkup(AlertDigestEmail(props));

            // Assert
            expect(render).not.toThrow();
            const html = render();
            expect(html).toContain('Cabaña del Río');
            expect(html).toContain('Posada del Litoral');
        });
    });

    describe('when both priceDrop and promoOffers are empty', () => {
        const props = makePayload();

        it('should render the fallback text without throwing or crashing', () => {
            // Arrange & Act
            const render = () => renderToStaticMarkup(AlertDigestEmail(props));

            // Assert
            expect(render).not.toThrow();
            const html = render();
            expect(html).toContain('No encontramos novedades');
        });

        it('should not render either section', () => {
            // Arrange & Act
            const html = renderToStaticMarkup(AlertDigestEmail(props));

            // Assert
            expect(html).not.toContain('Bajó el precio de tus alojamientos guardados');
            expect(html).not.toContain('Ofertas activas para vos');
        });
    });

    it('should always include the manage-alerts CTA', () => {
        // Arrange
        const props = makePayload({ priceDrop: [makePriceDropMatch()] });

        // Act
        const html = renderToStaticMarkup(AlertDigestEmail(props));

        // Assert
        expect(html).toContain('Administrar mis alertas');
        expect(html).toContain('/mi-cuenta/alertas');
    });

    it('should make each listing CTA the primary button and keep manage-alerts secondary', () => {
        // Arrange: a mail with no green button looked off next to the other mails.
        const props = makePayload({
            priceDrop: [makePriceDropMatch()],
            promoOffers: [makePromoOfferMatch()]
        });

        // Act
        const html = renderToStaticMarkup(AlertDigestEmail(props));
        const anchors = html.match(/<a [^>]*>/g) ?? [];
        const anchorFor = (fragment: string) =>
            anchors.filter((anchor) => anchor.includes(fragment));

        // Assert
        const listingCtas = [...anchorFor('cabana-del-rio'), ...anchorFor('posada-del-litoral')];
        expect(listingCtas).toHaveLength(2);
        for (const anchor of listingCtas) {
            expect(anchor).toContain(EMAIL_BUTTON_CLASS);
            expect(anchor).not.toContain(EMAIL_BUTTON_SECONDARY_CLASS);
        }
        const manage = anchorFor('/mi-cuenta/alertas');
        expect(manage).toHaveLength(1);
        expect(manage[0]).toContain(EMAIL_BUTTON_SECONDARY_CLASS);
    });

    describe.each([
        ['en', 'Manage my alerts', 'Your price drop and offer alerts', '/en/mi-cuenta/alertas'],
        ['pt', 'Gerenciar meus alertas', 'Seus alertas de preço e ofertas', '/pt/mi-cuenta/alertas']
    ] as const)('accommodation digest in %s (HOS-3203)', (locale, manage, heading, manageHref) => {
        let html = '';

        beforeAll(() => {
            html = renderToStaticMarkup(
                AlertDigestEmail(
                    makePayload({
                        locale,
                        priceDrop: [makePriceDropMatch()],
                        promoOffers: [makePromoOfferMatch({ discountType: 'free_night' })]
                    })
                )
            );
        });

        it('should contain no Spanish strings', () => {
            // Assert
            for (const spanish of [
                'Tus alertas de precios',
                'Administrar mis alertas',
                'Recibís este resumen',
                'Bajó el precio',
                'Ofertas activas para vos',
                'Precio anterior',
                'Precio actual',
                'Ver alojamiento',
                'Válida hasta',
                'Sin vencimiento',
                'Noche gratis'
            ]) {
                expect(html).not.toContain(spanish);
            }
        });

        it('should render the heading and the manage CTA in the locale', () => {
            // Assert
            expect(html).toContain(heading);
            expect(html).toContain(manage);
        });

        it('should link the manage page and the items to the locale on the injected site URL', () => {
            // Assert
            expect(html).toContain(`${SITE_URL}${manageHref}`);
            expect(html).toContain(`${SITE_URL}/${locale}/alojamientos/cabana-del-rio`);
            expect(html).toContain(`${SITE_URL}/${locale}/alojamientos/posada-del-litoral`);
        });
    });

    describe.each([
        ['en', 'View experience', 'Prices dropped for experiences you follow'],
        ['pt', 'Ver experiência', 'O preço das experiências que você acompanha baixou']
    ] as const)('experience digest in %s (HOS-3203)', (locale, cta, sectionTitle) => {
        let html = '';

        beforeAll(() => {
            html = renderToStaticMarkup(
                AlertDigestEmail(
                    makePayload({
                        locale,
                        priceDrop: [
                            makePriceDropMatch({
                                listingType: 'experience',
                                experienceId: 'exp-1',
                                experienceSlug: 'kayak-en-el-rio',
                                experienceName: 'Kayak en el río'
                            } as Partial<PriceDropMatch>)
                        ]
                    })
                )
            );
        });

        it('should contain no Spanish strings', () => {
            // Assert
            for (const spanish of [
                'Tus alertas de precios',
                'Administrar mis alertas',
                'Recibís este resumen',
                'Bajó el precio',
                'Precio anterior',
                'Precio actual',
                'Ver experiencia'
            ]) {
                expect(html).not.toContain(spanish);
            }
        });

        it('should render the experience copy and link to the locale', () => {
            // Assert
            expect(html).toContain(cta);
            expect(html).toContain(sectionTitle);
            expect(html).toContain(`${SITE_URL}/${locale}/experiencias/kayak-en-el-rio/`);
            expect(html).toContain(`${SITE_URL}/${locale}/mi-cuenta/alertas`);
        });
    });

    it('should fall back to Spanish text and /es links for an unknown locale', () => {
        // Arrange
        const props = makePayload({
            locale: 'fr',
            priceDrop: [makePriceDropMatch()],
            promoOffers: [makePromoOfferMatch()]
        });

        // Act
        const html = renderToStaticMarkup(AlertDigestEmail(props));

        // Assert
        expect(html).toContain('Administrar mis alertas');
        expect(html).toContain(`${SITE_URL}/es/mi-cuenta/alertas`);
        expect(html).toContain(`${SITE_URL}/es/alojamientos/cabana-del-rio`);
        expect(html).not.toContain('/fr/');
    });

    it('should link to /es on the injected site URL for Spanish', () => {
        // Arrange
        const props = makePayload({
            priceDrop: [makePriceDropMatch()],
            promoOffers: [makePromoOfferMatch()]
        });

        // Act
        const html = renderToStaticMarkup(AlertDigestEmail(props));

        // Assert
        expect(html).toContain(`${SITE_URL}/es/mi-cuenta/alertas`);
        expect(html).toContain(`${SITE_URL}/es/alojamientos/cabana-del-rio`);
    });

    it('should not double the slash when the site URL ends with one', () => {
        // Arrange
        const props = makePayload({ siteUrl: `${SITE_URL}/`, priceDrop: [makePriceDropMatch()] });

        // Act
        const html = renderToStaticMarkup(AlertDigestEmail(props));

        // Assert
        expect(html).toContain(`${SITE_URL}/es/mi-cuenta/alertas`);
        expect(html).not.toContain(`${SITE_URL}//`);
    });
});

describe('the "From" price of a complex or hotel', () => {
    const render = (item: PriceDropMatch, locale = 'es') =>
        renderToStaticMarkup(AlertDigestEmail(makePayload({ locale, priceDrop: [item] })));

    it.each([
        ['es', 'Desde'],
        ['en', 'From'],
        ['pt', 'A partir de']
    ])('says it on both prices in %s', (locale, word) => {
        const html = render(makePriceDropMatch({ isFromPrice: true }), locale);

        expect(html.split(`${word} `)).toHaveLength(3);
    });

    it('is not said when the flag is absent, as in a message queued before it', () => {
        const absent = render(makePriceDropMatch());

        expect(absent).not.toContain('Desde');
        expect(render(makePriceDropMatch({ isFromPrice: false }))).toBe(absent);
    });
});
