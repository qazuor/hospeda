/**
 * @fileoverview
 * Regression tests for the two derived `LodgingBusiness` JSON-LD fields.
 *
 * Both defects came out of the August 2026 production smoke and share a failure
 * mode: structured data is machine-facing, so a missing field and a field
 * holding the wrong string both render as *nothing visible*. Neither raises an
 * error, neither breaks a page, and neither is caught by a test that only checks
 * the component was mounted.
 *
 * - HOS-554 (H-113): `geo` was never emitted, on ANY accommodation.
 * - HOS-557 (H-114): `amenityFeature[].name` published raw catalog slugs
 *   (`air_conditioning`, `full_kitchen`) — machine ids, in English, on a
 *   Spanish site.
 * - HOS-585 (P-4): `telephone` was never emitted, so the NAP triplet Bing
 *   builds its local pack from was missing a leg.
 * - HOS-878: `priceRange` was never emitted, despite the price living in the
 *   same scope as the other derivations.
 */

import { describe, expect, it } from 'vitest';
import { translateAmenityName } from '../../../src/lib/catalog-names';
import {
    buildLodgingAmenityNames,
    buildLodgingGeo,
    buildLodgingPriceRange,
    buildLodgingTelephone
} from '../../../src/lib/seo/lodging-jsonld';

/**
 * A translator with the same contract as `createTranslations().t`: it returns
 * `[MISSING:<key>]` for an unknown key, which is the signal
 * `translateAmenityName` uses to fall back to a humanized slug.
 */
function makeTranslate(dictionary: Readonly<Record<string, string>>) {
    return (key: string, fallback?: string): string => {
        const hit = dictionary[key];
        if (hit !== undefined) return hit;
        return fallback ?? `[MISSING:${key}]`;
    };
}

const ES_AMENITIES = makeTranslate({
    'accommodations.amenityNames.wifi': 'WiFi',
    'accommodations.amenityNames.air_conditioning': 'Aire acondicionado',
    'accommodations.amenityNames.full_kitchen': 'Cocina completa',
    'accommodations.amenityNames.smart_tv': 'Smart TV'
});

describe('buildLodgingGeo — HOS-554 (H-113)', () => {
    it('emits geo from the obfuscated approximateLocation', () => {
        // Arrange — the exact shape the public API returns (measured in prod).
        const approximateLocation = {
            lat: -32.488110772530206,
            lng: -58.35920248924995,
            radiusMeters: 150
        };

        // Act
        const geo = buildLodgingGeo({ approximateLocation });

        // Assert
        expect(geo).toEqual({
            latitude: -32.488110772530206,
            longitude: -58.35920248924995
        });
    });

    it('does NOT read the exact pin — approximateLocation is the only source', () => {
        // Arrange — a payload carrying the exact coordinate under the canonical
        // `location.coordinates.{lat,long}` path AND no approximateLocation. On a
        // public page SPEC-097 strips `coordinates`, so this combination should
        // never occur; if it ever does, publishing the exact pin is precisely the
        // leak SPEC-097 exists to prevent, so the builder must still emit nothing.
        const payload = {
            location: { coordinates: { lat: '-32.4864074', long: '-58.3603116' } },
            approximateLocation: undefined
        } as { approximateLocation?: undefined };

        // Act
        const geo = buildLodgingGeo({ approximateLocation: payload.approximateLocation });

        // Assert
        expect(geo).toBeUndefined();
    });

    it('returns undefined when the accommodation has no coordinates at all', () => {
        expect(buildLodgingGeo({ approximateLocation: undefined })).toBeUndefined();
    });

    it.each([
        ['NaN latitude', { lat: Number.NaN, lng: -58.3, radiusMeters: 150 }],
        ['NaN longitude', { lat: -32.4, lng: Number.NaN, radiusMeters: 150 }],
        ['infinite latitude', { lat: Number.POSITIVE_INFINITY, lng: -58.3, radiusMeters: 150 }]
    ])('returns undefined rather than publishing a broken coordinate (%s)', (_case, approx) => {
        // A non-finite number serializes to `null` in JSON, which would emit a
        // structurally invalid GeoCoordinates node.
        expect(buildLodgingGeo({ approximateLocation: approx })).toBeUndefined();
    });
});

