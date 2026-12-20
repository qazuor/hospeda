/**
 * HOS-3154 regression: `httpToDomainDestinationSearch` used to drop the
 * hierarchy filters (`ancestorId`, `parentDestinationId`, `level`), so the
 * public destination list ignored them and returned every destination.
 * Kept apart from `destination.http.schema.test.ts` (500-line limit).
 */
import { describe, expect, it } from 'vitest';
import {
    DestinationSearchHttpSchema,
    httpToDomainDestinationSearch
} from '../../../src/entities/destination/destination.http.schema.js';
import { DestinationTypeEnum } from '../../../src/enums/destination-type.enum.js';

describe('httpToDomainDestinationSearch — hierarchy filters (HOS-3154)', () => {
    it('should forward every hierarchy filter to the domain output', () => {
        // Arrange
        const ancestorId = '15a0810c-de18-5688-b2e7-43b8b5af4116';
        const parentDestinationId = '25a0810c-de18-5688-b2e7-43b8b5af4117';
        const parsed = DestinationSearchHttpSchema.parse({
            ancestorId,
            parentDestinationId,
            level: '3',
            destinationType: DestinationTypeEnum.CITY
        });

        // Act
        const result = httpToDomainDestinationSearch(parsed);

        // Assert
        expect(result.ancestorId).toBe(ancestorId);
        expect(result.parentDestinationId).toBe(parentDestinationId);
        expect(result.level).toBe(3);
        expect(result.destinationType).toBe(DestinationTypeEnum.CITY);
    });
});
