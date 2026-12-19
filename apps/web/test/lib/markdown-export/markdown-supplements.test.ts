/**
 * HOS-962 review round 1, points 3 and 4: the extra reads a twin makes, each
 * the same read its HTML page makes.
 */
import { describe, expect, it, vi } from 'vitest';
import {
    createDestinationSupplement,
    createListingFaqSupplement,
    measureDestinationCounts
} from '@/lib/markdown-export/markdown-supplements';

const DEST_ID = '22222222-2222-4222-8222-222222222222';

const okList = (items: readonly unknown[], total?: number) => ({
    ok: true,
    data: total === undefined ? { items } : { items, pagination: { total } }
});
const okStats = (counts: Record<string, number>) => ({ ok: true, data: counts });
const failed = { ok: false, error: { status: 500 } };

function fetchers({
    accommodations = okList([]),
    events = okList([], 0),
    stats = okStats({ accommodationsCount: 0, attractionsCount: 0, eventsCount: 0 }),
    departmentCities = okList([], 0)
}: {
    readonly accommodations?: unknown;
    readonly events?: unknown;
    readonly stats?: unknown;
    readonly departmentCities?: unknown;
} = {}) {
    return {
        getAccommodations: vi.fn(async () => accommodations),
        listEvents: vi.fn(async () => events),
        getStats: vi.fn(async () => stats),
        listDepartmentCities: vi.fn(async () => departmentCities)
    };
}

describe('createDestinationSupplement — the page noindex decision (resolveDestinationNoindex)', () => {
    it('a destination with nothing measured is noindex, and the reads are the page reads', async () => {
        // Arrange
        const deps = fetchers();
        const load = createDestinationSupplement({ fetchers: deps });

        // Act
        const supplement = await load({ payload: { id: DEST_ID, attractions: [] } });

        // Assert
        expect(supplement).toEqual({ contentNoindex: true, degraded: false });
        expect(deps.getAccommodations).toHaveBeenCalledWith({ destinationId: DEST_ID });
        expect(deps.listEvents).toHaveBeenCalledWith({ destinationId: DEST_ID });
        expect(deps.getStats).toHaveBeenCalledWith({ id: DEST_ID });
        expect(deps.listDepartmentCities).not.toHaveBeenCalled();
    });

    it.each([
        ['an accommodation in the list', { accommodations: okList([{ id: 'a' }]) }, []],
        ['an event total', { events: okList([], 4) }, []],
        [
            'a stats count',
            {
                stats: okStats({ accommodationsCount: 0, attractionsCount: 0, eventsCount: 2 })
            },
            []
        ],
        ['an attraction on the payload', {}, [{ id: 'poi' }]]
    ])('is indexable with %s', async (_label, reads, attractions) => {
        const load = createDestinationSupplement({ fetchers: fetchers(reads) });

        const supplement = await load({ payload: { id: DEST_ID, attractions } });

        expect(supplement.contentNoindex).toBe(false);
        expect(supplement.degraded).toBe(false);
    });

    it('a failed count read is unknown, not thin: indexable but degraded (never cached)', async () => {
        const load = createDestinationSupplement({ fetchers: fetchers({ stats: failed }) });

        const supplement = await load({ payload: { id: DEST_ID, attractions: [] } });

        expect(supplement).toEqual({ contentNoindex: false, degraded: true });
    });

    it('a read that throws degrades the same way', async () => {
        const deps = fetchers();
        deps.listEvents.mockRejectedValueOnce(new Error('down'));
        const load = createDestinationSupplement({ fetchers: deps });

        const supplement = await load({ payload: { id: DEST_ID, attractions: [] } });

        expect(supplement).toEqual({ contentNoindex: false, degraded: true });
    });
});

