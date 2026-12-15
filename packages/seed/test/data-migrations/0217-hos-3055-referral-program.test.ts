import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockSeedReferralProgram } = vi.hoisted(() => ({ mockSeedReferralProgram: vi.fn() }));

vi.mock('../../src/required/referralProgram.seed.js', () => ({
    seedReferralProgram: mockSeedReferralProgram
}));

import { up } from '../../src/data-migrations/0217-hos-3055-referral-program.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';

/** A migration context whose `users` lookup returns `systemUserRows`. */
function fakeContext(systemUserRows: readonly unknown[]): SeedMigrationCtx {
    const db = {
        select: () => ({
            from: () => ({ where: () => ({ limit: async () => systemUserRows }) })
        })
    };
    return {
        db: db as unknown as SeedMigrationCtx['db'],
        actor: {} as SeedMigrationCtx['actor'],
        models: {} as SeedMigrationCtx['models'],
        services: {} as SeedMigrationCtx['services'],
        helpers: { safeDelete: vi.fn() } as unknown as SeedMigrationCtx['helpers']
    };
}

describe('0217-hos-3055-referral-program', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('inserts the baseline row inside the migration transaction', async () => {
        // Arrange
        mockSeedReferralProgram.mockResolvedValue({ inserted: true });
        const ctx = fakeContext([{ id: 'a0000000-0000-4000-8000-000000000001' }]);

        // Act
        const result = await up(ctx);

        // Assert
        expect(mockSeedReferralProgram).toHaveBeenCalledWith({ tx: ctx.db });
        expect(result.summary).toMatch(/^Inserted/);
    });

    it('leaves an existing row untouched', async () => {
        // Arrange
        mockSeedReferralProgram.mockResolvedValue({ inserted: false });

        // Act
        const result = await up(fakeContext([{ id: 'x' }]));

        // Assert
        expect(result.summary).toMatch(/already exists/);
    });

    it('refuses when the system user is missing, before writing anything', async () => {
        // Act / Assert
        await expect(up(fakeContext([]))).rejects.toThrow(/system user .* is missing/);
        expect(mockSeedReferralProgram).not.toHaveBeenCalled();
    });
});
