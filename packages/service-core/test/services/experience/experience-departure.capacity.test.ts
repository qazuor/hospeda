import { describe, expect, it } from 'vitest';
import { remainingSeats } from '../../../src/services/experience/experience-departure.capacity';

describe('remainingSeats', () => {
    it.each([
        [10, 0, 'SCHEDULED', 10],
        [10, 3, 'SCHEDULED', 7],
        [10, 12, 'SCHEDULED', 0],
        [10, 0, 'FULL', 0],
        [null, 0, 'SCHEDULED', null],
        [null, 0, 'FULL', null]
    ] as const)('capacity %s with %i confirmed and status %s leaves %s', (capacity, confirmed, status, expected) => {
        // Act
        const result = remainingSeats({ capacity, confirmed, status });

        // Assert
        expect(result.remaining).toBe(expected);
    });
});
