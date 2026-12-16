/**
 * @file venue-jsonld.test.ts
 * @description Unit tests for the venue JSON-LD builder (HOS-1787 leaf 6.1).
 *
 * Covers the exhaustive `@type` mapping (TEST:6.1:1) and AC:6:5: a BOLICHE is
 * a `NightClub` and never carries `hasMenu` when the public payload has no
 * available menu content (TEST:6.1:2).
 */

import { VenueTypeEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    buildVenueStructuredData,
    resolveVenueSchemaType,
    VENUE_SCHEMA_ORG_TYPE
} from '../../../src/lib/seo/venue-jsonld';
import { buildRestaurantHasMenu } from '../../../src/lib/venue/menu-jsonld';

const SITE_ORIGIN = 'https://hospeda.example';

it('publishes one opening hours specification per valid shift, including overnight shifts', () => {
    const base = { name: 'Example', description: 'Example', url: SITE_ORIGIN, type: 'RESTAURANT' };
    const structured = buildVenueStructuredData({
        ...base,
        openingHours: {
            friday: {
                isOpen: true,
                shifts: [
                    { open: '12:00', close: '15:00' },
                    { open: '21:00', close: '02:00' }
                ]
            },
            saturday: { isOpen: false, shifts: [{ open: '12:00', close: '15:00' }] },
            sunday: { isOpen: true, shifts: [{ open: '', close: '15:00' }] }
        }
    });
    expect(structured.openingHoursSpecification).toEqual([
        {
            '@type': 'OpeningHoursSpecification',
            dayOfWeek: 'https://schema.org/Friday',
            opens: '12:00',
            closes: '15:00'
        },
        {
            '@type': 'OpeningHoursSpecification',
            dayOfWeek: 'https://schema.org/Friday',
            opens: '21:00',
            closes: '02:00'
        }
    ]);
    expect(buildVenueStructuredData(base)).not.toHaveProperty('openingHoursSpecification');
});

describe('VENUE_SCHEMA_ORG_TYPE / resolveVenueSchemaType (TEST:6.1:1)', () => {
    it('maps every venue type to its schema.org subtype', () => {
        const expected: Record<VenueTypeEnum, string> = {
            [VenueTypeEnum.RESTAURANT]: 'Restaurant',
            [VenueTypeEnum.BAR]: 'BarOrPub',
            [VenueTypeEnum.CAFE]: 'CafeOrCoffeeShop',
            [VenueTypeEnum.PARRILLA]: 'Restaurant',
            [VenueTypeEnum.CERVECERIA]: 'BarOrPub',
            [VenueTypeEnum.HELADERIA]: 'IceCreamShop',
            [VenueTypeEnum.PANADERIA]: 'Bakery',
            [VenueTypeEnum.ROTISERIA]: 'Restaurant',
            [VenueTypeEnum.FOOD_TRUCK]: 'Restaurant',
            [VenueTypeEnum.PUB]: 'BarOrPub',
            [VenueTypeEnum.BOLICHE]: 'NightClub'
        };

        const actual = Object.fromEntries(
            Object.values(VenueTypeEnum).map((type) => [type, resolveVenueSchemaType({ type })])
        );

        expect(actual).toEqual(expected);
        expect(Object.keys(VENUE_SCHEMA_ORG_TYPE)).toHaveLength(
            Object.values(VenueTypeEnum).length
        );
    });

    it('falls back to Restaurant for a value outside the enum', () => {
        expect(resolveVenueSchemaType({ type: 'NOT_A_VENUE_TYPE' })).toBe('Restaurant');
        expect(resolveVenueSchemaType({ type: '' })).toBe('Restaurant');
    });
});

