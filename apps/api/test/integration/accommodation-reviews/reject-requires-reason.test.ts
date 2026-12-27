/**
 * HOS-4138 (AC-F2-1.9): a rejection without a reason, or with a blank one, is a 400 on
 * the seven routes that moderate a review or a reply, and nothing is written.
 */
import { accommodationReviewReplies, accommodationReviews, eq, getDb } from '@repo/db';
import {
    AccommodationRatingSchema,
    ModerationStatusEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum
} from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createListing,
    createOwner,
    createVerticalDestination
} from '../listing-publication/publication-routes.helpers';

const app = initApp();

const { APPROVED, PENDING, REJECTED } = ModerationStatusEnum;

const PERMISSIONS = [
    PermissionEnum.ACCESS_API_PUBLIC,
    PermissionEnum.ACCESS_API_PRIVATE,
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.ACCESS_API_ADMIN,
    PermissionEnum.ACCOMMODATION_REVIEW_MODERATE,
    PermissionEnum.DESTINATION_REVIEW_MODERATE,
    PermissionEnum.VENUE_MODERATE_REVIEW,
    PermissionEnum.EXPERIENCE_MODERATE_REVIEW
];

/** The rejections that name no reason. */
const WITHOUT_REASON = [
    { decision: REJECTED },
    { decision: REJECTED, reason: '' },
    { decision: REJECTED, reason: '   \n' }
];

const ROUTES = [
    'accommodations/reviews',
    'accommodations/reviews/replies',
    'destinations/reviews',
    'venues/reviews',
    'venues/reviews/replies',
    'experiences/reviews',
    'experiences/reviews/replies'
];

describe('rejecting a review or a reply requires a reason (HOS-4138)', () => {
    let moderatorId: string;
    let reviewId: string;
    let replyId: string;

    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        validateApiEnv();
    });
    beforeEach(async () => {
        await testDb.clean();
        const owner = await createOwner();
        moderatorId = (await createOwner()).id;
        const accommodationId = await createListing({
            ownerId: owner.id,
            destinationId: await createVerticalDestination(),
            status: PublicationStatusEnum.PUBLISHED
        });
        const [review] = await getDb()
            .insert(accommodationReviews)
            .values({
                accommodationId,
                userId: (await createOwner()).id,
                title: 'An accommodation review',
                content: 'An accommodation review body long enough for the response schema.',
                rating: AccommodationRatingSchema.parse(
                    Object.fromEntries(
                        Object.keys(AccommodationRatingSchema.shape).map((key) => [key, 5])
                    )
                ),
                averageRating: 5,
                moderationState: PENDING
            })
            .returning({ id: accommodationReviews.id });
        if (!review) throw new Error('Review insert failed');
        reviewId = review.id;
        const [reply] = await getDb()
            .insert(accommodationReviewReplies)
            .values({ reviewId, authorUserId: owner.id, content: 'Thank you for coming.' })
            .returning({ id: accommodationReviewReplies.id });
        if (!reply) throw new Error('Reply insert failed');
        replyId = reply.id;
    });
    afterAll(async () => testDb.teardown());

    const moderate = async (input: {
        readonly route: string;
        readonly id: string;
        readonly body: Record<string, unknown>;
    }) => {
        const response = await app.request(`/api/v1/admin/${input.route}/${input.id}/moderate`, {
            method: 'POST',
            headers: actorHeaders({
                id: moderatorId,
                role: RoleEnum.ADMIN,
                permissions: PERMISSIONS
            }),
            body: JSON.stringify(input.body)
        });
        return {
            status: response.status,
            body: (await response.json()) as { readonly error?: { readonly code?: string } }
        };
    };

    const readRows = async () => ({
        review: await getDb()
            .select()
            .from(accommodationReviews)
            .where(eq(accommodationReviews.id, reviewId)),
        reply: await getDb()
            .select()
            .from(accommodationReviewReplies)
            .where(eq(accommodationReviewReplies.id, replyId))
    });

    it('refuses it on the review and on the reply, and writes nothing', async () => {
        const before = await readRows();

        for (const body of WITHOUT_REASON) {
            for (const target of [
                { route: 'accommodations/reviews', id: reviewId },
                { route: 'accommodations/reviews/replies', id: replyId }
            ]) {
                const answer = await moderate({ ...target, body });
                expect(answer.status, target.route).toBe(400);
                expect(answer.body.error?.code).toBe('VALIDATION_ERROR');
            }
        }

        expect(await readRows()).toEqual(before);
    });

    it.each(ROUTES)('is enforced on %s before looking for the item', async (route) => {
        const id = crypto.randomUUID();

        expect((await moderate({ route, id, body: { decision: REJECTED } })).status).toBe(400);
        expect(
            (await moderate({ route, id, body: { decision: REJECTED, reason: 'Spam' } })).status
        ).toBe(404);
    });

    it('still approves without a reason, and saves the reason of a rejection trimmed', async () => {
        const approved = await moderate({
            route: 'accommodations/reviews',
            id: reviewId,
            body: { decision: APPROVED }
        });
        const rejected = await moderate({
            route: 'accommodations/reviews/replies',
            id: replyId,
            body: { decision: REJECTED, reason: '  Names a third party  ' }
        });

        expect([approved.status, rejected.status]).toEqual([201, 201]);
        const rows = await readRows();
        expect(rows.review[0]?.moderationState).toBe(APPROVED);
        expect(rows.reply[0]).toMatchObject({
            moderationState: REJECTED,
            moderationReason: 'Names a third party'
        });
    });
});
