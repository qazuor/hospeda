import { describe, expect, it } from 'vitest';
import { transformExperienceDepartures } from '../../../src/lib/api/experience-departures';

describe('transformExperienceDepartures', () => {
    it('keeps the remaining seats of each departure', () => {
        // Arrange
        const items = [
            {
                id: 'a',
                startsAt: '2099-01-01T12:00:00Z',
                capacity: 10,
                remaining: 7,
                status: 'SCHEDULED' as const
            },
            {
                id: 'b',
                startsAt: '2099-01-02T12:00:00Z',
                capacity: null,
                remaining: null,
                status: 'SCHEDULED' as const
            }
        ];

        // Act
        const rows = transformExperienceDepartures({ items });

        // Assert
        expect(rows.map((row) => row.remaining)).toEqual([7, null]);
    });
});