describe('buildVenueStructuredData (TEST:6.1:2 / AC:6:5)', () => {
    const base = { slug: 'el-boliche' };
    const jsonLdOptions = { locale: 'es' as const, siteOrigin: SITE_ORIGIN };

    it('emits a NightClub without hasMenu for a BOLICHE whose menu is not available', () => {
        // The public projector removes `menuSections`, `menuFileUrl` and
        // `menuUrl` when the section is not `available`; this is that payload.
        const projectedVenue = { ...base };
        const hasMenu = buildRestaurantHasMenu({ ...jsonLdOptions, venue: projectedVenue });

        const data = buildVenueStructuredData({
            name: 'El Boliche',
            description: 'Boliche de la noche entrerriana.',
            url: 'https://hospeda.example/es/comer-y-salir/el-boliche/',
            type: VenueTypeEnum.BOLICHE,
            hasMenu
        });

        expect(data['@type']).toBe('NightClub');
        expect('hasMenu' in data).toBe(false);
    });

    it('emits paymentAccepted when declared and omits it otherwise (HOS-2060)', () => {
        // Arrange
        const common = {
            name: 'La Parrilla',
            url: 'https://hospeda.example/es/comer-y-salir/la-parrilla/',
            type: VenueTypeEnum.RESTAURANT
        };

        // Act
        const declared = buildVenueStructuredData({
            ...common,
            paymentAccepted: 'Efectivo, Mercado Pago'
        });
        const undeclared = buildVenueStructuredData(common);

        // Assert
        expect(declared.paymentAccepted).toBe('Efectivo, Mercado Pago');
        expect('paymentAccepted' in undeclared).toBe(false);
    });

    it('emits Restaurant and the carta URL for a RESTAURANT with structured menu content', () => {
        const hasMenu = buildRestaurantHasMenu({
            ...jsonLdOptions,
            venue: { slug: 'la-parrilla', menuSections: [{}] }
        });

        const data = buildVenueStructuredData({
            name: 'La Parrilla',
            description: 'Parrilla clásica.',
            url: 'https://hospeda.example/es/comer-y-salir/la-parrilla/',
            type: VenueTypeEnum.RESTAURANT,
            hasMenu
        });

        expect(data['@type']).toBe('Restaurant');
        expect(data.hasMenu).toBe('https://hospeda.example/es/comer-y-salir/la-parrilla/carta/');
    });

    it('emits BarOrPub and the external link for a BAR whose only menu content is menuUrl', () => {
        const hasMenu = buildRestaurantHasMenu({
            ...jsonLdOptions,
            venue: { slug: 'el-bar', menuUrl: 'https://bar.example/carta' }
        });

        const data = buildVenueStructuredData({
            name: 'El Bar',
            description: 'Bar de copas.',
            url: 'https://hospeda.example/es/comer-y-salir/el-bar/',
            type: VenueTypeEnum.BAR,
            hasMenu
        });

        expect(data['@type']).toBe('BarOrPub');
        expect(data.hasMenu).toBe('https://bar.example/carta');
    });

    it('omits hasMenu instead of emitting null or an empty string', () => {
        const data = buildVenueStructuredData({
            name: 'Sin carta',
            description: 'Sin contenido de carta.',
            url: 'https://hospeda.example/es/comer-y-salir/sin-carta/',
            type: VenueTypeEnum.RESTAURANT,
            hasMenu: undefined
        });

        expect('hasMenu' in data).toBe(false);
    });
});

describe('buildVenueStructuredData — address and geo (HOS-2189)', () => {
    const base = {
        name: 'La Parrilla',
        description: 'd',
        url: `${SITE_ORIGIN}/es/comer-y-salir/la-parrilla/`,
        type: 'RESTAURANT'
    };

    it('carries address and geo when supplied', () => {
        const data = buildVenueStructuredData({
            ...base,
            address: { '@type': 'PostalAddress', streetAddress: 'Mitre 10' },
            geo: { '@type': 'GeoCoordinates', latitude: -32.4, longitude: -58.2 }
        });
        expect(data.address).toEqual({ '@type': 'PostalAddress', streetAddress: 'Mitre 10' });
        expect(data.geo).toEqual({ '@type': 'GeoCoordinates', latitude: -32.4, longitude: -58.2 });
    });

    it('omits both keys when absent', () => {
        const data = buildVenueStructuredData(base);
        expect('address' in data).toBe(false);
        expect('geo' in data).toBe(false);
    });
});
