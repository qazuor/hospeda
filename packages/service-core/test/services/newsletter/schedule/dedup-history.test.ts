import { NewsletterDynamicEntityTypeEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { resolveBlocks } from '../../../../src/services/newsletter/dynamic/resolve-blocks.js';
import { loadBlockHistory } from '../../../../src/services/newsletter/schedule/dedup-history.js';
import { block, ids, now, runFixture } from './run.fixtures.js';

const { rows, limit, query } = vi.hoisted(() => ({
    rows: vi.fn(),
    limit: vi.fn(),
    query: vi.fn()
}));
vi.mock('@repo/db', async (original) => ({
    ...(await original<typeof import('@repo/db')>()),
    getDb: query
}));

describe('loadBlockHistory', () => {
    it('scopes repeats by stable key even when blocks are reordered', async () => {
        const recent = { id: {}, sentAt: {}, slotAt: {} };
        // A different entity type: items are only de-duplicated within one entity type (HOS-3209).
        const other = {
            ...block,
            blockKey: 'other-key',
            entityType: NewsletterDynamicEntityTypeEnum.EVENT
        };
        query.mockReturnValue({
            select: vi
                .fn()
                .mockReturnValueOnce({
                    from: () => ({ where: () => ({ orderBy: () => ({ limit }) }) })
                })
                .mockReturnValueOnce({ from: () => ({ leftJoin: () => ({ orderBy: rows }) }) })
        });
        limit.mockReturnValue({ as: () => recent });
        rows.mockResolvedValue(
            ids.map((entityId) => ({
                runId: 'run1',
                sentAt: now,
                blockKey: block.blockKey,
                entityId
            }))
        );
        const { port } = runFixture();

        const history = await loadBlockHistory({ scheduleId: 'schedule', maxEditions: 2 });
        const run = await resolveBlocks({
            blocks: [other, block],
            phase: 'generate',
            now,
            history,
            locales: ['es'],
            port
        });
        const noFill = await resolveBlocks({
            blocks: [{ ...block, fillWithRepeats: false }],
            phase: 'generate',
            now,
            history,
            locales: ['es'],
            port
        });

        expect(limit).toHaveBeenCalledWith(2);
        expect(run.report.blocks.map(({ repeatsUsed }) => repeatsUsed)).toEqual([0, 3]);
        expect(run.blocks[1]?.repeats).toEqual(ids);
        expect(noFill.decision).toBe('skip_run');
    });

    it('de-duplicates repeats against an earlier block of the same entity type (HOS-3209)', async () => {
        const recent = { id: {}, sentAt: {}, slotAt: {} };
        const same = { ...block, blockKey: 'other-key' };
        query.mockReturnValue({
            select: vi
                .fn()
                .mockReturnValueOnce({
                    from: () => ({ where: () => ({ orderBy: () => ({ limit }) }) })
                })
                .mockReturnValueOnce({ from: () => ({ leftJoin: () => ({ orderBy: rows }) }) })
        });
        limit.mockReturnValue({ as: () => recent });
        rows.mockResolvedValue(
            ids.map((entityId) => ({
                runId: 'run1',
                sentAt: now,
                blockKey: block.blockKey,
                entityId
            }))
        );
        const { port } = runFixture();

        const history = await loadBlockHistory({ scheduleId: 'schedule', maxEditions: 2 });
        const run = await resolveBlocks({
            blocks: [block, same],
            phase: 'generate',
            now,
            history,
            locales: ['es'],
            port
        });

        expect(run.blocks[0]?.repeats).toEqual(ids);
        expect(run.blocks[1]?.itemIds.filter((id) => ids.includes(id))).toEqual([]);
    });
});
