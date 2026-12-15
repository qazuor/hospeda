/**
 * ListingReviewReceived email template (HOS-3050).
 *
 * Pins what the owner notice carries: es/en/pt copy that differs per locale, the
 * listing name, the rating and the panel link, and never any review text.
 *
 * @module test/templates/listing-review-received.templates.test
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NOTIFICATION_CATEGORY_MAP } from '../../src/config/notification-categories';
import {
    buildListingReviewReceivedSubject,
    ListingReviewReceived,
    type ListingReviewReceivedLocale,
    type ListingReviewReceivedProps
} from '../../src/templates/listing-review/listing-review-received';
import { NotificationType } from '../../src/types/notification.types';

const LOCALES: readonly ListingReviewReceivedLocale[] = ['es', 'en', 'pt'];

const base: ListingReviewReceivedProps = {
    recipientName: 'Ana',
    locale: 'es',
    listingName: 'Parrilla Don Jose',
    averageRating: 4.5,
    panelUrl: 'https://hospeda.test/es/mi-cuenta/comercio/venue/1/resenas/'
};

describe('ListingReviewReceived full-document localization (HOS-3050)', () => {
    const render = (locale: ListingReviewReceivedLocale) =>
        renderToStaticMarkup(ListingReviewReceived({ ...base, locale }));

    it.each(LOCALES)('declares lang="%s" on the document', (locale) => {
        expect(render(locale)).toContain(`lang="${locale}"`);
    });

    it.each([
        'en',
        'pt'
    ] as const)('has no Spanish footer and no /es/ own-site link in %s', (locale) => {
        const html = render(locale);

        expect(html).not.toContain('Elegí qué correos recibís');
        expect(html).not.toContain('Nuestros canales');
        expect(html).not.toContain('Descubrí el Litoral');
        expect(html).not.toContain('tagline@2x.png');
        expect(html).not.toContain('Recibís este correo');
        expect(html).not.toMatch(/hospeda\.com\.ar\/es\//);
        expect(html).toContain(`/${locale}/mi-cuenta/preferencias/`);
        expect(html).toContain(`/${locale}/contacto/`);
    });

    it('keeps the Spanish footer and /es/ links for es', () => {
        const html = render('es');

        expect(html).toContain('Elegí qué correos recibís');
        expect(html).toContain('/es/mi-cuenta/preferencias/');
    });

    it('localizes the footer words themselves', () => {
        expect(render('en')).toContain('Choose which emails you receive');
        expect(render('pt')).toContain('Escolha quais e-mails você recebe');
    });
});

describe('ListingReviewReceived', () => {
    it('names the listing, the rating and links to the panel', () => {
        // Arrange / Act
        const html = renderToStaticMarkup(ListingReviewReceived(base));

        // Assert
        expect(html).toContain('Parrilla Don Jose');
        expect(html).toContain('4,5');
        expect(html).toContain(base.panelUrl);
    });

    it('uses a decimal point in English', () => {
        const html = renderToStaticMarkup(ListingReviewReceived({ ...base, locale: 'en' }));

        expect(html).toContain('4.5');
    });

    it('writes es, en and pt differently', () => {
        const rendered = LOCALES.map((locale) =>
            renderToStaticMarkup(ListingReviewReceived({ ...base, locale }))
        );

        expect(new Set(rendered).size).toBe(3);
    });

    it('builds a subject per locale that names the listing', () => {
        const subjects = LOCALES.map(
            (locale) =>
                buildListingReviewReceivedSubject({ locale, listingName: 'Don Jose' }).subject
        );

        expect(new Set(subjects).size).toBe(3);
        for (const subject of subjects) expect(subject).toContain('Don Jose');
    });

    it('is TRANSACTIONAL', () => {
        expect(NOTIFICATION_CATEGORY_MAP[NotificationType.LISTING_REVIEW_RECEIVED]).toBe(
            'transactional'
        );
    });
});
