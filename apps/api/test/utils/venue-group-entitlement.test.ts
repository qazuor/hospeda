/**
 * HOS-2277 / HOS-2278: `isOwnerGroupEntitled` asks about the OWNER's
 * `venue_group_reservations` key and FAILS CLOSED. It is the callback every gated
 * entry point passes to the services (the guest request, the `allowsGroups`
 * switch and the benefit writes), so this is where "an unreadable plan refuses"
 * is pinned once.
 */
import { EntitlementKeyEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { effectiveSetOf } from '../routes/venue-reservation/harness';

const mocks = vi.hoisted(() => ({ effectiveSet: vi.fn() }));

vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ effectiveSet: mocks.effectiveSet })
}));
vi.mock('../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const { isOwnerGroupEntitled } = await import('../../src/utils/venue-group-entitlement');

const OWNER_ID = '11111111-1111-4111-8111-111111111111';

describe('isOwnerGroupEntitled', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('is true when the owner plan grants venue_group_reservations', async () => {
        // Arrange
        mocks.effectiveSet.mockImplementation(async ({ userId, vertical }) =>
            effectiveSetOf({
                userId,
                vertical,
                keys: [EntitlementKeyEnum.VENUE_GROUP_RESERVATIONS]
            })
        );

        // Act
        const entitled = await isOwnerGroupEntitled({ ownerId: OWNER_ID });

        // Assert
        expect(entitled).toBe(true);
        expect(mocks.effectiveSet).toHaveBeenCalledWith(
            expect.objectContaining({ userId: OWNER_ID, vertical: 'venue' })
        );
    });

    it('is false when only venue_reservations is granted: the keys are independent', async () => {
        // Arrange
        mocks.effectiveSet.mockImplementation(async ({ userId, vertical }) =>
            effectiveSetOf({ userId, vertical, keys: [EntitlementKeyEnum.VENUE_RESERVATIONS] })
        );

        // Act
        const entitled = await isOwnerGroupEntitled({ ownerId: OWNER_ID });

        // Assert
        expect(entitled).toBe(false);
    });

    it('is false, never a throw, when the effective set cannot be read (fail closed)', async () => {
        // Arrange
        mocks.effectiveSet.mockRejectedValue(new Error('billing unavailable'));

        // Act
        const entitled = await isOwnerGroupEntitled({ ownerId: OWNER_ID });

        // Assert
        expect(entitled).toBe(false);
    });
});
