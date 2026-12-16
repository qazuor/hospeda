/**
 * The public verification badge of venues and experiences is owner-gated (HOS-3048).
 *
 * Mirrors the accommodation badge gate (HOS-1809, `public-accommodation-projection.test.ts`):
 * `isVerified` leaves the public payload unless the OWNER's effective set carries
 * `has_verification_badge`, and the public schema then reads the missing field as `false`.
 * An owner whose set cannot be read is treated as holding nothing (fail closed).
 *
 * @module test/utils/public-listing-verified-gate
 */
import { ExperiencePublicSchema, VenuePublicSchema } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ effectiveSet: vi.fn() }));
vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ effectiveSet: mocks.effectiveSet })
}));

import { projectPublicListings } from '../../src/utils/public-listing-projector';

let keysByOwner: Record<string, string[]> = {};

const VERTICALS = [
    { vertical: 'venue', businessLines: ['food'], schema: VenuePublicSchema },
    { vertical: 'experience', businessLines: ['standard'], schema: ExperiencePublicSchema }
] as const;

describe.each(VERTICALS)('public $vertical verification badge gate', ({
    vertical,
    businessLines,
    schema
}) => {
    beforeEach(() => {
        keysByOwner = {};
        mocks.effectiveSet.mockReset().mockImplementation(({ userId, vertical: v }) =>
            userId === 'broken'
                ? Promise.reject(new Error('unavailable'))
                : Promise.resolve(
                      rehydrateEffectiveSet({
                          version: 1,
                          userId,
                          vertical: v,
                          hasLiveNonTrialTitle: false,
                          inheritsTouristVip: false,
                          entries: (keysByOwner[userId] ?? []).map((key) => ({
                              key,
                              value: 1,
                              strategy: 'MAX' as const
                          }))
                      })
                  )
        );
    });

    async function project(ownerId: string) {
        const [item] = await projectPublicListings({
            vertical,
            listings: [{ id: `l-${ownerId}`, ownerId, businessLines, isVerified: true }]
        });
        return item as Record<string, unknown>;
    }

    it('keeps isVerified when the owner holds has_verification_badge', async () => {
        // Arrange
        keysByOwner.premium = ['has_verification_badge'];

        // Act
        const result = await project('premium');

        // Assert
        expect(result.isVerified).toBe(true);
    });

    it('removes isVerified when the owner lacks the entitlement', async () => {
        // Arrange
        keysByOwner.basic = ['can_embed_video'];

        // Act
        const result = await project('basic');

        // Assert
        expect('isVerified' in result).toBe(false);
    });

    it('fails closed when the owner effective set cannot be read', async () => {
        // Act
        const result = await project('broken');

        // Assert
        expect('isVerified' in result).toBe(false);
    });

    it('the public schema publishes the removed flag as false and the kept one as true', () => {
        // Arrange
        const minimal = { id: '11111111-1111-4111-8111-111111111111' };

        // Act
        const shape = (
            schema as unknown as { shape: Record<string, { parse: (v: unknown) => unknown }> }
        ).shape;

        // Assert
        expect(shape.isVerified?.parse(undefined)).toBe(false);
        expect(shape.isVerified?.parse(true)).toBe(true);
        expect(minimal.id).toBeDefined();
    });
});
