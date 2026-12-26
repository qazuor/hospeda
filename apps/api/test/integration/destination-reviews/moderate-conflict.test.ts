/**
 * HOS-4141 (AC-F2-1.4, AC-F2-1.5): moderating a destination review through the real
 * HTTP stack and a real PostgreSQL.
 *
 * The bug: `moderateReview` read the review and then wrote it with no condition, so of
 * two operators deciding on the same card the last one silently overwrote the first.
 */
import { destinationReviews, eq, getDb, sql } from '@repo/db';
import {
    type DestinationRatingInput,
    DestinationRatingSchema,
    ModerationStatusEnum,
    PermissionEnum,
    RoleEnum
} from '@repo/schemas';
import { DestinationReviewService } from '@repo/service-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createOwner,
    createVerticalDestination
} from '../listing-publication/publication-routes.helpers';

const app = initApp();

const { APPROVED, PENDING, REJECTED } = ModerationStatusEnum;

/** Every rating dimension at 5, whatever dimensions the schema names. */
const FIVE_STARS = Object.fromEntries(
    Object.keys(DestinationRatingSchema.shape).map((dimension) => [dimension, 5])
) as DestinationRatingInput;

const MODERATOR_PERMISSIONS = [
    PermissionEnum.ACCESS_API_PUBLIC,
    PermissionEnum.ACCESS_API_PRIVATE,
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.ACCESS_API_ADMIN,
    PermissionEnum.MANAGE_CONTENT,
    PermissionEnum.DESTINATION_VIEW_ALL,
    PermissionEnum.DESTINATION_REVIEW_VIEW,
    PermissionEnum.DESTINATION_REVIEW_MODERATE
];

/** The private side effect of a decision: observed, never replaced. */
interface StatsRecalculation {
    recalculateAndUpdateDestinationStats: (...args: unknown[]) => Promise<void>;
}

interface ModerateBody {
    readonly success: boolean;
    readonly data?: { readonly moderationState?: string };
    readonly error?: {
        readonly code?: string;
        readonly reason?: string;
        readonly details?: unknown;
    };
}

