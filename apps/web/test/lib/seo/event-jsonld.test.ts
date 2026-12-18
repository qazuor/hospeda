import { describe, expect, it } from 'vitest';
import { buildEventJsonLdDetails } from '../../../src/lib/seo/event-jsonld';

const siteUrl = 'https://hospeda.com.ar';
const destination = {
    name: 'Concepción del Uruguay',
    path: '/argentina/litoral/entre-rios/uruguay/concepcion-del-uruguay'
};

describe('buildEventJsonLdDetails', () => {
    it('prefers the venue address and drops blank fields rather than mixing sources', () => {
        const result = buildEventJsonLdDetails({
            siteUrl,
            location: {
                name: 'Predio Multieventos',
                address: { streetAddress: '  Belgrano 100 ', addressLocality: ' ' },
                cityDestination: destination
            }
        });

        expect(result.location.address).toStrictEqual({
            '@type': 'PostalAddress',
            streetAddress: 'Belgrano 100'
        });
    });

    it('falls back to the projected city when the venue address is blank', () => {
        const result = buildEventJsonLdDetails({
            siteUrl,
            location: { address: { streetAddress: ' ' }, cityDestination: destination }
        });

        expect(result.location.address).toStrictEqual({
            '@type': 'PostalAddress',
            addressLocality: 'Concepción del Uruguay',
            addressRegion: 'Entre Ríos',
            addressCountry: 'AR'
        });
    });

    it('does not guess a province from a short path', () => {
        const result = buildEventJsonLdDetails({
            siteUrl,
            location: { cityDestination: { name: 'Colón', path: '/argentina/litoral/colon' } }
        });

        expect(result.location.address).toStrictEqual({
            '@type': 'PostalAddress',
            addressLocality: 'Colón',
            addressCountry: 'AR'
        });
    });

    it('keeps the venue name but omits address and image without usable data', () => {
        const result = buildEventJsonLdDetails({
            siteUrl,
            location: { name: 'Predio Multieventos', address: { streetAddress: '' } },
            coverImage: ' ',
            gallery: [{ url: '' }]
        });

        expect(result).toStrictEqual({
            location: { '@type': 'Place', name: 'Predio Multieventos' }
        });
    });

    it('emits an absolute cover URL when it is the only image', () => {
        const result = buildEventJsonLdDetails({
            siteUrl,
            location: {},
            coverImage: '/images/cover.jpg'
        });

        expect(result.image).toBe('https://hospeda.com.ar/images/cover.jpg');
    });

    it('puts the cover before distinct gallery images, preserving asset query strings', () => {
        const result = buildEventJsonLdDetails({
            siteUrl,
            location: {},
            coverImage: '/images/cover.jpg',
            gallery: [
                { url: '/images/gallery.jpg?width=1200' },
                { url: 'https://hospeda.com.ar/images/cover.jpg' }
            ]
        });

        expect(result.image).toStrictEqual([
            'https://hospeda.com.ar/images/cover.jpg',
            'https://hospeda.com.ar/images/gallery.jpg?width=1200'
        ]);
    });
});
