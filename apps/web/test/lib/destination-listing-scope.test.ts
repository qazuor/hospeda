/**
 * HOS-3154: a department lists its cities' accommodations and events through
 * `ancestorId`; every other destination type keeps its exact `destinationId`.
 */
import { describe, expect, it } from 'vitest';
import { buildDestinationListingScope } from '@/lib/destination-listing-scope';

const ID = '15a0810c-de18-5688-b2e7-43b8b5af4116';

describe('buildDestinationListingScope', () => {
    it('scopes a department to its whole subtree', () => {
        // Act
        const scope = buildDestinationListingScope({
            destinationId: ID,
            destinationType: 'DEPARTMENT'
        });

        // Assert
        expect(scope).toEqual({ ancestorId: ID });
    });

    it.each([
        'CITY',
        'PROVINCE',
        'REGION',
        'COUNTRY',
        'TOWN',
        null,
        undefined
    ])('keeps the exact destinationId for %s', (destinationType) => {
        // Act
        const scope = buildDestinationListingScope({ destinationId: ID, destinationType });

        // Assert
        expect(scope).toEqual({ destinationId: ID });
    });
});
