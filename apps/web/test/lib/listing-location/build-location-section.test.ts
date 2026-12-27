/**
 * @file build-location-section.test.ts
 * @description Unit tests of the location block builders (HOS-2579 §6.5,
 * AC-17 to AC-19). They took over the data half of the deleted
 * `VenueAddress.astro` and `ExperienceMeetingPoint.astro` and of the moved
 * accommodation `LocationSection.astro`, so their gates are asserted here by
 * CALLING the builders.
 */

import { describe, expect, it } from 'vitest';
import type {
    AccommodationDetailData,
    ExperienceDetailData,
    VenueDetailData,
    VenueDetailLocation
} from '@/data/types';
import {
    buildAccommodationLocation,
    buildExperienceLocation,
    buildVenueLocation
} from '@/lib/listing-location/build-location-section';

const accommodation = (
    over: Partial<AccommodationDetailData> = {}
): Pick<AccommodationDetailData, 'destination' | 'approximateLocation'> => ({
    destination: { id: 'd1', slug: 'colon', name: 'Colón' },
    approximateLocation: { lat: -32.2, lng: -58.1, radiusMeters: 500 },
    ...over
});

const venueLocation = (over: Partial<VenueDetailLocation> = {}): VenueDetailLocation =>
    ({
        street: 'San Martín',
        number: '123',
        floor: '',
        apartment: '',
        lat: '-32.48',
        long: '-58.23',
        ...over
    }) as unknown as VenueDetailLocation;

const venue = (
    over: Partial<VenueDetailData> = {}
): Pick<VenueDetailData, 'name' | 'location' | 'destinationName' | 'destinationSlug'> => ({
    name: 'Bar Central',
    location: venueLocation(),
    destinationName: 'Concepción del Uruguay',
    destinationSlug: 'concepcion-del-uruguay',
    ...over
});

type ExperienceLocationInput = Parameters<typeof buildExperienceLocation>[0]['experience'];
const experience = (over: Partial<ExperienceDetailData> = {}): ExperienceLocationInput => ({
    location: null,
    meetingPoint: 'Muelle del puerto',
    meetingPointLat: -33.0,
    meetingPointLong: -58.5,
    meetingPointDirections: ['Entrar por la calle 25 de Mayo', 'Estacionar en la explanada'],
    meetingPointDirectionsEnabled: true,
    destinationName: 'Gualeguaychú',
    destinationSlug: 'gualeguaychu',
    ...over
});

describe('buildAccommodationLocation (AC-19)', () => {
    it('draws the approximate circle and links the destination', () => {
        // Arrange / Act
        const model = buildAccommodationLocation({ accommodation: accommodation(), locale: 'es' });
        // Assert
        expect(model.map).toMatchObject({ mode: 'approximate', radiusMeters: 500 });
        expect(model.destination).toEqual({ name: 'Colón', href: '/es/destinos/colon/' });
        expect(model.addressLines).toEqual([]);
    });

    it('draws no map without approximateLocation', () => {
        const model = buildAccommodationLocation({
            accommodation: accommodation({ approximateLocation: undefined }),
            locale: 'es'
        });
        expect(model.map).toBeNull();
    });
});

