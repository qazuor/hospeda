import { describe, expect, it } from 'vitest';
import { resolveEventLocationName } from '@/lib/events/event-location-name';

describe('resolveEventLocationName', () => {
    it('reads placeName from the public payload instead of showing the slug', () => {
        const location = { id: '1', slug: 'corsodromo-gualeguaychu', placeName: 'Corsódromo' };

        const name = resolveEventLocationName({ location, fallback: location.slug });

        expect(name).toBe('Corsódromo');
    });

    it('falls back when there is no place name', () => {
        expect(resolveEventLocationName({ location: { placeName: null }, fallback: 'x' })).toBe(
            'x'
        );
    });
});
