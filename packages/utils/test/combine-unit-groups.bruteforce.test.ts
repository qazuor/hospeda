/**
 * @file combine-unit-groups.bruteforce.test.ts
 * @description Compares combineUnitGroups with an independent brute force that applies the
 * rules literally, over small random listings from a fixed seed (HOS-55, US-9).
 */

import { describe, expect, it } from 'vitest';
import {
    type CombinableUnitGroup,
    type CombineUnitGroupsResult,
    combineUnitGroups
} from '../src/index';

const CASES = 1500;
const SEED = 55;

/** Deterministic PRNG (mulberry32) returning integers in [min, max]. */
function createRandomInt(seed: number): (min: number, max: number) => number {
    let state = seed;
    return (min, max) => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        const unit = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        return min + Math.floor(unit * (max - min + 1));
    };
}

/** Every vector of counts from 0 to each limit. */
function enumerateCounts(limits: readonly number[]): number[][] {
    return limits.reduce<number[][]>(
        (vectors, limit) =>
            vectors.flatMap((vector) =>
                Array.from({ length: limit + 1 }, (_, count) => [...vector, count])
            ),
        [[]]
    );
}

function bruteForce(
    groups: readonly CombinableUnitGroup[],
    guests: number
): CombineUnitGroupsResult {
    const sizes = groups.map((g) => (g.saleMode === 'BED' ? 1 : g.capacity));
    const limits = groups.map((g) =>
        g.saleMode === 'BED' ? g.available * g.capacity : g.available
    );
    const sumBy = (counts: readonly number[], values: readonly number[]) =>
        counts.reduce((sum, count, i) => sum + count * (values[i] ?? 0), 0);
    const prices = groups.map((g) => g.priceMinor);
    const ones = groups.map(() => 1);

    const options = enumerateCounts(limits)
        .map((counts) => ({
            counts,
            totalMinor: sumBy(counts, prices),
            places: sumBy(counts, sizes),
            pieces: sumBy(counts, ones)
        }))
        .filter(
            ({ counts, places }) =>
                places >= guests &&
                counts.every((count, i) => count === 0 || places - (sizes[i] ?? 0) < guests)
        )
        .sort((a, b) => {
            if (a.totalMinor !== b.totalMinor) return a.totalMinor - b.totalMinor;
            if (a.places !== b.places) return a.places - b.places;
            if (a.pieces !== b.pieces) return a.pieces - b.pieces;
            const i = a.counts.findIndex((count, index) => count !== b.counts[index]);
            return (b.counts[i] ?? 0) - (a.counts[i] ?? 0);
        })
        .slice(0, 3)
        .map(({ counts, totalMinor, places }) => ({
            items: counts
                .map((count, i) => ({ groupId: groups[i]?.id ?? '', count }))
                .filter(({ count }) => count > 0),
            totalMinor,
            places
        }));

    return { maxGuests: sumBy(limits, sizes), options };
}

describe('combineUnitGroups against brute force', () => {
    it(`gives the same options in the same order in ${CASES} random listings`, () => {
        // Arrange
        const randomInt = createRandomInt(SEED);
        const seen = { dorm: 0, full: 0, empty: 0, tied: 0 };

        for (let run = 0; run < CASES; run++) {
            const groups = Array.from({ length: randomInt(1, 4) }, (_, i): CombinableUnitGroup => {
                const isDorm = randomInt(1, 3) === 1;
                return {
                    id: `g${i}`,
                    capacity: isDorm ? randomInt(1, 3) : randomInt(1, 5),
                    // Few distinct prices, so ties are common
                    priceMinor: randomInt(0, 4) * 1000,
                    currency: 'ARS',
                    available: isDorm ? randomInt(0, 2) : randomInt(0, 4),
                    saleMode: isDorm ? 'BED' : 'UNIT'
                };
            });
            const guests = randomInt(1, 14);

            // Act
            const actual = combineUnitGroups({ groups, currency: 'ARS', guests, maxResults: 3 });

            // Assert
            const expected = bruteForce(groups, guests);
            expect(actual, JSON.stringify({ run, guests, groups })).toEqual(expected);

            if (groups.some((g) => g.saleMode === 'BED' && g.available > 0)) seen.dorm++;
            if (expected.options.length === 3) seen.full++;
            if (expected.options.length === 0) seen.empty++;
            const totals = expected.options.map(({ totalMinor }) => totalMinor);
            if (new Set(totals).size < totals.length) seen.tied++;
        }

        // The sample must exercise what this test claims to cover
        for (const count of Object.values(seen)) {
            expect(count).toBeGreaterThan(100);
        }
    });
});