describe('POST /admin/destinations/reviews/:id/moderate: expected state (HOS-4141)', () => {
    let reviewId: string;
    let destinationId: string;
    let firstModerator: string;
    let secondModerator: string;
    const recalculate = vi.spyOn(
        DestinationReviewService.prototype as unknown as StatsRecalculation,
        'recalculateAndUpdateDestinationStats'
    );

    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        validateApiEnv();
    });
    beforeEach(async () => {
        await testDb.clean();
        destinationId = await createVerticalDestination();
        firstModerator = (await createOwner()).id;
        secondModerator = (await createOwner()).id;
        reviewId = await seedPendingReview();
        recalculate.mockClear();
    });
    afterAll(async () => testDb.teardown());

    async function seedPendingReview(): Promise<string> {
        const [row] = await getDb()
            .insert(destinationReviews)
            .values({
                destinationId,
                userId: (await createOwner()).id,
                title: 'A destination review',
                content: 'A destination review body long enough for the response schema.',
                rating: FIVE_STARS,
                averageRating: 5,
                moderationState: PENDING
            })
            .returning({ id: destinationReviews.id });
        if (!row) throw new Error('Destination review insert failed');
        return row.id;
    }

    async function decide(input: {
        readonly moderatorId: string;
        readonly body: Record<string, unknown>;
    }): Promise<{ readonly status: number; readonly body: ModerateBody }> {
        const res = await app.request(`/api/v1/admin/destinations/reviews/${reviewId}/moderate`, {
            method: 'POST',
            headers: actorHeaders({
                id: input.moderatorId,
                role: RoleEnum.ADMIN,
                permissions: MODERATOR_PERMISSIONS
            }),
            body: JSON.stringify(input.body)
        });
        return { status: res.status, body: (await res.json()) as ModerateBody };
    }

    async function readReview() {
        const [row] = await getDb()
            .select()
            .from(destinationReviews)
            .where(eq(destinationReviews.id, reviewId));
        if (!row) throw new Error('Review vanished');
        return row;
    }

    it('lets one of two simultaneous decisions win and answers 409 to the other', async () => {
        // Arrange: a third connection holds the row, so both decisions reach the database
        // before either can write.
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
                sql`SELECT id FROM destination_reviews WHERE id = ${reviewId} FOR UPDATE`
            );
            markLocked();
            await gate;
        });
        await locked;

        // Act
        const approve = decide({
            moderatorId: firstModerator,
            body: { decision: APPROVED, expectedState: PENDING }
        });
        const reject = decide({
            moderatorId: secondModerator,
            body: { decision: REJECTED, reason: 'Spam', expectedState: PENDING }
        });
        let waiting = 0;
        for (let attempt = 0; attempt < 200 && waiting < 2; attempt += 1) {
            const probe = await getDb().execute(
                sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                    WHERE datname = current_database() AND wait_event_type = 'Lock'
                    AND query ILIKE 'update "destination_reviews"%'`
            );
            waiting = (probe.rows[0] as { n: number }).n;
            if (waiting < 2) await new Promise((resolve) => setTimeout(resolve, 25));
        }
        release();
        await holder;
        const [approved, rejected] = await Promise.all([approve, reject]);

        // Assert
        expect(waiting).toBe(2);
        expect([approved.status, rejected.status].sort()).toEqual([201, 409]);
        const approveWon = approved.status === 201;
        const loser = approveWon ? rejected : approved;
        const winner = approveWon
            ? { state: APPROVED, by: firstModerator, reason: null }
            : { state: REJECTED, by: secondModerator, reason: 'Spam' };
        expect(loser.body.error?.reason).toBe('MODERATION_ALREADY_RESOLVED');
        expect(loser.body.error?.details).toEqual({ currentState: winner.state });
        const row = await readReview();
        expect(row.moderationState).toBe(winner.state);
        expect(row.moderatedById).toBe(winner.by);
        expect(row.moderationReason).toBe(winner.reason);
        expect(recalculate).toHaveBeenCalledTimes(1);
    });

    it('answers 409 to a late identical decision and keeps who took the first one', async () => {
        await decide({
            moderatorId: firstModerator,
            body: { decision: APPROVED, expectedState: PENDING }
        });
        const before = await readReview();
        recalculate.mockClear();

        const late = await decide({
            moderatorId: secondModerator,
            body: { decision: APPROVED, reason: 'late', expectedState: PENDING }
        });

        expect(late.status).toBe(409);
        expect(late.body.error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'MODERATION_ALREADY_RESOLVED',
            details: { currentState: APPROVED }
        });
        expect(await readReview()).toEqual(before);
        expect(recalculate).not.toHaveBeenCalled();
    });

    it('corrects an approved review and records the last moderator (AC-F2-1.5)', async () => {
        await decide({
            moderatorId: firstModerator,
            body: { decision: APPROVED, expectedState: PENDING }
        });
        recalculate.mockClear();

        const corrected = await decide({
            moderatorId: secondModerator,
            body: { decision: REJECTED, reason: 'Abusive', expectedState: APPROVED }
        });

        expect(corrected.status).toBe(201);
        expect(corrected.body.data?.moderationState).toBe(REJECTED);
        const row = await readReview();
        expect(row.moderationState).toBe(REJECTED);
        expect(row.moderatedById).toBe(secondModerator);
        expect(row.moderationReason).toBe('Abusive');
        expect(recalculate).toHaveBeenCalledTimes(1);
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

    it('without expectedState, repeating the decision saves the new reason, moderator and date but does not recalculate', async () => {
        await decide({
            moderatorId: firstModerator,
            body: { decision: REJECTED, reason: 'Spam' }
        });
        const before = await readReview();
        recalculate.mockClear();

        const repeated = await decide({
            moderatorId: secondModerator,
            body: { decision: REJECTED, reason: 'Abusive' }
        });

        expect(repeated.status).toBe(201);
        expect(repeated.body.data?.moderationState).toBe(REJECTED);
        const row = await readReview();
        expect(row.moderationState).toBe(REJECTED);
        expect(row.moderationReason).toBe('Abusive');
        expect(row.moderatedById).toBe(secondModerator);
        expect(row.moderatedAt?.getTime()).toBeGreaterThan(before.moderatedAt?.getTime() ?? 0);
        expect(recalculate).not.toHaveBeenCalled();
    });

    it('answers 404, not 409, for a soft-deleted review', async () => {
        await getDb()
            .update(destinationReviews)
            .set({ deletedAt: new Date() })
            .where(eq(destinationReviews.id, reviewId));

        const res = await decide({
            moderatorId: firstModerator,
            body: { decision: APPROVED, expectedState: PENDING }
        });

        expect(res.status).toBe(404);
        expect(res.body.error?.code).toBe('NOT_FOUND');
        expect((await readReview()).moderationState).toBe(PENDING);
    });
});
