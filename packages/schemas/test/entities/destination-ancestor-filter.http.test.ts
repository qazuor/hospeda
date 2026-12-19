/**
 * HOS-3154: the public accommodation and event searches accept `ancestorId`
 * (every destination in the subtree of that one), so a department page can
 * list its cities' rows. The HTTP schema must accept it, the converter must
 * forward it, and the domain schema the service validates against must keep it
 * (an unknown key would be stripped there and the filter silently dropped).
 */
import { describe, expect, it } from 'vitest';
import {
    AccommodationSearchHttpSchema,
    httpToDomainAccommodationSearch
} from '../../src/entities/accommodation/accommodation.http.schema.js';
import { AccommodationSearchSchema } from '../../src/entities/accommodation/accommodation.query.schema.js';
import {
    EventSearchHttpSchema,
    httpToDomainEventSearch
} from '../../src/entities/event/event.http.schema.js';
import { EventSearchSchema } from '../../src/entities/event/event.query.schema.js';

const ANCESTOR_ID = '15a0810c-de18-5688-b2e7-43b8b5af4116';
const DESTINATION_ID = '25a0810c-de18-5688-b2e7-43b8b5af4117';

describe('accommodation search — ancestorId (HOS-3154)', () => {
    it('forwards ancestorId (and destinationId alongside it) to the domain search', () => {
        // Arrange
        const parsed = AccommodationSearchHttpSchema.parse({
            ancestorId: ANCESTOR_ID,
            destinationId: DESTINATION_ID
        });

        // Act
        const domain = httpToDomainAccommodationSearch(parsed);

        // Assert
        expect(domain.ancestorId).toBe(ANCESTOR_ID);
        expect(domain.destinationId).toBe(DESTINATION_ID);
    });

    it('keeps ancestorId through the domain schema the service validates with', () => {
        // Act
        const domain = AccommodationSearchSchema.parse({ ancestorId: ANCESTOR_ID });

        // Assert
        expect(domain.ancestorId).toBe(ANCESTOR_ID);
    });

    it('rejects an ancestorId that is not a UUID', () => {
        // Act
        const result = AccommodationSearchHttpSchema.safeParse({ ancestorId: 'federacion' });

        // Assert
        expect(result.success).toBe(false);
    });

    it('does not invent an ancestorId when the query omits it', () => {
        // Act
        const domain = httpToDomainAccommodationSearch(AccommodationSearchHttpSchema.parse({}));

        // Assert
        expect(domain.ancestorId).toBeUndefined();
    });
});

describe('event search — ancestorId (HOS-3154)', () => {
    it('forwards ancestorId (and destinationId alongside it) to the domain search', () => {
        // Arrange
        const parsed = EventSearchHttpSchema.parse({
            ancestorId: ANCESTOR_ID,
            destinationId: DESTINATION_ID
        });

        // Act
        const domain = httpToDomainEventSearch(parsed);

        // Assert
        expect(domain.ancestorId).toBe(ANCESTOR_ID);
        expect(domain.destinationId).toBe(DESTINATION_ID);
    });

    it('keeps ancestorId through the domain schema the service validates with', () => {
        // Act
        const domain = EventSearchSchema.parse({ ancestorId: ANCESTOR_ID });

        // Assert
        expect(domain.ancestorId).toBe(ANCESTOR_ID);
    });

    it('rejects an ancestorId that is not a UUID', () => {
        // Act
        const result = EventSearchHttpSchema.safeParse({ ancestorId: 'federacion' });

        // Assert
        expect(result.success).toBe(false);
    });
});