describe('createDestinationSupplement — departments (HOS-3154)', () => {
    const payload = { id: DEST_ID, destinationType: 'DEPARTMENT', attractions: [] };

    it('is indexable when a child city is, reading the cities the page reads', async () => {
        const deps = fetchers({
            departmentCities: okList(
                [{ accommodationsCount: 0, attractions: [], eventsCount: 2 }],
                1
            )
        });
        const load = createDestinationSupplement({ fetchers: deps });

        const supplement = await load({ payload });

        expect(supplement).toEqual({ contentNoindex: false, degraded: false });
        expect(deps.listDepartmentCities).toHaveBeenCalledWith({ ancestorId: DEST_ID });
    });

    it('is noindex when every child city is thin', async () => {
        const load = createDestinationSupplement({
            fetchers: fetchers({
                departmentCities: okList(
                    [{ accommodationsCount: 0, attractions: [], eventsCount: 0 }],
                    1
                )
            })
        });

        expect(await load({ payload })).toEqual({ contentNoindex: true, degraded: false });
    });

    it('a failed child-city read fails open and degrades the twin', async () => {
        const load = createDestinationSupplement({
            fetchers: fetchers({ departmentCities: failed })
        });

        expect(await load({ payload })).toEqual({ contentNoindex: false, degraded: true });
    });
});

describe('measureDestinationCounts mirrors the page arithmetic', () => {
    it('keeps the larger of the stats aggregate, the list total and the shown cards', () => {
        const counts = measureDestinationCounts({
            reads: {
                accResult: { status: 'fulfilled', value: okList([{}, {}, {}, {}, {}]) },
                eventsResult: { status: 'fulfilled', value: okList([{}], 9) },
                statsResult: {
                    status: 'fulfilled',
                    value: okStats({ accommodationsCount: 2, attractionsCount: 1, eventsCount: 0 })
                }
            },
            attractionsCount: 3
        });

        expect(counts).toEqual({ accommodationsCount: 5, eventsCount: 9, attractionsCount: 3 });
    });

    it('falls back to the list counts when the stats read failed', () => {
        const counts = measureDestinationCounts({
            reads: {
                accResult: { status: 'fulfilled', value: okList([{}, {}]) },
                eventsResult: { status: 'rejected', reason: new Error('x') },
                statsResult: { status: 'fulfilled', value: failed }
            },
            attractionsCount: 0
        });

        expect(counts).toEqual({ accommodationsCount: 2, eventsCount: 0, attractionsCount: 0 });
    });
});

describe('createListingFaqSupplement — the dedicated FAQ endpoint, as the page uses it', () => {
    it('is not read when the detail payload embeds FAQs', async () => {
        const fetchFaqs = vi.fn();
        const load = createListingFaqSupplement({ fetchFaqs });

        const supplement = await load({ payload: { id: 'v1', faqs: [{ question: 'q' }] } });

        expect(supplement).toEqual({});
        expect(fetchFaqs).not.toHaveBeenCalled();
    });

    it('is read by id when the payload embeds none', async () => {
        const rows = [{ question: 'q', answer: 'a' }];
        const fetchFaqs = vi.fn(async () => ({ ok: true, data: rows }));
        const load = createListingFaqSupplement({ fetchFaqs });

        const supplement = await load({ payload: { id: 'v1', faqs: [] } });

        expect(fetchFaqs).toHaveBeenCalledWith({ id: 'v1' });
        expect(supplement).toEqual({ fetchedFaqs: rows });
    });

    it('a successful empty list is complete, not degraded', async () => {
        const load = createListingFaqSupplement({
            fetchFaqs: async () => ({ ok: true, data: [] })
        });

        expect(await load({ payload: { id: 'v1', faqs: [] } })).toEqual({ fetchedFaqs: [] });
    });

    it('degrades when the needed read fails, throws, or answers a degraded 2xx', async () => {
        const failing = createListingFaqSupplement({ fetchFaqs: async () => ({ ok: false }) });
        const throwing = createListingFaqSupplement({
            fetchFaqs: async () => {
                throw new Error('down');
            }
        });
        const rows = [{ question: 'q', answer: 'a' }];
        const degraded = createListingFaqSupplement({
            fetchFaqs: async () => ({ ok: true, data: rows, degraded: true as const })
        });

        expect(await failing({ payload: { id: 'v1' } })).toEqual({ degraded: true });
        expect(await throwing({ payload: { id: 'v1' } })).toEqual({ degraded: true });
        expect(await degraded({ payload: { id: 'v1' } })).toEqual({
            fetchedFaqs: rows,
            degraded: true
        });
    });

    it('a failing endpoint does not degrade a twin that never needed it', async () => {
        const load = createListingFaqSupplement({ fetchFaqs: async () => ({ ok: false }) });

        expect(await load({ payload: { id: 'v1', faqs: [{ question: 'q' }] } })).toEqual({});
    });
});
