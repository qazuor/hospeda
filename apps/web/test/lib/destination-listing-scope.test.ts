/**
 * HOS-3154: a department and a province list their cities' accommodations and
 * events through `ancestorId`; country, region and city keep their exact
 * `destinationId` (owner decision, 19/12/2026).
 */
import { describe, expect, it } from 'vitest';
import { buildDestinationListingScope } from '@/lib/destination-listing-scope';

const ID = '15a0810c-de18-5688-b2e7-43b8b5af4116';

describe('buildDestinationListingScope', () => {
    it.each(['DEPARTMENT', 'PROVINCE'])('scopes a %s to its whole subtree', (destinationType) => {
        // Act
        const scope = buildDestinationListingScope({ destinationId: ID, destinationType });

        // Assert
        expect(scope).toEqual({ ancestorId: ID });
    });

    it.each([
        'CITY',
        'REGION',
        'COUNTRY',
        'TOWN',
        '',
        null,
        undefined
    ])('keeps the exact destinationId for %s', (destinationType) => {
        // Act
        const scope = buildDestinationListingScope({ destinationId: ID, destinationType });

        // Assert
        expect(scope).toEqual({ destinationId: ID });
    });
});