describe('buildVenueLocation (AC-17)', () => {
    it('draws the exact pin and the counted map link with coordinates', () => {
        const model = buildVenueLocation({ venue: venue(), locale: 'es' });
        expect(model?.map).toMatchObject({ mode: 'exact', lat: -32.48, lng: -58.23, zoom: 16 });
        expect(model?.addressLines).toEqual(['San Martín 123']);
        expect(model?.externalMapHref).toMatch(/^https:\/\/www\.openstreetmap\.org\//);
        expect(model?.trackingData).toEqual({ 'interaction-kind': 'MAP_CLICK' });
        expect(model?.id).toBe('venue-address');
        expect(model?.destination).toEqual({
            name: 'Concepción del Uruguay',
            href: '/es/destinos/concepcion-del-uruguay/'
        });
    });

    it('renders the street line only without coordinates', () => {
        const model = buildVenueLocation({
            venue: venue({ location: venueLocation({ lat: '', long: '' }) }),
            locale: 'es'
        });
        expect(model?.map).toBeNull();
        expect(model?.externalMapHref).toBeUndefined();
        expect(model?.addressLines).toEqual(['San Martín 123']);
    });

    it('returns null without a street address', () => {
        expect(buildVenueLocation({ venue: venue({ location: null }), locale: 'es' })).toBeNull();
    });
});

describe('buildExperienceLocation (AC-18, HOS-1048, HOS-1049)', () => {
    it('with the entitlement: exact map and directions', () => {
        const model = buildExperienceLocation({ experience: experience(), locale: 'es' });
        expect(model?.map).toMatchObject({ mode: 'exact', lat: -33, lng: -58.5, zoom: 15 });
        expect(model?.directions).toHaveLength(2);
        expect(model?.addressLines).toEqual(['Muelle del puerto']);
    });

    it('without the entitlement: no map and no directions, text and destination stay', () => {
        const model = buildExperienceLocation({
            experience: experience({ meetingPointDirectionsEnabled: false }),
            locale: 'es'
        });
        expect(model?.map).toBeNull();
        expect(model?.directions).toBeUndefined();
        expect(model?.addressLines).toEqual(['Muelle del puerto']);
        expect(model?.destination?.href).toBe('/es/destinos/gualeguaychu/');
    });

    it('keeps a 0 coordinate (typeof, not truthiness) and drops a missing one', () => {
        expect(
            buildExperienceLocation({
                experience: experience({ meetingPointLat: 0, meetingPointLong: 0 }),
                locale: 'es'
            })?.map
        ).toMatchObject({ lat: 0, lng: 0 });
        expect(
            buildExperienceLocation({
                experience: experience({ meetingPointLat: null }),
                locale: 'es'
            })?.map
        ).toBeNull();
    });

    it('draws the map for an entitled provider with no directions typed', () => {
        const model = buildExperienceLocation({
            experience: experience({ meetingPointDirections: [] }),
            locale: 'es'
        });
        expect(model?.map).not.toBeNull();
        expect(model?.directions).toBeUndefined();
    });

    it('returns null without a meeting point', () => {
        expect(
            buildExperienceLocation({
                experience: experience({ meetingPoint: null }),
                locale: 'es'
            })
        ).toBeNull();
    });
});

describe('buildExperienceLocation — postal address (HOS-806)', () => {
    const address = venueLocation({ lat: '', long: '' });

    it('address only: «Ubicación», the street line and the destination', () => {
        const model = buildExperienceLocation({
            experience: experience({ meetingPoint: null, location: address }),
            locale: 'es'
        });
        expect(model?.heading).toBe('Ubicación');
        expect(model?.addressLines).toEqual(['San Martín 123']);
        expect(model?.destination?.href).toBe('/es/destinos/gualeguaychu/');
    });

    it('both: «Ubicación», the text first and the address after', () => {
        const model = buildExperienceLocation({
            experience: experience({
                location: venueLocation({ floor: '2', apartment: 'B' })
            }),
            locale: 'es'
        });
        expect(model?.heading).toBe('Ubicación');
        expect(model?.addressLines).toEqual([
            'Muelle del puerto',
            'San Martín 123, piso 2, depto. B'
        ]);
    });

    it('does not repeat an address already written as the meeting point', () => {
        const model = buildExperienceLocation({
            experience: experience({ meetingPoint: '  san martin  123. ', location: address }),
            locale: 'es'
        });
        expect(model?.heading).toBe('Ubicación');
        expect(model?.addressLines).toEqual(['  san martin  123. ']);
    });

    it('basic plan: shows the text and the address, no map and no directions', () => {
        const model = buildExperienceLocation({
            experience: experience({ location: address, meetingPointDirectionsEnabled: false }),
            locale: 'es'
        });
        expect(model?.addressLines).toHaveLength(2);
        expect(model?.map).toBeNull();
        expect(model?.directions).toBeUndefined();
    });

    it('entitled plan: the map uses the meeting-point pin, never the address', () => {
        const model = buildExperienceLocation({
            experience: experience({ location: venueLocation({ lat: '1', long: '2' }) }),
            locale: 'es'
        });
        expect(model?.map).toMatchObject({ lat: -33, lng: -58.5 });
    });

    it('address without a pin draws no map', () => {
        const model = buildExperienceLocation({
            experience: experience({
                location: address,
                meetingPointLat: null,
                meetingPointLong: null
            }),
            locale: 'es'
        });
        expect(model?.map).toBeNull();
    });

    it.each([
        ['es', 'Ubicación', 'piso 2'],
        ['en', 'Location', 'floor 2'],
        ['pt', 'Localização', 'andar 2']
    ] as const)('localizes the heading and the floor in %s', (locale, heading, floor) => {
        const model = buildExperienceLocation({
            experience: experience({ meetingPoint: null, location: venueLocation({ floor: '2' }) }),
            locale
        });
        expect(model?.heading).toBe(heading);
        expect(model?.addressLines[0]).toContain(floor);
    });
});