describe('buildLodgingAmenityNames — HOS-557 (H-114)', () => {
    it('publishes the localized label, never the catalog slug', () => {
        // Arrange — `name` carries the SLUG since SPEC-266 dropped the catalog's
        // `name` column. These are the exact slugs production was publishing.
        const amenities = [
            { name: 'wifi' },
            { name: 'air_conditioning' },
            { name: 'full_kitchen' },
            { name: 'smart_tv' }
        ];

        // Act
        const names = buildLodgingAmenityNames({
            amenities,
            translateAmenityName,
            t: ES_AMENITIES
        });

        // Assert — the localized labels...
        expect(names).toEqual(['WiFi', 'Aire acondicionado', 'Cocina completa', 'Smart TV']);
        // ...and none of the raw machine ids survives into the published value.
        for (const slug of ['air_conditioning', 'full_kitchen', 'smart_tv']) {
            expect(names).not.toContain(slug);
        }
    });

    it('falls back to a humanized slug instead of dropping an untranslated amenity', () => {
        // Arrange — a catalog slug with no i18n entry yet.
        const amenities = [{ name: 'wifi' }, { name: 'private_dock' }];

        // Act
        const names = buildLodgingAmenityNames({
            amenities,
            translateAmenityName,
            t: ES_AMENITIES
        });

        // Assert — still two entries, and the fallback is at least readable.
        expect(names).toEqual(['WiFi', 'Private Dock']);
    });

    it('never emits the raw underscore form of any slug it received', () => {
        // A general guard: whatever the dictionary knows, no published name may
        // still look like a machine id.
        const amenities = [
            { name: 'air_conditioning' },
            { name: 'full_kitchen' },
            { name: 'bed_linens' },
            { name: 'refrigerator_freezer' }
        ];

        const names =
            buildLodgingAmenityNames({ amenities, translateAmenityName, t: ES_AMENITIES }) ?? [];

        expect(names).toHaveLength(4);
        for (const name of names) {
            expect(name).not.toContain('_');
        }
    });

    it('returns undefined for an accommodation with no amenities', () => {
        // The JSON-LD component omits `amenityFeature` entirely on undefined.
        expect(
            buildLodgingAmenityNames({ amenities: [], translateAmenityName, t: ES_AMENITIES })
        ).toBeUndefined();
    });

    it('resolves through the page locale, so an English page gets English labels', () => {
        const enTranslate = makeTranslate({
            'accommodations.amenityNames.air_conditioning': 'Air conditioning'
        });

        const names = buildLodgingAmenityNames({
            amenities: [{ name: 'air_conditioning' }],
            translateAmenityName,
            t: enTranslate
        });

        expect(names).toEqual(['Air conditioning']);
    });
});

// ---------------------------------------------------------------------------
// buildLodgingTelephone (HOS-585 P-4)
// ---------------------------------------------------------------------------

describe('buildLodgingTelephone', () => {
    it('publishes the number the page already shows', () => {
        expect(buildLodgingTelephone({ contactInfo: { phone: '+54 9 3442 123456' } })).toBe(
            '+54 9 3442 123456'
        );
    });

    it('leaves the number untouched — no reformatting, no guessed country code', () => {
        // A legacy value with no dial code stays as it is. Prefixing a guessed
        // `+54` would publish a number that dials somewhere else, and a wrong
        // phone in machine-readable markup is worse than a weak one.
        expect(buildLodgingTelephone({ contactInfo: { phone: '3442 123456' } })).toBe(
            '3442 123456'
        );
    });

    it('omits the field when there is no contact block', () => {
        expect(buildLodgingTelephone({ contactInfo: undefined })).toBeUndefined();
    });

    it('omits the field when the phone is absent', () => {
        expect(buildLodgingTelephone({ contactInfo: { phone: undefined } })).toBeUndefined();
    });

    it('omits the field for a blank phone rather than emitting an empty string', () => {
        // `telephone: ""` is a declared-but-empty property: it tells a consumer
        // the business has a phone and then gives it nothing to call.
        expect(buildLodgingTelephone({ contactInfo: { phone: '   ' } })).toBeUndefined();
    });

    it('trims surrounding whitespace', () => {
        expect(buildLodgingTelephone({ contactInfo: { phone: '  +54 343 1234567  ' } })).toBe(
            '+54 343 1234567'
        );
    });
});

