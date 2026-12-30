import {
    accommodationReviews,
    auditLogEntries,
    destinationReviews,
    eq,
    experienceReviews,
    getDb,
    venueReviews
} from '@repo/db';
import {
    AccommodationRatingSchema,
    DestinationRatingSchema,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    VerticalEnum
} from '@repo/schemas';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createListing,
    createOwner,
    createVerticalDestination,
    createVerticalListing
} from '../listing-publication/publication-routes.helpers';

let app: ReturnType<typeof initApp>;
beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    app = initApp();
});
afterAll(() => testDb.teardown());

const fields = ['moderationState', 'moderatedById', 'moderatedAt', 'moderationReason'];

async function seedReview(entity: string) {
    const userId = (await createOwner()).id;
    const common = { userId, moderationState: 'PENDING' } as const;
    const destinationId = await createVerticalDestination();
    const db = getDb();
    if (entity === 'destinations') {
        return db
            .insert(destinationReviews)
            .values({
                ...common,
                destinationId,
                averageRating: 5,
                rating: DestinationRatingSchema.parse(
                    Object.fromEntries(
                        Object.keys(DestinationRatingSchema.shape).map((key) => [key, 5])
                    )
                )
            })
            .returning({ id: destinationReviews.id });
    }
    const input = {
        ownerId: (await createOwner()).id,
        destinationId,
        status: PublicationStatusEnum.PUBLISHED
    };
    if (entity === 'accommodations') {
        return db
            .insert(accommodationReviews)
            .values({
                ...common,
                accommodationId: await createListing(input),
                averageRating: 5,
                rating: AccommodationRatingSchema.parse(
                    Object.fromEntries(
                        Object.keys(AccommodationRatingSchema.shape).map((key) => [key, 5])
                    )
                )
            })
            .returning({ id: accommodationReviews.id });
    }
    const vertical = entity === 'venues' ? VerticalEnum.VENUE : VerticalEnum.EXPERIENCE;
    const listingId = await createVerticalListing({ ...input, vertical });
    const review = {
        ...common,
        title: 'A listing review',
        content: 'A listing review body long enough for the response schema.',
        overallRating: 5
    };
    return entity === 'venues'
        ? db
              .insert(venueReviews)
              .values({
                  ...review,
                  venueId: listingId,
                  rating: { food: 5, service: 5, ambiance: 5, value: 5 }
              })
              .returning({ id: venueReviews.id })
        : db
              .insert(experienceReviews)
              .values({
                  ...review,
                  experienceId: listingId,
                  rating: { guide: 5, organization: 5, safety: 5, value: 5 }
              })
              .returning({ id: experienceReviews.id });
}

it.each([
    'destinations',
    'accommodations',
    'venues',
    'experiences'
])('%s records only fields written by a review decision', async (entity) => {
    const [review] = await seedReview(entity);
    if (!review) throw new Error('Missing review');
    // These two models save moderator, date and reason again; the other two write nothing.
    const redecided = ['accommodations', 'destinations'].includes(entity)
        ? fields.filter((field) => field !== 'moderationState')
        : [];
    const secret = 'Marked private moderation reason';
    for (const [decision, expectedState, status, expectedFields] of [
        ['APPROVED', 'PENDING', 201, fields],
        ['REJECTED', 'PENDING', 409, []],
        ['APPROVED', undefined, 201, redecided],
        ['REJECTED', 'APPROVED', 201, fields]
    ] as const) {
        const { id: actorId } = await createOwner();
        const res = await app.request(`/api/v1/admin/${entity}/reviews/${review.id}/moderate`, {
            method: 'POST',
            headers: actorHeaders({
                id: actorId,
                role: RoleEnum.SUPER_ADMIN,
                permissions: Object.values(PermissionEnum)
            }),
            body: JSON.stringify({
                decision,
                expectedState,
                ...(decision === 'REJECTED' ? { reason: secret } : {})
            })
        });
        expect(res.status).toBe(status);
        const rows = (
            await getDb().select().from(auditLogEntries).where(eq(auditLogEntries.actorId, actorId))
        ).filter(({ intentId }) => intentId !== null);
        expect(rows).toMatchObject([
            { actorId, entity, targetId: review.id, action: 'moderate', statusCode: status }
        ]);
        expect([...(rows[0]?.changedFields ?? [])].sort()).toEqual([...expectedFields].sort());
        expect(JSON.stringify(rows)).not.toContain(secret);
    }
});
