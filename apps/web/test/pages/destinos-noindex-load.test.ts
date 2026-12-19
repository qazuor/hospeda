/**
 * @file destinos-noindex-load.test.ts
 * @description HOS-1386: runs the destination page's REAL load block, count merge and
 * robots decision (sliced from the source, with the APIs doubled) and captures the
 * value the page passes to the layout as `noindex`. A failed count read must not de-index the page; a
 * measured all-zero page still is; a failed cities fetch degrades the cache but
 * never touches the robots directive.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { isResponseDegraded, markResponseDegraded } from '@/lib/cache/response-cache';
import {
    readDepartmentCityCounts,
    resolveDestinationNoindex,
    settledLoadFailed
} from '@/lib/seo/destination-noindex';

const source = readFileSync(
    resolve(__dirname, '../../src/pages/[lang]/destinos/[...path].astro'),
    'utf8'
);
// The production path: the load block, the count merge and the exact statement that
// computes the robots input the page hands to the layout (`noindex={isThinContent}`).
const loadStart = source.indexOf('// --- Previews (accommodations, events, posts)');
const loadEnd = source.indexOf('// --- Bookmark count', loadStart);
const decisionStart = source.indexOf('const isThinContent = resolveDestinationNoindex({');
const decisionEnd = source.indexOf('\n});', decisionStart) + '\n});'.length;
const block = ts.transpile(
    `(async () => { ${source.slice(loadStart, loadEnd)}\n${source.slice(decisionStart, decisionEnd)}\n__report(isThinContent); })()`
);

type Read = { readonly ok: boolean; readonly data?: unknown } | Error;
const okEmpty: Read = { ok: true, data: [] };
const zeroStats: Read = {
    ok: true,
    data: {
        accommodationsCount: 0,
        reviewsCount: 0,
        averageRating: 0,
        attractionsCount: 0,
        eventsCount: 0
    }
};

const mock = (result: Read) =>
    result instanceof Error ? vi.fn().mockRejectedValue(result) : vi.fn().mockResolvedValue(result);

async function loadThenDecide({
    stats,
    cities = okEmpty,
    department,
    destinationType
}: {
    readonly stats: Read;
    readonly cities?: Read;
    /** The department child-city list read (HOS-3154); set only for a department. */
    readonly department?: Read;
    readonly destinationType?: string;
}) {
    const isDepartment = destinationType === 'DEPARTMENT';
    const list = mock(department ?? okEmpty);
    const locals = {} as App.Locals;
    let noindex: boolean | undefined;
    await runInNewContext(block, {
        Astro: { locals },
        markResponseDegraded,
        settledLoadFailed,
        resolveDestinationNoindex,
        readDepartmentCityCounts,
        toAccommodationCardProps: ({ item }: { item: unknown }) => item,
        toEventCardProps: ({ item }: { item: unknown }) => item,
        locale: 'es',
        attractions: [],
        dest: { destinationType },
        result: { data: {} },
        isProvince: !isDepartment,
        isDepartment,
        destId: 'destination-id',
        destinationsApi: { getStats: mock(stats), getDescendants: mock(cities), list },
        accommodationsApi: { getByDestination: mock(okEmpty) },
        eventsApi: { list: mock(okEmpty) },
        postsApi: { getByRelatedDestination: mock(okEmpty) },
        console,
        __report: (value: boolean) => {
            noindex = value;
        }
    });
    return { noindex, degraded: isResponseDegraded({ locals }), list };
}

describe('destination page load -> robots decision (HOS-1386)', () => {
    it('does not noindex when getStats failed and the previews are empty', async () => {
        const result = await loadThenDecide({ stats: { ok: false } });
        expect(result.noindex).toBe(false);
        expect(result.degraded).toBe(true);
    });

    it('does not noindex when getStats rejected', async () => {
        expect((await loadThenDecide({ stats: new Error('down') })).noindex).toBe(false);
    });

    it('control: every count read succeeded with zeros is noindex', async () => {
        const result = await loadThenDecide({ stats: zeroStats });
        expect(result.noindex).toBe(true);
        expect(result.degraded).toBe(false);
    });

    it('a failed cities fetch downgrades the cache but keeps the measured-zero noindex', async () => {
        const result = await loadThenDecide({ stats: zeroStats, cities: { ok: false } });
        expect(result.degraded).toBe(true);
        expect(result.noindex).toBe(true);
    });
});

describe('department page load -> robots decision (HOS-3154)', () => {
    const cityList = (items: readonly unknown[]): Read => ({
        ok: true,
        data: { items, pagination: { page: 1, pageSize: 100, total: items.length, totalPages: 1 } }
    });

    it('a department with zero own counts is indexable through a city with content', async () => {
        const result = await loadThenDecide({
            stats: zeroStats,
            destinationType: 'DEPARTMENT',
            department: cityList([{ accommodationsCount: 0, attractions: [{ id: 'a' }] }])
        });
        expect(result.noindex).toBe(false);
        expect(result.degraded).toBe(false);
        expect(result.list).toHaveBeenCalledWith({
            ancestorId: 'destination-id',
            destinationType: 'CITY',
            includeEventCount: true,
            pageSize: 100
        });
    });

    it('a department whose cities are all thin stays noindex', async () => {
        const result = await loadThenDecide({
            stats: zeroStats,
            destinationType: 'DEPARTMENT',
            department: cityList([{ accommodationsCount: 0, attractions: [], eventsCount: 0 }])
        });
        expect(result.noindex).toBe(true);
    });

    it('a failed child-city read fails open and degrades the cache', async () => {
        const result = await loadThenDecide({
            stats: zeroStats,
            destinationType: 'DEPARTMENT',
            department: { ok: false }
        });
        expect(result.noindex).toBe(false);
        expect(result.degraded).toBe(true);
    });

    it('a non-department never makes the child-city read', async () => {
        const result = await loadThenDecide({ stats: zeroStats });
        expect(result.list).not.toHaveBeenCalled();
    });

    it('a department lists its child cities through the same section as a province', () => {
        // The cities come from the list read already made for the counts.
        expect(source).toContain('provinceCities = departmentCitiesResult.value.data.items');
        expect(source).toMatch(/provinceCities\.length > 0 &&[\s\S]{0,120}variant="cities"/);
    });
});
