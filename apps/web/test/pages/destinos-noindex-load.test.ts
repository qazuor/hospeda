/**
 * @file destinos-noindex-load.test.ts
 * @description HOS-1386: runs the destination page's REAL load block (sliced from
 * the source, with the APIs doubled) and feeds what it recorded in `countReads`
 * into the robots decision. A failed count read must not de-index the page; a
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
    type DestinationCountReads,
    resolveDestinationNoindex,
    settledLoadFailed
} from '@/lib/seo/destination-noindex';

const source = readFileSync(
    resolve(__dirname, '../../src/pages/[lang]/destinos/[...path].astro'),
    'utf8'
);
const start = source.indexOf('function extractItems(');
const end = source.indexOf("if (statsResult.status === 'fulfilled'", start);
const block = ts.transpile(
    `(async () => { ${source.slice(start, end)} __report(countReads); } catch (error) { throw error; } })()`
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
    cities = okEmpty
}: {
    readonly stats: Read;
    readonly cities?: Read;
}) {
    const locals = {} as App.Locals;
    let reads: DestinationCountReads | null | undefined;
    await runInNewContext(block, {
        Astro: { locals },
        markResponseDegraded,
        settledLoadFailed,
        isProvince: true,
        destId: 'destination-id',
        parentDestinationId: undefined,
        provinceCities: [],
        accCards: [],
        eventCards: [],
        accCount: 0,
        eventsCount: 0,
        destinationsApi: { getStats: mock(stats), getDescendants: mock(cities) },
        accommodationsApi: { getByDestination: mock(okEmpty) },
        eventsApi: { list: mock(okEmpty) },
        postsApi: { getByRelatedDestination: mock(okEmpty) },
        __report: (value: DestinationCountReads | null) => {
            reads = value;
        }
    });
    const zeros = { accommodationsCount: 0, attractionsCount: 0, eventsCount: 0 };
    return {
        noindex: resolveDestinationNoindex({ reads: reads ?? null, counts: zeros }),
        degraded: isResponseDegraded({ locals })
    };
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
