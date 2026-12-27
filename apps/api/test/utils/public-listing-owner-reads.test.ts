/**
 * The per-owner reads of a public page are bounded (HOS-3969): the destination
 * route returns every listing, so its owners can be many more than one page's.
 */
import { VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ effectiveSet: vi.fn(), ownerListingLimitDeltas: vi.fn() }));
vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => mocks
}));

import {
    readOwnerEffectiveSets,
    readOwnerListingPhotoGrants
} from '../../src/utils/public-listing-projector';

/** 35 owners, each named twice. */
const OWNERS = Array.from({ length: 70 }, (_, index) => `owner-${index % 35}`);

describe('per-owner reads of a public page', () => {
    let running = 0;
    let peak = 0;

    /** Holds each read open for a tick and records how many overlap. */
    const tracked =
        <T>(answer: (userId: string) => T) =>
        async ({ userId }: { userId: string }) => {
            running += 1;
            peak = Math.max(peak, running);
            await new Promise((resolve) => setTimeout(resolve, 1));
            running -= 1;
            return answer(userId);
        };

    beforeEach(() => {
        running = 0;
        peak = 0;
        mocks.effectiveSet.mockReset();
        mocks.ownerListingLimitDeltas.mockReset();
    });

    it('reads every effective set once, ten at a time, and one failure denies only its owner', async () => {
        // Arrange
        const onEffectiveSetFailure = vi.fn();
        mocks.effectiveSet.mockImplementation(
            tracked((userId) => {
                if (userId === 'owner-3') throw new Error('redis down');
                return rehydrateEffectiveSet({
                    version: 1,
                    userId,
                    vertical: VerticalEnum.ACCOMMODATION,
                    hasLiveNonTrialTitle: true,
                    inheritsTouristVip: false,
                    entries: []
                });
            })
        );

        // Act
        const sets = await readOwnerEffectiveSets({
            vertical: 'accommodation',
            ownerIds: OWNERS,
            onEffectiveSetFailure
        });

        // Assert
        expect(mocks.effectiveSet).toHaveBeenCalledTimes(35);
        expect(peak).toBe(10);
        expect(sets.size).toBe(35);
        expect(onEffectiveSetFailure).toHaveBeenCalledTimes(1);
        expect(sets.get('owner-3')?.hasLiveNonTrialTitle).toBe(false);
        expect(sets.get('owner-34')?.hasLiveNonTrialTitle).toBe(true);
    });

    it('reads every owner photo grants once, ten at a time', async () => {
        // Arrange
        mocks.ownerListingLimitDeltas.mockImplementation(
            tracked((userId) => new Map([[`listing-of-${userId}`, []]]))
        );

        // Act
        const grants = await readOwnerListingPhotoGrants({
            vertical: 'accommodation',
            ownerIds: OWNERS
        });

        // Assert
        expect(mocks.ownerListingLimitDeltas).toHaveBeenCalledTimes(35);
        expect(peak).toBe(10);
        expect(grants.size).toBe(35);
    });
});
