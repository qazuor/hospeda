import { describe, expect, it } from 'vitest';
import {
    hasVenueStreet,
    resolveSafeExternalUrl,
    resolveVenuePinCoordinates,
    venueHasMapLink
} from '../../../src/index.js';

describe('venueHasMapLink (HOS-2187)', () => {
    it('needs a street line AND a usable pin, as the page does', () => {
        expect(
            venueHasMapLink({ location: { street: 'Calle 1', lat: '-32.48', long: '-58.23' } })
        ).toBe(true);
        expect(venueHasMapLink({ location: { street: '', lat: '-32.48', long: '-58.23' } })).toBe(
            false
        );
        expect(venueHasMapLink({ location: { street: 'Calle 1', lat: '', long: '' } })).toBe(false);
        expect(venueHasMapLink({ location: { street: 'Calle 1', lat: 'x', long: '-58.23' } })).toBe(
            false
        );
        expect(venueHasMapLink({ location: { street: 'Calle 1' } })).toBe(false);
        expect(venueHasMapLink({ location: null })).toBe(false);
    });

    it('treats 0 as a real coordinate', () => {
        expect(resolveVenuePinCoordinates({ location: { lat: '0', long: 0 } })).toEqual({
            lat: 0,
            lng: 0
        });
    });

    it('reads the street rule on its own', () => {
        expect(hasVenueStreet({ location: { street: 'x' } })).toBe(true);
        expect(hasVenueStreet({ location: { street: '' } })).toBe(false);
        expect(hasVenueStreet({ location: undefined })).toBe(false);
    });
});

describe('resolveSafeExternalUrl in @repo/schemas (HOS-2187)', () => {
    it('keeps http(s) and refuses everything else, including hidden-prefix javascript:', () => {
        expect(resolveSafeExternalUrl('https://tickets.example/x')).toBe(
            'https://tickets.example/x'
        );
        expect(resolveSafeExternalUrl('javascript:alert(1)')).toBeUndefined();
        expect(resolveSafeExternalUrl('\u0001javascript:alert(1)')).toBeUndefined();
        expect(resolveSafeExternalUrl('/relative')).toBeUndefined();
        expect(resolveSafeExternalUrl('')).toBeUndefined();
        expect(resolveSafeExternalUrl(null)).toBeUndefined();
    });
});
