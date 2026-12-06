/**
 * @file destination-noindex.test.ts
 * @description HOS-1386: a failed read must not de-index a destination, a measured
 * empty one still is, and an unrelated (cities) failure changes nothing.
 */
import { describe, expect, it } from 'vitest';
import { resolveDestinationNoindex } from '../../../src/lib/seo/destination-noindex';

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
});
