import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockSeedReferralProgram } = vi.hoisted(() => ({ mockSeedReferralProgram: vi.fn() }));

vi.mock('../../src/required/referralProgram.seed.js', () => ({
    seedReferralProgram: mockSeedReferralProgram
}));

import { up } from '../../src/data-migrations/0222-hos-3055-referral-program.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';

/** A migration context; the migration only hands `db` to the shared seeder. */
function fakeContext(): SeedMigrationCtx {
    return {
        db: { tx: true } as unknown as SeedMigrationCtx['db'],
        actor: {} as SeedMigrationCtx['actor'],
        models: {} as SeedMigrationCtx['models'],
        services: {} as SeedMigrationCtx['services'],
        helpers: { safeDelete: vi.fn() } as unknown as SeedMigrationCtx['helpers']
    };
}

describe('0222-hos-3055-referral-program', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('inserts the baseline row inside the migration transaction', async () => {
        // Arrange
        mockSeedReferralProgram.mockResolvedValue({ inserted: true });
        const ctx = fakeContext();

        // Act
        const result = await up(ctx);

        // Assert
        // HOS-3104: 0222 runs before 0224 creates the referee code, so it must
        // never write the pointer (FK violation on an in-order replay).
        expect(mockSeedReferralProgram).toHaveBeenCalledWith({
            tx: ctx.db,
            withRefereePromoCode: false
        });
        expect(result.summary).toMatch(/^Inserted/);
    });

    it('leaves an existing row untouched', async () => {
        // Arrange
        mockSeedReferralProgram.mockResolvedValue({ inserted: false });

        // Act
        const result = await up(fakeContext());

        // Assert
        expect(mockSeedReferralProgram).toHaveBeenCalledTimes(1);
        expect(result.summary).toMatch(/already exists/);
    });
});
