import { describe, expect, it, vi } from 'vitest';
import { createIdBatcher } from '@/lib/api/id-batcher';

describe('createIdBatcher', () => {
    it.each([
        [1, 1],
        [10, 1],
        [100, 1],
        [101, 2]
    ])('loads %i IDs in %i requests', async (count, calls) => {
        const load = vi.fn(
            async ({ ids }: { ids: readonly string[] }) =>
                new Map(ids.map((id) => [id, Number(id)]))
        );
        const batcher = createIdBatcher({ maxBatch: 100, load });
        const ids = Array.from({ length: count }, (_, i) => String(i));
        expect(await Promise.all(ids.map((id) => batcher.request({ id })))).toEqual(
            ids.map(Number)
        );
        expect(load).toHaveBeenCalledTimes(calls);
        expect(load.mock.calls.flatMap(([input]) => input.ids)).toEqual(ids);
        expect(load.mock.calls.every(([input]) => input.ids.length <= 100)).toBe(true);
    });

    it('deduplicates IDs for one turn without retaining results', async () => {
        const load = vi.fn(async () => new Map([['a', 1]]));
        const batcher = createIdBatcher({ maxBatch: 100, load });
        const first = batcher.request({ id: 'a' });
        expect(batcher.request({ id: 'a' })).toBe(first);
        await expect(first).resolves.toBe(1);
        expect(load).toHaveBeenCalledExactlyOnceWith({ ids: ['a'] });
        await batcher.request({ id: 'a' });
        expect(load).toHaveBeenCalledTimes(2);
    });

    it('rejects all IDs in the failed chunk but keeps other chunks independent', async () => {
        const error = new Error('Failed batch');
        const load = vi.fn(async () => new Map([['c', 3]])).mockRejectedValueOnce(error);
        const batcher = createIdBatcher({ maxBatch: 2, load });
        expect(
            await Promise.allSettled(['a', 'b', 'c'].map((id) => batcher.request({ id })))
        ).toEqual([
            { status: 'rejected', reason: error },
            { status: 'rejected', reason: error },
            { status: 'fulfilled', value: 3 }
        ]);
    });
});
