import { describe, expect, it } from 'vitest';
import {
    MAX_WEEKLY_COPIES,
    weeklyCopies
} from '../../../src/services/experience/experience-departure.repeat';

// 2027-01-02 09:00 in Argentina.
const from = new Date('2027-01-02T12:00:00.000Z');
const now = new Date('2026-12-27T12:00:00.000Z');

describe('weeklyCopies', () => {
    it('includes the until day, at the same Argentina time', () => {
        // Act
        const { fresh } = weeklyCopies({ from, until: '2027-01-16', now, taken: [] });

        // Assert
        expect(fresh.map((date) => date.toISOString())).toEqual([
            '2027-01-09T12:00:00.000Z',
            '2027-01-16T12:00:00.000Z'
        ]);
    });

    it('reads the until day in Argentina, not in UTC', () => {
        // Arrange: 22:00 on Saturday in Argentina is Sunday in UTC.
        const late = new Date('2027-01-03T01:00:00.000Z');

        // Act
        const { fresh } = weeklyCopies({ from: late, until: '2027-01-09', now, taken: [] });

        // Assert
        expect(fresh).toHaveLength(1);
    });

    it('counts the instants already taken as duplicates', () => {
        // Act
        const result = weeklyCopies({
            from,
            until: '2027-01-16',
            now,
            taken: [new Date('2027-01-09T12:00:00.000Z')]
        });

        // Assert
        expect(result.duplicates).toBe(1);
        expect(result.fresh).toHaveLength(1);
    });

    it('stops at the technical cap', () => {
        // Act
        const { fresh } = weeklyCopies({ from, until: '2030-01-01', now, taken: [] });

        // Assert
        expect(fresh).toHaveLength(MAX_WEEKLY_COPIES);
    });

    it('proposes no past instant when the source is old', () => {
        // Act
        const { fresh } = weeklyCopies({
            from: new Date('2026-12-01T12:00:00.000Z'),
            until: '2027-01-05',
            now,
            taken: []
        });

        // Assert
        expect(fresh.map((date) => date.toISOString())).toEqual([
            '2026-12-29T12:00:00.000Z',
            '2027-01-05T12:00:00.000Z'
        ]);
    });
});
