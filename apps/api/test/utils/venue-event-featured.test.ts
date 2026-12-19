/**
 * HOS-2279: a venue event inherits the featured state of its venue.
 * `resolvePublicEventIsFeatured` is the single place that rule lives.
 */
import { describe, expect, it } from 'vitest';
import {
    resolvePublicEventIsFeatured,
    withPublicEventIsFeatured
} from '../../src/utils/venue-event-featured';

describe('resolvePublicEventIsFeatured', () => {
    it('is true when the venue is featured', () => {
        expect(resolvePublicEventIsFeatured({ featuredByEntitlement: true })).toBe(true);
    });

    it('is false when the venue is not featured', () => {
        expect(resolvePublicEventIsFeatured({ featuredByEntitlement: false })).toBe(false);
    });

    it('is false for a null or absent flag', () => {
        expect(resolvePublicEventIsFeatured({ featuredByEntitlement: null })).toBe(false);
        expect(resolvePublicEventIsFeatured({ featuredByEntitlement: undefined })).toBe(false);
        expect(resolvePublicEventIsFeatured({})).toBe(false);
    });
});

describe('withPublicEventIsFeatured', () => {
    it('stamps every event with the venue state and keeps the other fields', () => {
        const events = [
            { id: 'a', title: 'One' },
            { id: 'b', title: 'Two' }
        ];

        expect(withPublicEventIsFeatured({ events, featuredByEntitlement: true })).toEqual([
            { id: 'a', title: 'One', isFeatured: true },
            { id: 'b', title: 'Two', isFeatured: true }
        ]);
        expect(withPublicEventIsFeatured({ events, featuredByEntitlement: false })).toEqual([
            { id: 'a', title: 'One', isFeatured: false },
            { id: 'b', title: 'Two', isFeatured: false }
        ]);
    });

    it('does not mutate its input and returns an empty list for no events', () => {
        const events = [{ id: 'a' }];
        withPublicEventIsFeatured({ events, featuredByEntitlement: true });

        expect(events).toEqual([{ id: 'a' }]);
        expect(withPublicEventIsFeatured({ events: [], featuredByEntitlement: true })).toEqual([]);
    });
});
