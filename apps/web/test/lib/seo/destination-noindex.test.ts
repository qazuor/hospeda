/**
 * @file destination-noindex.test.ts
 * @description HOS-1386: a failed read must not de-index a destination, a measured
 * empty one still is, and an unrelated (cities) failure changes nothing.
 */
import { describe, expect, it } from 'vitest';
import {
    readDepartmentCityCounts,
    resolveDestinationNoindex
} from '../../../src/lib/seo/destination-noindex';

const ok = (data: unknown): PromiseSettledResult<unknown> => ({
    status: 'fulfilled',
    value: { ok: true, data }
});
const failed: PromiseSettledResult<unknown> = { status: 'fulfilled', value: { ok: false } };
const zeros = { accommodationsCount: 0, attractionsCount: 0, eventsCount: 0 };

describe('resolveDestinationNoindex', () => {
    it('does not noindex when getStats failed and the previews are empty', () => {
        expect(
            resolveDestinationNoindex({
                reads: { accResult: ok([]), eventsResult: ok({ items: [] }), statsResult: failed },
                counts: zeros
            })
        ).toBe(false);
    });

    it('does not noindex when a read rejected', () => {
        expect(
            resolveDestinationNoindex({
                reads: {
                    accResult: { status: 'rejected', reason: new Error('x') },
                    eventsResult: ok({}),
                    statsResult: ok({})
                },
                counts: zeros
            })
        ).toBe(false);
    });

    it('does not noindex when the fetch block never completed', () => {
        expect(resolveDestinationNoindex({ reads: null, counts: zeros })).toBe(false);
    });

    it('control: all reads ok and all counts zero IS noindex', () => {
        expect(
            resolveDestinationNoindex({
                reads: { accResult: ok([]), eventsResult: ok({}), statsResult: ok({}) },
                counts: zeros
            })
        ).toBe(true);
    });

    describe('department rule (HOS-3154)', () => {
        const reads = { accResult: ok([]), eventsResult: ok({}), statsResult: ok({}) };
        const indexableCity = { accommodationsCount: 3, attractionsCount: 0, eventsCount: 0 };

        it('does not noindex a department with an indexable child city', () => {
            expect(
                resolveDestinationNoindex({
                    reads,
                    counts: zeros,
                    destinationType: 'DEPARTMENT',
                    childCityCounts: [indexableCity]
                })
            ).toBe(false);
        });

        it('noindexes a department whose child cities are all thin', () => {
            expect(
                resolveDestinationNoindex({
                    reads,
                    counts: zeros,
                    destinationType: 'DEPARTMENT',
                    childCityCounts: [{ ...zeros }]
                })
            ).toBe(true);
        });

        it('does not noindex a department whose child cities are unknown (fail open)', () => {
            for (const childCityCounts of [null, undefined]) {
                expect(
                    resolveDestinationNoindex({
                        reads,
                        counts: zeros,
                        destinationType: 'DEPARTMENT',
                        childCityCounts
                    })
                ).toBe(false);
            }
        });

        it('an unknown child list changes nothing for a non-department', () => {
            expect(
                resolveDestinationNoindex({
                    reads,
                    counts: zeros,
                    destinationType: 'CITY',
                    childCityCounts: null
                })
            ).toBe(true);
        });
    });
});

describe('readDepartmentCityCounts (HOS-3154)', () => {
    const page = (items: readonly unknown[], total = items.length) =>
        ok({ items, pagination: { page: 1, pageSize: 100, total, totalPages: 1 } });

    it('maps each listed city to the same three counts the sitemap reads', () => {
        expect(
            readDepartmentCityCounts({
                settled: page([
                    { accommodationsCount: 2, attractions: [{}, {}], eventsCount: 1 },
                    { accommodationsCount: 0, attractions: [], eventsCount: 4 }
                ])
            })
        ).toEqual([
            { accommodationsCount: 2, attractionsCount: 2, eventsCount: 1 },
            { accommodationsCount: 0, attractionsCount: 0, eventsCount: 4 }
        ]);
    });

    it('a successful empty list is a measured "no cities", not unknown', () => {
        expect(readDepartmentCityCounts({ settled: page([]) })).toEqual([]);
    });

    it('is unknown (null) when the read failed, rejected, or came back partial', () => {
        expect(readDepartmentCityCounts({ settled: failed })).toBeNull();
        expect(
            readDepartmentCityCounts({ settled: { status: 'rejected', reason: new Error('x') } })
        ).toBeNull();
        expect(readDepartmentCityCounts({ settled: page([{}], 101) })).toBeNull();
        expect(readDepartmentCityCounts({ settled: ok({}) })).toBeNull();
    });
});
