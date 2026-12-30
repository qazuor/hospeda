import {
    accommodationReviewReplies,
    accommodationReviews,
    destinationReviews,
    destinations as destinationTable,
    eq,
    experienceReviewReplies,
    experienceReviews,
    getDb,
    hostTradeReviewReplies,
    hostTradeReviews,
    hostTrades,
    inArray,
    sql,
    venueReviewReplies,
    venueReviews
} from '@repo/db';
import {
    AccommodationRatingSchema,
    DestinationRatingSchema,
    PermissionEnum,
    PublicationStatusEnum,
    VerticalEnum
} from '@repo/schemas';
import { expect, it } from 'vitest';
import {
    createListing,
    createOwner,
    createVerticalDestination,
    createVerticalListing
} from '../listing-publication/publication-routes.helpers';
import { setupPendingQueueApi } from './queue-test-helpers';

const P = PermissionEnum;
const permissions = [
    P.DESTINATION_REVIEW_VIEW,
    P.DESTINATION_REVIEW_MODERATE,
    P.ACCOMMODATION_REVIEW_VIEW,
    P.ACCOMMODATION_REVIEW_MODERATE,
    P.VENUE_MODERATE_REVIEW,
    P.EXPERIENCE_MODERATE_REVIEW,
    P.HOST_TRADE_REVIEW_VIEW_ALL,
    P.HOST_TRADE_REVIEW_MODERATE
];
const api = setupPendingQueueApi(permissions);
const cases = [
    [
        'destinationReviews',
        'destinations/reviews?moderationState=PENDING&sort=createdAt:asc',
        [P.DESTINATION_REVIEW_VIEW, P.DESTINATION_REVIEW_MODERATE]
    ],
    [
        'accommodationReviews',
        'accommodations/reviews?moderationState=PENDING&sort=createdAt:asc',
        [P.ACCOMMODATION_REVIEW_VIEW, P.ACCOMMODATION_REVIEW_MODERATE]
    ],
    ['venueReviews', 'venues/reviews?status=PENDING&sort=createdAt:asc', [P.VENUE_MODERATE_REVIEW]],
    [
        'experienceReviews',
        'experiences/reviews?status=PENDING&sort=createdAt:asc',
        [P.EXPERIENCE_MODERATE_REVIEW]
    ],
    [
        'accommodationReviewReplies',
        'accommodations/reviews/replies?moderationState=PENDING',
        [P.ACCOMMODATION_REVIEW_MODERATE]
    ],
    [
        'venueReviewReplies',
        'venues/reviews/replies?moderationState=PENDING',
        [P.VENUE_MODERATE_REVIEW]
    ],
    [
        'experienceReviewReplies',
        'experiences/reviews/replies?moderationState=PENDING',
        [P.EXPERIENCE_MODERATE_REVIEW]
    ],
    [
        'hostTradeReviews',
        'host-trades/reviews?moderationState=PENDING',
        [P.HOST_TRADE_REVIEW_VIEW_ALL, P.HOST_TRADE_REVIEW_MODERATE]
    ]
] as const;

