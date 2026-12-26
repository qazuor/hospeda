/**
 * `_beforeCreate` of the venue and experience review services persists the state the
 * content filter resolved and ignores any caller-supplied one (HOS-3116). The filter
 * itself is covered by `review-initial-moderation.test.ts`; here it is stubbed.
 */
import { ModerationStatusEnum, PublicationStatusEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockInitialState } = vi.hoisted(() => ({ mockInitialState: vi.fn() }));
vi.mock('../../../src/services/listing/review-initial-moderation.js', () => ({
    resolveListingReviewInitialState: mockInitialState
}));

import { ExperienceReviewService } from '../../../src/services/experience/experience.review.service';
import { VenueReviewService } from '../../../src/services/venue/venue.review.service';
import type { Actor, ServiceContext } from '../../../src/types';

const LISTING_ID = '00000000-0000-4000-a000-000000000002';
const REVIEWER: Actor = {
    id: '00000000-0000-4000-a000-000000000003',
    roles: [RoleEnum.USER],
    permissions: []
};

/** The slice of a review service these tests drive; the hook is `protected` in the class. */
interface ReviewServiceUnderTest {
    model: { findOne: ReturnType<typeof vi.fn> };
    _beforeCreate(
        data: Record<string, unknown>,
        actor: Actor,
        ctx: ServiceContext
    ): Promise<{ moderationState?: ModerationStatusEnum; userId?: string }>;
    [listingModel: string]: unknown;
}

const CASES = [
    {
        entityType: 'venue',
        Service: VenueReviewService,
        listingKey: 'venueId',
        listingProp: '_venueModel',
        businessLines: ['food'],
        rating: { food: 4, service: 4, ambiance: 4, value: 4 }
    },
    {
        entityType: 'experience',
        Service: ExperienceReviewService,
        listingKey: 'experienceId',
        listingProp: '_experienceModel',
        businessLines: ['standard'],
        rating: { guide: 4, organization: 4, safety: 4, value: 4 }
    }
] as const;

describe.each(CASES)('$entityType review _beforeCreate (HOS-3116)', ({
    entityType,
    Service,
    listingKey,
    listingProp,
    businessLines,
    rating
}) => {
    const build = (): ReviewServiceUnderTest => {
        const service = new Service({}) as unknown as ReviewServiceUnderTest;
        service.model = { findOne: vi.fn().mockResolvedValue(null) };
        service[listingProp] = {
            findById: vi.fn().mockResolvedValue({
                id: LISTING_ID,
                ownerId: '00000000-0000-4000-a000-000000000005',
                publicationStatus: PublicationStatusEnum.PUBLISHED,
                businessLines
            })
        };
        return service;
    };

    beforeEach(() => {
        mockInitialState.mockReset();
    });

    it.each([
        ModerationStatusEnum.APPROVED,
        ModerationStatusEnum.PENDING
    ])('persists the state the content filter resolved (%s) and ignores a caller-supplied one', async (resolved) => {
        const service = build();
        mockInitialState.mockResolvedValue(resolved);

        const patch = await service._beforeCreate(
            {
                [listingKey]: LISTING_ID,
                rating,
                title: 'Great',
                content: 'Loved it',
                moderationState: ModerationStatusEnum.REJECTED
            },
            REVIEWER,
            { hookState: {} } as ServiceContext
        );

        expect(patch.moderationState).toBe(resolved);
        expect(patch.userId).toBe(REVIEWER.id);
        expect(mockInitialState).toHaveBeenCalledWith({
            entityType,
            title: 'Great',
            content: 'Loved it'
        });
    });
});