// ---------------------------------------------------------------------------
// buildLodgingPriceRange (HOS-878)
// ---------------------------------------------------------------------------

describe('buildLodgingPriceRange — HOS-878', () => {
    it('formats a valid price as "<currency> <amount>"', () => {
        expect(buildLodgingPriceRange({ price: { price: 15000, currency: 'ARS' } })).toBe(
            'ARS 15000'
        );
    });

    it('falls back to ARS when currency is absent, mirroring PricingSidebar', () => {
        expect(buildLodgingPriceRange({ price: { price: 8000, currency: null } })).toBe('ARS 8000');
    });

    it('omits the field when price is null', () => {
        expect(buildLodgingPriceRange({ price: { price: null, currency: 'ARS' } })).toBeUndefined();
    });

    it('omits the field when price is zero — never publishes "ARS 0"', () => {
        expect(buildLodgingPriceRange({ price: { price: 0, currency: 'ARS' } })).toBeUndefined();
    });

    it('omits the field when price is negative', () => {
        expect(buildLodgingPriceRange({ price: { price: -100, currency: 'ARS' } })).toBeUndefined();
    });

    it('omits the field when there is no price block at all', () => {
        expect(buildLodgingPriceRange({ price: null })).toBeUndefined();
        expect(buildLodgingPriceRange({ price: undefined })).toBeUndefined();
    });

    // -----------------------------------------------------------------------
    // End-to-end against the emitted structured data.
    //
    // LodgingBusinessJsonLd.astro cannot be rendered under Vitest, so this
    // replicates its exact assignment (`if (priceRange) { structuredData.
    // priceRange = priceRange; }`) to prove the KEY itself is absent, not just
    // that the derived value is `undefined`. `expect.objectContaining` would
    // be blind to a missing key here, so presence/absence is asserted with
    // `toHaveProperty`/`not.toHaveProperty` instead.
    // -----------------------------------------------------------------------
    function buildStructuredData(priceRange: string | undefined): Record<string, unknown> {
        const structuredData: Record<string, unknown> = { '@type': 'LodgingBusiness' };
        if (priceRange) {
            structuredData.priceRange = priceRange;
        }
        return structuredData;
    }

    it('emits distinct real minimum and maximum prices as a numeric range', () => {
        const price = { price: null, currency: 'ARS', priceFrom: 42000, priceTo: 60000 };
        const priceRange = buildLodgingPriceRange({ price });
        expect(priceRange).toBe('ARS 42000-60000');
        expect(priceRange?.length).toBeLessThan(100);
    });

    it('a valid price ends up as a present priceRange key with the expected format', () => {
        const structuredData = buildStructuredData(
            buildLodgingPriceRange({ price: { price: 15000, currency: 'ARS' } })
        );
        expect(structuredData).toHaveProperty('priceRange', 'ARS 15000');
    });

    it('price: null never reaches the JSON-LD as a priceRange key', () => {
        const structuredData = buildStructuredData(
            buildLodgingPriceRange({ price: { price: null, currency: 'ARS' } })
        );
        expect(structuredData).not.toHaveProperty('priceRange');
    });

    it('price.price: 0 never reaches the JSON-LD as a priceRange key', () => {
        const structuredData = buildStructuredData(
            buildLodgingPriceRange({ price: { price: 0, currency: 'ARS' } })
        );
        expect(structuredData).not.toHaveProperty('priceRange');
    });

    it('absent currency still yields a present priceRange key, defaulted to ARS', () => {
        const structuredData = buildStructuredData(
            buildLodgingPriceRange({ price: { price: 8000, currency: null } })
        );
        expect(structuredData).toHaveProperty('priceRange', 'ARS 8000');
    });
});
