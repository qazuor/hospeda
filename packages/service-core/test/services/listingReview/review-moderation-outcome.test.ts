/**
 * `moderateReviewWithOutcome` of the venue and experience review services (HOS-3050).
 *
 * `transitioned` must be the answer of the CONDITIONAL write (`claimModeration`),
 * never a guess from a read taken earlier: it is what keeps two concurrent approvals
 * from both notifying the owner.
 */
import { ModerationStatusEnum, PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExperienceReviewService } from '../../../src/services/experience/experience.review.service';
import { VenueReviewService } from '../../../src/services/venue/venue.review.service';
import type { Actor } from '../../../src/types';
import * as permissionUtils from '../../../src/utils/permission';

const REVIEW_ID = '00000000-0000-4000-a000-000000000001';
const LISTING_ID = '00000000-0000-4000-a000-000000000002';

const CASES = [
    {
        name: 'venue',
        Service: VenueReviewService,
        listingKey: 'venueId',
        perm: PermissionEnum.VENUE_MODERATE_REVIEW
    },
    {
        name: 'experience',
        Service: ExperienceReviewService,
        listingKey: 'experienceId',
        perm: PermissionEnum.EXPERIENCE_MODERATE_REVIEW
    }
] as const;

describe.each(CASES)('$name moderateReviewWithOutcome', ({ Service, listingKey, perm }) => {
    const admin: Actor = { id: 'admin-1', roles: [RoleEnum.ADMIN], permissions: [perm] };

    function build(
        claim: boolean | Error,
        review: Record<string, unknown> | null = {
            id: REVIEW_ID,
            [listingKey]: LISTING_ID,
            deletedAt: null
        }
    ) {
        const service: any = new (Service as new (c: unknown) => unknown)({});
        service.model = {
            entityName: 'review',
            findById: vi.fn().mockResolvedValue(review),
            claimModeration:
                claim instanceof Error
                    ? vi.fn().mockRejectedValue(claim)
                    : vi.fn().mockResolvedValue(claim),
            update: vi.fn().mockImplementation(async (_w: unknown, data: object) => ({
                id: REVIEW_ID,
                [listingKey]: LISTING_ID,
                ...data
            }))
        };
        service._recomputeListingRating = vi.fn().mockResolvedValue(undefined);
        return service;
    }

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(permissionUtils, 'hasPermission').mockImplementation((actor, permission) =>
            (actor as Actor).permissions.includes(permission)
        );
    });

    it('reports transitioned=true when the conditional write changed the state', async () => {
        const service = build(true);

        const result = await service.moderateReviewWithOutcome(
            { id: REVIEW_ID, decision: ModerationStatusEnum.APPROVED },
            admin
        );

        expect(result.data?.transitioned).toBe(true);
        expect(service.model.claimModeration).toHaveBeenCalledWith(
            expect.objectContaining({
                id: REVIEW_ID,
                decision: ModerationStatusEnum.APPROVED,
                moderatedById: 'admin-1'
            }),
            undefined
        );
    });

    it('reports transitioned=false when another decision already moved it', async () => {
        const service = build(false);

        const result = await service.moderateReviewWithOutcome(
            { id: REVIEW_ID, decision: ModerationStatusEnum.APPROVED },
            admin
        );

        expect(result.error).toBeUndefined();
        expect(result.data?.transitioned).toBe(false);
        expect(result.data?.review).toBeDefined();
    });

    it('answers NOT_FOUND without claiming anything for a missing review', async () => {
        const service = build(true, null);

        const result = await service.moderateReviewWithOutcome(
            { id: REVIEW_ID, decision: ModerationStatusEnum.APPROVED },
            admin
        );

        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(service.model.claimModeration).not.toHaveBeenCalled();
    });

    it('a failing conditional write is an error, never a silent "transitioned"', async () => {
        const service = build(new Error('db down'));

        const result = await service.moderateReviewWithOutcome(
            { id: REVIEW_ID, decision: ModerationStatusEnum.APPROVED },
            admin
        );

        expect(result.error).toBeDefined();
        expect(result.data).toBeUndefined();
    });

    it('moderateReview keeps returning the bare review', async () => {
        const service = build(true);

        const result = await service.moderateReview(
            { id: REVIEW_ID, decision: ModerationStatusEnum.REJECTED },
            admin
        );

        expect(result.data?.moderationState).toBe(ModerationStatusEnum.REJECTED);
    });
});
