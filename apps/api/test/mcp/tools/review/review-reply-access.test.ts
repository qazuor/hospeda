/**
 * HOS-2926 (spec §5.1 step 1) — `authorizeReviewReply` runs the reply route's
 * listing-access declaration (`EDIT` + `respond_reviews`, owner-only) and maps
 * a foreign or missing listing to the uniform not-found; every other refusal is
 * thrown as the route throws it.
 *
 * @module test/mcp/tools/review/review-reply-access
 */

import { ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { decide, throwRefusal } = vi.hoisted(() => ({
    decide: vi.fn(),
    throwRefusal: vi.fn(async () => {
        throw new Error('refusal thrown');
    })
}));

vi.mock('../../../../src/middlewares/listing-access', () => ({
    decideListingAccess: decide,
    throwListingAccessRefusal: throwRefusal
}));

import { authorizeReviewReply } from '../../../../src/mcp/tools/review/review-reply-access';

const ACC_ID = 'a1111111-1111-4111-8111-111111111111';
const actor = { id: 'u-1', roles: ['HOST'], permissions: [] } as unknown as Actor;

beforeEach(() => {
    decide.mockReset();
    throwRefusal.mockClear();
});

describe('authorizeReviewReply', () => {
    it('asks for EDIT with respond_reviews, owner-only, on the accommodation', async () => {
        // Arrange
        decide.mockResolvedValue({ result: { allowed: true }, subjectId: 'u-1', ports: {} });

        // Act
        const denied = await authorizeReviewReply({
            actor,
            vertical: VerticalEnum.ACCOMMODATION,
            listingId: ACC_ID
        });

        // Assert
        expect(denied).toBeUndefined();
        expect(decide).toHaveBeenCalledWith(
            expect.objectContaining({
                listingId: ACC_ID,
                ownerOnly: true,
                tier: 'protected',
                config: expect.objectContaining({
                    vertical: VerticalEnum.ACCOMMODATION,
                    operation: 'EDIT',
                    capabilities: ['respond_reviews']
                })
            })
        );
    });

    it.each([
        [VerticalEnum.VENUE, 'venueId'],
        [VerticalEnum.EXPERIENCE, 'experienceId']
    ] as const)('asks for EDIT with respond_reviews on a %s listing, as its reply route does (HOS-2707)', async (vertical, idParam) => {
        // Arrange
        decide.mockResolvedValue({ result: { allowed: true }, subjectId: 'u-1', ports: {} });

        // Act
        const denied = await authorizeReviewReply({ actor, vertical, listingId: ACC_ID });

        // Assert
        expect(denied).toBeUndefined();
        expect(decide).toHaveBeenCalledWith(
            expect.objectContaining({
                listingId: ACC_ID,
                ownerOnly: true,
                config: expect.objectContaining({
                    vertical,
                    idParam,
                    operation: 'EDIT',
                    capabilities: ['respond_reviews']
                })
            })
        );
    });

    it('answers the not-found for a foreign or missing listing', async () => {
        // Arrange
        decide.mockResolvedValue({
            result: { allowed: false, reason: 'NOT_FOUND' },
            subjectId: null,
            ports: {}
        });

        // Act
        const denied = await authorizeReviewReply({
            actor,
            vertical: VerticalEnum.ACCOMMODATION,
            listingId: ACC_ID
        });

        // Assert
        expect(denied?.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(throwRefusal).not.toHaveBeenCalled();
    });

    it('fails closed when there is no decision', async () => {
        // Arrange
        decide.mockResolvedValue(null);

        // Act
        const denied = await authorizeReviewReply({
            actor,
            vertical: VerticalEnum.ACCOMMODATION,
            listingId: ACC_ID
        });

        // Assert
        expect(denied?.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('throws any other refusal as the route does (missing capability)', async () => {
        // Arrange
        decide.mockResolvedValue({
            result: { allowed: false, reason: 'ENTITLEMENT_MISSING' },
            subjectId: 'u-1',
            ports: {}
        });

        // Act / Assert
        await expect(
            authorizeReviewReply({
                actor,
                vertical: VerticalEnum.ACCOMMODATION,
                listingId: ACC_ID
            })
        ).rejects.toThrow('refusal thrown');
        expect(throwRefusal).toHaveBeenCalledTimes(1);
    });
});
