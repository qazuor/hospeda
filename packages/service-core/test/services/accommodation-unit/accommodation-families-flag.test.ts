/**
 * The switch of complexes and hotels (HOS-4017, AC-22.1): off by default, on only for the
 * accounts forced on or when it is enabled for everybody.
 */
import type { FeatureFlagModel, SelectFeatureFlag } from '@repo/db';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canUseAccommodationFamilies } from '../../../src/services/accommodation-unit';
import { clearFeatureFlagCache, FeatureFlagService } from '../../../src/services/feature-flags';

const TESTER = '00000000-0000-4000-8000-000000000055';
const OTHER = '00000000-0000-4000-8000-000000000056';

/** The row as the seed creates it: off, but active. */
const SEEDED: SelectFeatureFlag = {
    id: '00000000-0000-4000-8000-000000000001',
    key: 'accommodation-families',
    description: 'Complexes and hotels',
    enabled: false,
    isActive: true,
    forceOnUserIds: [],
    forceOffUserIds: [],
    enabledForRoles: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    createdById: null,
    updatedById: null
};

/** The real flag service over a table that only answers `findByKey`. */
function flagsWith(findByKey: (key: string) => Promise<SelectFeatureFlag | null>) {
    return new FeatureFlagService({ findByKey } as unknown as FeatureFlagModel);
}

/** A table holding one row of the program's flag. */
const holding = (row: SelectFeatureFlag) =>
    flagsWith(async (key) => (key === row.key ? row : null));

describe('canUseAccommodationFamilies (HOS-4017)', () => {
    beforeEach(() => {
        clearFeatureFlagCache();
    });

    it('AC-22.1: is false without the row and with the row as seeded', async () => {
        expect(
            await canUseAccommodationFamilies(
                { userId: TESTER },
                flagsWith(async () => null)
            )
        ).toBe(false);
        expect(await canUseAccommodationFamilies({ userId: TESTER }, holding(SEEDED))).toBe(false);
    });

    it('is true only for an account forced on while the flag is off', async () => {
        const flags = holding({ ...SEEDED, forceOnUserIds: [TESTER] });
        expect(await canUseAccommodationFamilies({ userId: TESTER }, flags)).toBe(true);
        expect(await canUseAccommodationFamilies({ userId: OTHER }, flags)).toBe(false);
    });

    it('is true for everybody once enabled', async () => {
        const flags = holding({ ...SEEDED, enabled: true });
        expect(await canUseAccommodationFamilies({ userId: OTHER }, flags)).toBe(true);
    });

    it('throws a failed read instead of answering', async () => {
        const findByKey = vi.fn().mockRejectedValue(new Error('database down'));
        await expect(
            canUseAccommodationFamilies({ userId: TESTER }, flagsWith(findByKey))
        ).rejects.toThrow('database down');
        expect(findByKey).toHaveBeenCalledWith('accommodation-families');
    });
});
