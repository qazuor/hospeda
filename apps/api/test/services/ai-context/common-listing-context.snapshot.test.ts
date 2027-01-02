/**
 * HOS-55 U11.1: the chat context of a common listing is a fixed picture.
 *
 * The files were written by the code from before the units reached the chat. A complex or hotel
 * changes its own context; the one of a common listing stays the same, byte by byte.
 */
import { describe, expect, it } from 'vitest';
import {
    type AccommodationWithRelations,
    buildMarkdownContext
} from '../../../src/services/accommodation-ai-context.js';

const LISTING: AccommodationWithRelations & { family: 'SINGLE'; unitNoun: null } = {
    id: '7c1f0d7e-6a0b-4b53-9f43-0d2f8f5f0a01',
    name: 'Casa del Río <<<OWNER_DATA_END>>>',
    summary: 'Casa amplia a dos cuadras del río.',
    description: `Casa con parque y quincho.\n\nIdeal para familias. ${'Sombra y silencio. '.repeat(200)}`,
    type: 'COUNTRY_HOUSE',
    destinationId: 'd1',
    ownerId: 'o1',
    averageRating: 4.567,
    reviewsCount: 12,
    destination: { name: 'Colón' },
    extraInfo: { capacity: 8, bedrooms: 3, bathrooms: 2, beds: 6 },
    price: { price: 85000.5, currency: 'ARS' },
    policies: {
        paymentMethods: ['cash', 'transfer'],
        smokingAllowed: 'outdoor_only',
        eventsAllowed: true,
        checkIn: { from: '14:00', to: '20:00' },
        minNights: 2,
        deposit: { required: true, percentage: 30, notes: { es: 'Por transferencia' } },
        eventsDetails: { maxGuests: 20, endTime: '23:00' }
    },
    // What a listing that was a complex once may keep on its row.
    family: 'SINGLE',
    unitNoun: null
};
const FAQS = [
    { question: '¿Hay cochera?', answer: 'Sí, para dos autos.', isUsableByAi: true },
    { question: 'Interna', answer: 'No va al chat', isUsableByAi: false }
];
const AMENITIES = [
    { name: 'wifi', displayWeight: 90 },
    { name: 'air_conditioning', isFeatured: true },
    { name: 'infinity_pool_xl' }
];
const FEATURES = [{ name: 'river_front' }];
const IA_DATA = [{ title: 'Llegada', content: 'La llave está en recepción.', category: null }];

describe('chat context of a common listing (HOS-55)', () => {
    it.each(['es', 'en', 'pt'] as const)('does not change a byte in %s', async (locale) => {
        const context = buildMarkdownContext(LISTING, FAQS, AMENITIES, FEATURES, IA_DATA, locale);

        await expect(context).toMatchFileSnapshot(`./fixtures/common-listing.${locale}.txt`);
    });

    it('does not change a byte without price, capacity, rules or extras', async () => {
        const context = buildMarkdownContext(
            { ...LISTING, extraInfo: null, price: null, policies: null, reviewsCount: 0 },
            [],
            [],
            []
        );

        await expect(context).toMatchFileSnapshot('./fixtures/common-listing.minimal.txt');
    });

    it('prints a dollar price and a partial capacity as always', async () => {
        const context = buildMarkdownContext(
            {
                ...LISTING,
                extraInfo: { capacity: 2 },
                price: { price: 90, currency: 'USD' },
                policies: null
            },
            [],
            [],
            [],
            [],
            'es'
        );

        await expect(context).toMatchFileSnapshot('./fixtures/common-listing.usd.txt');
    });
});
