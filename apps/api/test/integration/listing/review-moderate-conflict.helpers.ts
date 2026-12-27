/**
 * AC-F2-1.4 and AC-F2-1.5 over the moderation route of a venue or experience review,
 * through the real HTTP stack and a real PostgreSQL. The two verticals share the write
 * (`moderateListingReview`) and the model condition, so they share the cases too.
 */
import { eq, experienceReviews, getDb, sql, venueReviews } from '@repo/db';
import {
    ModerationStatusEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    VerticalEnum
} from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createOwner,
    createVerticalDestination,
    createVerticalListing
} from '../listing-publication/publication-routes.helpers';

const { APPROVED, PENDING, REJECTED } = ModerationStatusEnum;

const FIXTURES = {
    [VerticalEnum.VENUE]: {
        table: venueReviews,
        tableName: 'venue_reviews',
        path: 'venues',
        permission: PermissionEnum.VENUE_MODERATE_REVIEW
    },
    [VerticalEnum.EXPERIENCE]: {
        table: experienceReviews,
        tableName: 'experience_reviews',
        path: 'experiences',
        permission: PermissionEnum.EXPERIENCE_MODERATE_REVIEW
    }
} as const;

/** One decision: who takes it and the body it sends. */
interface Decision {
    readonly moderatorId: string;
    readonly body: Record<string, unknown>;
}

interface ModerateBody {
    readonly data?: { readonly moderationState?: string };
    readonly error?: {
        readonly code?: string;
        readonly reason?: string;
        readonly details?: unknown;
    };
}

/**
 * Declares the conflict cases of one vertical.
 *
 * @param input - `{ vertical }`, venue or experience.
 */
