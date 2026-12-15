/**
 * `moderateReviewWithOutcome` of the venue and experience review services (HOS-3050).
 *
 * `transitioned` must be the answer of the ONE conditional write (`applyModeration`),
 * never a guess from a read taken earlier, and nothing else may write the state: that
 * is what keeps two concurrent approvals from both notifying the owner and an opposite
 * decision from being reverted.
 */
import { ModerationStatusEnum, PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExperienceReviewService } from '../../../src/services/experience/experience.review.service';
import { VenueReviewService } from '../../../src/services/venue/venue.review.service';
import type { Actor } from '../../../src/types';
import * as permissionUtils from '../../../src/utils/permission';

const REVIEW_ID = '00000000-0000-4000-a000-000000000001';
const LISTING_ID = '00000000-0000-4000-a000-000000000002';

type ModerationDecision = 'APPROVED' | 'REJECTED';
type ModerationOutcome = { row: Record<string, unknown>; changed: boolean } | null;

/** What the service touches on its model and recompute hook, typed instead of `any`. */
interface ServiceInternals {
    model: {
        applyModeration: ReturnType<typeof vi.fn>;
        update: ReturnType<typeof vi.fn>;
        create: ReturnType<typeof vi.fn>;
    };
    _recomputeListingRating: ReturnType<typeof vi.fn>;
}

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

    function build(outcome: ModerationOutcome | Error) {
        const service = new (Service as new (config: unknown) => object)({});
        const internals = service as unknown as ServiceInternals;
        internals.model = {
            applyModeration:
                outcome instanceof Error
                    ? vi.fn().mockRejectedValue(outcome)
                    : vi.fn().mockResolvedValue(outcome),
            update: vi.fn(),
            create: vi.fn()
        };
        internals._recomputeListingRating = vi.fn().mockResolvedValue(undefined);
        return {
            internals,
            service: service as InstanceType<typeof Service>
        };
    }

    const row = (state: ModerationDecision) => ({
        id: REVIEW_ID,
        [listingKey]: LISTING_ID,
        moderationState: state
    });

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(permissionUtils, 'hasPermission').mockImplementation((actor, permission) =>
            (actor as Actor).permissions.includes(permission)
        );
    });

    it('reports transitioned=true when the conditional write changed the state', async () => {
        const { service, internals } = build({ row: row('APPROVED'), changed: true });

        const result = await service.moderateReviewWithOutcome(
            { id: REVIEW_ID, decision: ModerationStatusEnum.APPROVED },
            admin
        );

        expect(result.data?.transitioned).toBe(true);
        expect(internals.model.applyModeration).toHaveBeenCalledWith(
            expect.objectContaining({
                id: REVIEW_ID,
                decision: ModerationStatusEnum.APPROVED,
                moderatedById: 'admin-1'
            }),
            undefined
        );
        expect(internals._recomputeListingRating).toHaveBeenCalledWith(LISTING_ID, {});
    });

    it('reports transitioned=false and writes nothing else when the state was already set', async () => {
        const { service, internals } = build({ row: row('REJECTED'), changed: false });

        const result = await service.moderateReviewWithOutcome(
            { id: REVIEW_ID, decision: ModerationStatusEnum.APPROVED },
            admin
        );

        expect(result.error).toBeUndefined();
        expect(result.data?.transitioned).toBe(false);
        // The returned review is what is stored NOW, not what this call asked for.
        expect(result.data?.review).toMatchObject({ moderationState: 'REJECTED' });
        // The single conditional write is the only state write.
        expect(internals.model.update).not.toHaveBeenCalled();
    });

    it('answers NOT_FOUND for a missing or deleted review', async () => {
        const { service, internals } = build(null);

        const result = await service.moderateReviewWithOutcome(
            { id: REVIEW_ID, decision: ModerationStatusEnum.APPROVED },
            admin
        );

        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(internals._recomputeListingRating).not.toHaveBeenCalled();
    });

    it('answers FORBIDDEN without touching the model for an actor without the permission', async () => {
        const { service, internals } = build({ row: row('APPROVED'), changed: true });

        const result = await service.moderateReviewWithOutcome(
            { id: REVIEW_ID, decision: ModerationStatusEnum.APPROVED },
            { id: 'u', roles: [RoleEnum.USER], permissions: [] }
        );

        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(internals.model.applyModeration).not.toHaveBeenCalled();
    });

    it('a failing conditional write is an error, never a silent "transitioned"', async () => {
        const { service } = build(new Error('db down'));

        const result = await service.moderateReviewWithOutcome(
            { id: REVIEW_ID, decision: ModerationStatusEnum.APPROVED },
            admin
        );

        expect(result.error).toBeDefined();
        expect(result.data).toBeUndefined();
    });

    it('moderateReview keeps returning the bare review', async () => {
        const { service } = build({ row: row('REJECTED'), changed: true });

        const result = await service.moderateReview(
            { id: REVIEW_ID, decision: ModerationStatusEnum.REJECTED },
            admin
        );

        expect(result.data).toMatchObject({ moderationState: 'REJECTED' });
    });
});
