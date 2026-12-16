/**
 * Results URL per vertical of the venue / experience AI search (HOS-3049):
 * the params the API emits become the listing page URL with the same filters,
 * in the shape that page reads them.
 */

import { describe, expect, it } from 'vitest';
import { LISTING_SEARCH_WEB_VERTICALS } from '../../../src/lib/ai-search/listing-search-verticals';

const DESTINATION_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const WIFI_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const VEGAN_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

/** Splits an href into path + query object for order-free assertions. */
function parse(href: string): { path: string; query: Record<string, string> } {
    const url = new URL(href, 'https://hospeda.invalid');
    return { path: url.pathname, query: Object.fromEntries(url.searchParams) };
}

describe('venue results URL', () => {
    it('writes type, price, destination and csv catalog ids on /comer-y-salir/', () => {
        // Arrange / Act
        const href = LISTING_SEARCH_WEB_VERTICALS.venue.buildResultsHref({
            locale: 'es',
            params: {
                destinationId: DESTINATION_ID,
                type: 'PARRILLA',
                priceRange: 'BUDGET',
                amenities: [WIFI_ID],
                features: [VEGAN_ID, WIFI_ID]
            }
        });

        // Assert
        expect(parse(href)).toEqual({
            path: '/es/comer-y-salir/',
            query: {
                destinationId: DESTINATION_ID,
                type: 'PARRILLA',
                priceRange: 'BUDGET',
                amenities: WIFI_ID,
                // Canonical facet order (HOS-524), not the model's order.
                features: `${WIFI_ID},${VEGAN_ID}`
            }
        });
    });

    it('moves the business line into the rubro path, never the query', () => {
        // Arrange / Act
        const href = LISTING_SEARCH_WEB_VERTICALS.venue.buildResultsHref({
            locale: 'en',
            params: { businessLine: 'nightlife', q: 'tragos' }
        });

        // Assert
        expect(parse(href)).toEqual({
            path: '/en/comer-y-salir/rubro/noche/',
            query: { q: 'tragos' }
        });
    });

    it('is the bare listing with no params', () => {
        // Arrange / Act
        const href = LISTING_SEARCH_WEB_VERTICALS.venue.buildResultsHref({
            locale: 'pt',
            params: {}
        });

        // Assert
        expect(href).toBe('/pt/comer-y-salir/');
    });
});

describe('experience results URL', () => {
    it('converts centavo prices back to the pesos the listing reads', () => {
        // Arrange / Act
        const href = LISTING_SEARCH_WEB_VERTICALS.experience.buildResultsHref({
            locale: 'es',
            params: { type: 'BOAT_TRIP', minPrice: 500000, maxPrice: 2000000, minRating: 4 }
        });

        // Assert
        expect(parse(href)).toEqual({
            path: '/es/experiencias/',
            query: { type: 'BOAT_TRIP', minPrice: '5000', maxPrice: '20000', minRating: '4' }
        });
    });
});