export const describeReviewModerateConflict = ({
    vertical
}: {
    readonly vertical: typeof VerticalEnum.VENUE | typeof VerticalEnum.EXPERIENCE;
}): void => {
    const { table, tableName, path, permission } = FIXTURES[vertical];

    describe(`POST /admin/${path}/reviews/:id/moderate: expected state`, () => {
        const app = initApp();
        let reviewId: string;
        let firstModerator: string;
        let secondModerator: string;

        beforeAll(async () => {
            process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
            await testDb.setup();
            validateApiEnv();
        });
        beforeEach(async () => {
            await testDb.clean();
            const listingId = await createVerticalListing({
                vertical,
                ownerId: (await createOwner()).id,
                destinationId: await createVerticalDestination(),
                status: PublicationStatusEnum.PUBLISHED
            });
            firstModerator = (await createOwner()).id;
            secondModerator = (await createOwner()).id;
            reviewId = await seedPendingReview(listingId);
        });
        afterAll(async () => testDb.teardown());

        async function seedPendingReview(listingId: string): Promise<string> {
            const review = {
                userId: (await createOwner()).id,
                title: 'A listing review',
                content: 'A listing review body long enough for the response schema.',
                overallRating: 5,
                moderationState: PENDING
            };
            const [row] =
                vertical === VerticalEnum.VENUE
                    ? await getDb()
                          .insert(venueReviews)
                          .values({
                              ...review,
                              venueId: listingId,
                              rating: { food: 5, service: 5, ambiance: 5, value: 5 }
                          })
                          .returning({ id: venueReviews.id })
                    : await getDb()
                          .insert(experienceReviews)
                          .values({
                              ...review,
                              experienceId: listingId,
                              rating: { guide: 5, organization: 5, safety: 5, value: 5 }
                          })
                          .returning({ id: experienceReviews.id });
            if (!row) throw new Error('Review insert failed');
            return row.id;
        }

        async function decide(
            input: Decision
        ): Promise<{ readonly status: number; readonly body: ModerateBody }> {
            const res = await app.request(`/api/v1/admin/${path}/reviews/${reviewId}/moderate`, {
                method: 'POST',
                headers: actorHeaders({
                    id: input.moderatorId,
                    role: RoleEnum.ADMIN,
                    permissions: [
                        PermissionEnum.ACCESS_API_PUBLIC,
                        PermissionEnum.ACCESS_API_PRIVATE,
                        PermissionEnum.ACCESS_PANEL_ADMIN,
                        PermissionEnum.ACCESS_API_ADMIN,
                        permission
                    ]
                }),
                body: JSON.stringify(input.body)
            });
            return { status: res.status, body: (await res.json()) as ModerateBody };
        }

        async function readReview() {
            const [row] = await getDb()
                .select({
                    moderationState: table.moderationState,
                    moderatedById: table.moderatedById,
                    moderatedAt: table.moderatedAt,
                    moderationReason: table.moderationReason
                })
                .from(table)
                .where(eq(table.id, reviewId));
            if (!row) throw new Error('Review vanished');
            return row;
        }

        /**
         * Sends two decisions while a third connection holds the review row, and lets
         * them go only when PostgreSQL reports both waiting for it.
         */
        async function collide(decisions: readonly [Decision, Decision]) {
            let release: () => void = () => undefined;
            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });
            let markLocked: () => void = () => undefined;
            const locked = new Promise<void>((resolve) => {
                markLocked = resolve;
            });
            const holder = getDb().transaction(async (tx) => {
                await tx.execute(
                    sql`SELECT id FROM ${sql.identifier(tableName)} WHERE id = ${reviewId} FOR UPDATE`
                );
                markLocked();
                await gate;
            });
            await locked;
            const answers = Promise.all([decide(decisions[0]), decide(decisions[1])]);
            let waiting = 0;
            for (let attempt = 0; attempt < 200 && waiting < 2; attempt += 1) {
                const probe = await getDb().execute(
                    sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                        WHERE datname = current_database() AND wait_event_type = 'Lock'
                        AND query ILIKE ${`%"${tableName}"%`}`
                );
                waiting = (probe.rows[0] as { n: number }).n;
                if (waiting < 2) await new Promise((resolve) => setTimeout(resolve, 25));
            }
            release();
            await holder;
            expect(waiting).toBe(2);
            return answers;
        }

        it('lets one of two simultaneous opposite decisions win and answers 409 to the other', async () => {
            const [approved, rejected] = await collide([
                {
                    moderatorId: firstModerator,
                    body: { decision: APPROVED, expectedState: PENDING }
                },
                {
                    moderatorId: secondModerator,
                    body: { decision: REJECTED, reason: 'Spam', expectedState: PENDING }
                }
            ]);

            expect([approved.status, rejected.status].sort()).toEqual([201, 409]);
            const approveWon = approved.status === 201;
            const loser = approveWon ? rejected : approved;
            const winner = approveWon
                ? { state: APPROVED, by: firstModerator, reason: null }
                : { state: REJECTED, by: secondModerator, reason: 'Spam' };
            expect(loser.body.error).toMatchObject({
                code: 'ALREADY_EXISTS',
                reason: 'MODERATION_ALREADY_RESOLVED',
                details: { currentState: winner.state }
            });
            expect(await readReview()).toMatchObject({
                moderationState: winner.state,
                moderatedById: winner.by,
                moderationReason: winner.reason
            });
        });

        it('answers 409 to a late opposite decision and keeps who took the first one', async () => {
            await decide({
                moderatorId: firstModerator,
                body: { decision: APPROVED, expectedState: PENDING }
            });
            const before = await readReview();

            const late = await decide({
                moderatorId: secondModerator,
                body: { decision: REJECTED, reason: 'Late', expectedState: PENDING }
            });

            expect(late.status).toBe(409);
            expect(late.body.error?.details).toEqual({ currentState: APPROVED });
            expect(await readReview()).toEqual(before);
        });

        it('corrects an approved review and records the last moderator (AC-F2-1.5)', async () => {
            await decide({
                moderatorId: firstModerator,
                body: { decision: APPROVED, expectedState: PENDING }
            });

            const corrected = await decide({
                moderatorId: secondModerator,
                body: { decision: REJECTED, reason: 'Abusive', expectedState: APPROVED }
            });

            expect(corrected.status).toBe(201);
            expect(corrected.body.data?.moderationState).toBe(REJECTED);
            expect(await readReview()).toMatchObject({
                moderationState: REJECTED,
                moderatedById: secondModerator,
                moderationReason: 'Abusive'
            });
        });

        it('without expectedState a decision still applies over whatever state it finds', async () => {
            await decide({ moderatorId: firstModerator, body: { decision: APPROVED } });

            const second = await decide({
                moderatorId: secondModerator,
                body: { decision: REJECTED, reason: 'Spam' }
            });

            expect(second.status).toBe(201);
            expect((await readReview()).moderatedById).toBe(secondModerator);
        });
    });
};
