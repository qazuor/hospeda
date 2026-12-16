import { createHash } from 'node:crypto';
import { DEFAULT_PROMPTS, DEFAULT_RULES } from '@repo/ai-core';
import { describe, expect, it, vi } from 'vitest';
import { up } from '../../src/data-migrations/0221-hos-3123-listing-search-prompts.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';

function setup() {
    const limit = vi.fn().mockResolvedValue([]);
    const values = vi.fn().mockResolvedValue(undefined);
    const ctx = {
        db: {
            select: () => ({ from: () => ({ where: () => ({ limit }) }) }),
            insert: () => ({ values })
        },
        actor: { id: 'migration-author' }
    } as unknown as SeedMigrationCtx;
    return { ctx, limit, values };
}

describe('0221 listing search prompts', () => {
    it('inserts active v1 rows identical to the baseline and the original HOS-3049 output', async () => {
        const { ctx, values } = setup();
        const hashes = {
            search_venue: 'e44279d1b1bb901c6510a7eb88fd30595ae56106937bb995120d7d33be5087b3',
            search_experience: '545f749afb930fd960690444241bfdf8991daa54caeeb9499b08d18cbad636be'
        };

        const result = await up(ctx);

        for (const feature of ['search_venue', 'search_experience'] as const) {
            const content = DEFAULT_PROMPTS[feature];
            expect(createHash('sha256').update(content).digest('hex')).toBe(hashes[feature]);
            expect(values).toHaveBeenCalledWith({
                feature,
                content,
                rules: DEFAULT_RULES[feature],
                version: 1,
                isActive: true,
                createdBy: 'migration-author'
            });
        }
        expect(result.counts).toEqual({ search_venue: 1, search_experience: 1 });
    });

    it('skips an identity with existing history, and inserts nothing on a rerun', async () => {
        const { ctx, limit, values } = setup();
        limit.mockResolvedValueOnce([{ id: 'existing-venue-version' }]);

        const first = await up(ctx);
        limit.mockResolvedValue([{ id: 'existing-version' }]);
        const second = await up(ctx);

        expect(first.counts).toEqual({ search_venue: 0, search_experience: 1 });
        expect(second.counts).toEqual({ search_venue: 0, search_experience: 0 });
        expect(values).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ feature: 'search_experience' })
        );
    });
});