it('matches all linked moderation lists and their oldest live pending rows without writing', async () => {
    const db = getDb();
    const { id: ownerId } = await createOwner();
    const destinationId = await createVerticalDestination();
    await db
        .update(destinationTable)
        .set({ description: 'A valid destination description for the review list.' })
        .where(eq(destinationTable.id, destinationId));
    const common = { ownerId, destinationId, status: PublicationStatusEnum.DRAFT, complete: false };
    const accommodationId = await createListing(common);
    const venueId = await createVerticalListing({ ...common, vertical: VerticalEnum.VENUE });
    const experienceId = await createVerticalListing({
        ...common,
        vertical: VerticalEnum.EXPERIENCE
    });
    const hostTradeId = crypto.randomUUID();
    await db.insert(hostTrades).values({
        id: hostTradeId,
        slug: `pending-${hostTradeId}`,
        name: 'Test provider',
        category: 'PLOMERIA',
        contact: '+54 9 3442 000000',
        benefit: '10% de descuento',
        destinationId,
        ownerUserId: ownerId
    });

    const oldest = new Date('2001-01-01T00:00:00Z');
    const newer = new Date('2001-01-02T00:00:00Z');
    const replyOldest = new Date('2000-01-01T00:00:00Z');
    const early = new Date('1999-01-01T00:00:00Z');
    const fixtures = [
        ['PENDING', oldest, null],
        ['PENDING', newer, null],
        ['PENDING', early, newer],
        ['APPROVED', early, null],
        ['REJECTED', early, null]
    ] as const;
    const rows = await Promise.all(
        fixtures.map(async ([moderationState, createdAt, deletedAt]) => ({
            moderationState,
            createdAt,
            deletedAt,
            userId: (await createOwner()).id,
            title: 'Test review',
            content: 'Review text for the moderation queue.',
            averageRating: 5
        }))
    );
    const ratings = (shape: object) =>
        Object.fromEntries(Object.keys(shape).map((key) => [key, 5]));
    const [destinations, accommodations, venues, experiences, trades] = await Promise.all([
        db
            .insert(destinationReviews)
            .values(
                rows.map((row) => ({
                    ...row,
                    destinationId,
                    rating: DestinationRatingSchema.parse(ratings(DestinationRatingSchema.shape))
                }))
            )
            .returning(),
        db
            .insert(accommodationReviews)
            .values(
                rows.map((row) => ({
                    ...row,
                    accommodationId,
                    rating: AccommodationRatingSchema.parse(
                        ratings(AccommodationRatingSchema.shape)
                    )
                }))
            )
            .returning(),
        db
            .insert(venueReviews)
            .values(
                rows.map((row) => ({
                    ...row,
                    venueId,
                    overallRating: 5,
                    rating: { food: 5, service: 4 }
                }))
            )
            .returning(),
        db
            .insert(experienceReviews)
            .values(
                rows.map((row) => ({
                    ...row,
                    experienceId,
                    overallRating: 5,
                    rating: { guide: 5, organization: 4, safety: 5, value: 4 }
                }))
            )
            .returning(),
        db
            .insert(hostTradeReviews)
            .values(
                rows.map((row) => ({
                    ...row,
                    hostTradeId,
                    hostUserId: row.userId,
                    overallRating: 5,
                    respectedBenefit: true
                }))
            )
            .returning()
    ]);
    const replies = (reviews: readonly { id: string }[], count: number) =>
        reviews.slice(0, count).map(({ id }, i) => {
            const fixture = fixtures[i];
            if (!fixture) throw new Error('Unexpected reply fixture');
            const [moderationState, createdAt, deletedAt] = fixture;
            return {
                reviewId: id,
                authorUserId: ownerId,
                content: 'Test reply for moderation.',
                moderationState,
                createdAt: i === 0 ? replyOldest : createdAt,
                deletedAt
            };
        });
    const replyRows = await Promise.all([
        db.insert(accommodationReviewReplies).values(replies(accommodations, 5)).returning(),
        db.insert(venueReviewReplies).values(replies(venues, 5)).returning(),
        db.insert(experienceReviewReplies).values(replies(experiences, 5)).returning(),
        db
            .insert(hostTradeReviewReplies)
            .values(replies(trades, 5).filter((_, i) => i !== 1))
            .returning()
    ]);
    const snapshots = [
        [destinationReviews, destinations],
        [accommodationReviews, accommodations],
        [venueReviews, venues],
        [experienceReviews, experiences],
        [hostTradeReviews, trades],
        [accommodationReviewReplies, replyRows[0]],
        [venueReviewReplies, replyRows[1]],
        [experienceReviewReplies, replyRows[2]],
        [hostTradeReviewReplies, replyRows[3]]
    ] as const;
    const snapshot = () =>
        Promise.all(
            snapshots.map(([table, inserted]) =>
                db
                    .select()
                    .from(table)
                    .where(
                        inArray(
                            table.id,
                            inserted.map(({ id }) => id)
                        )
                    )
                    .orderBy(table.id)
            )
        );
    const before = await snapshot();
    const queues = await api.read();
    expect(await snapshot()).toEqual(before);

    for (const [key, path] of cases) {
        const host = key === 'hostTradeReviews';
        const total =
            (await api.total(path)) +
            (host ? await api.total('host-trades/replies?moderationState=PENDING') : 0);
        expect(total, key).toBe(host ? 3 : 2);
        expect(queues.find((queue) => queue.key === key)).toEqual({
            key,
            status: 'ok',
            count: total,
            oldestAt: (host || key.endsWith('Replies') ? replyOldest : oldest).toISOString()
        });
    }

    // Same live/state predicates and oldest-first page as the destination moderation list.
    const plan = await db.execute(sql`EXPLAIN (ANALYZE, BUFFERS)
        SELECT * FROM ${destinationReviews}
        WHERE ${destinationReviews.moderationState} = 'PENDING' AND ${destinationReviews.deletedAt} IS NULL
        ORDER BY ${destinationReviews.createdAt}, ${destinationReviews.id} LIMIT 1`);
    console.info('Destination review queue plan:', plan.rows);
});

it('omits each queue when any of its permissions is missing', async () => {
    for (const missing of permissions) {
        const keys = (
            await api.read(permissions.filter((permission) => permission !== missing))
        ).map(({ key }) => key);
        for (const [key, , required] of cases) {
            const grants: readonly PermissionEnum[] = required;
            expect(keys.includes(key), `${key} without ${missing}`).toBe(!grants.includes(missing));
        }
    }
});
