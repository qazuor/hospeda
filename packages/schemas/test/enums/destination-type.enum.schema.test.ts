import { describe, expect, it } from 'vitest';
import {
    DESTINATION_TYPE_LEVELS,
    DestinationTypeEnum
} from '../../src/enums/destination-type.enum.js';

// The enum values, the level of each type and the generic schema cases:
// test/enums/enums.snapshot.test.ts. What stays here are the invariants of the
// level map, which a snapshot only records and never checks.
describe('DESTINATION_TYPE_LEVELS', () => {
    it('should have an entry for every destination type', () => {
        for (const type of Object.values(DestinationTypeEnum)) {
            expect(DESTINATION_TYPE_LEVELS[type]).toBeDefined();
            expect(typeof DESTINATION_TYPE_LEVELS[type]).toBe('number');
        }
    });

    it('should have unique levels for each type', () => {
        const levels = Object.values(DESTINATION_TYPE_LEVELS);
        const uniqueLevels = new Set(levels);
        expect(uniqueLevels.size).toBe(levels.length);
    });

    it('should have consecutive levels starting from 0', () => {
        const levels = Object.values(DESTINATION_TYPE_LEVELS).sort((a, b) => a - b);
        for (let i = 0; i < levels.length; i++) {
            expect(levels[i]).toBe(i);
        }
    });
});
