/**
 * HOS-3050: the moderation flow of venue and experience reviews THROUGH THE SERVICE,
 * against a real PostgreSQL.
 *
 * The service makes ONE conditional write and nothing else writes the state, so:
 * - of two identical decisions exactly one reports `transitioned`;
 * - a decision that finds the review already in that state changes NOTHING (not the
 *   state, not the moderator, not the reason), so it can never revert an opposite
 *   decision made in between (approve → reject → a late approve that asked while it
 *   was still approved must not bring APPROVED back).
 */
import { ModerationStatusEnum, PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { ExperienceReviewService } from '../../../src/services/experience/experience.review.service';
import { VenueReviewService } from '../../../src/services/venue/venue.review.service';
import type { Actor, ServiceContext } from '../../../src/types';
import { createLoggerMock } from '../../utils/modelMockFactory';
import {
    closeServiceTestPool,
    seedExperience,
    seedExperienceReview,
    seedVenue,
    seedVenueReview,
    withServiceTestTransaction
} from './helpers';

afterAll(async () => closeServiceTestPool());

/** The one model method the interleaving test wraps. */
interface PausableModel {
    applyModeration: (
        input: object,
        tx?: unknown
    ) => Promise<{ row: unknown; changed: boolean } | null>;
}

type Tx = Parameters<Parameters<typeof withServiceTestTransaction>[0]>[0];

const CASES = [
    {
        name: 'venue',
        service: () => new VenueReviewService({ logger: createLoggerMock() }),
        perm: PermissionEnum.VENUE_MODERATE_REVIEW,
        seedReview: async (tx: Tx, userId: string) => {
            const { venueId } = await seedVenue(tx);
            return (await seedVenueReview(tx, { venueId, userId })).reviewId;
        }
    },
    {
        name: 'experience',
        service: () => new ExperienceReviewService({ logger: createLoggerMock() }),
        perm: PermissionEnum.EXPERIENCE_MODERATE_REVIEW,
        seedReview: async (tx: Tx, userId: string) => {
            const { experienceId } = await seedExperience(tx);
            return (await seedExperienceReview(tx, { experienceId, userId })).reviewId;
        }
    }
] as const;

describe.each(CASES)('$name review moderation through the service', (fixture) => {
    async function setup(tx: Tx) {
        const { users } = await import('@repo/db');
        const insertUser = async (label: string) => {
            const id = crypto.randomUUID();
            await tx.insert(users).values({
                id,
                email: `${label}-${id.slice(0, 8)}@example.com`,
                displayName: label,
                emailVerified: true,
                lifecycleState: 'ACTIVE'
            } as typeof users.$inferInsert);
            return id;
        };
        const reviewerId = await insertUser('reviewer');
        const adminId = await insertUser('admin');
        const reviewId = await fixture.seedReview(tx, reviewerId);
        const admin: Actor = { id: adminId, roles: [RoleEnum.ADMIN], permissions: [fixture.perm] };
        const ctx: ServiceContext = { tx };
        const service = fixture.service();
        const decide = (
            decision: ModerationStatusEnum.APPROVED | ModerationStatusEnum.REJECTED,
            reason?: string
        ) => service.moderateReviewWithOutcome({ id: reviewId, decision, reason }, admin, ctx);
        return { decide, service, admin, ctx, reviewId };
    }

    it('lets exactly one of two identical concurrent approvals transition', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { decide } = await setup(tx);

            const [first, second] = await Promise.all([
                decide(ModerationStatusEnum.APPROVED),
                decide(ModerationStatusEnum.APPROVED)
            ]);

            const flags = [first.data?.transitioned, second.data?.transitioned];
            expect(flags.filter(Boolean)).toHaveLength(1);
            expect(first.data?.review.moderationState).toBe(ModerationStatusEnum.APPROVED);
            expect(second.data?.review.moderationState).toBe(ModerationStatusEnum.APPROVED);
        });
    });

    it('a repeated approval never rewrites what a later decision set, only the opposite decision does', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { decide } = await setup(tx);
            expect((await decide(ModerationStatusEnum.APPROVED, 'first')).data?.transitioned).toBe(
                true
            );
            expect(
                (await decide(ModerationStatusEnum.REJECTED, 'abusive')).data?.transitioned
            ).toBe(true);
            const approvedAgain = await decide(ModerationStatusEnum.APPROVED, 'second');
            expect(approvedAgain.data?.transitioned).toBe(true);

            // A stale/duplicate approval now: the state is already APPROVED.
            const duplicate = await decide(ModerationStatusEnum.APPROVED, 'stale reason');

            expect(duplicate.data?.transitioned).toBe(false);
            expect(duplicate.data?.review.moderationState).toBe(ModerationStatusEnum.APPROVED);
            expect(duplicate.data?.review.moderationReason).toBe('second');
        });
    });

    it('a duplicate paused right after its no-op cannot revert an opposite decision made meanwhile', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { decide, service, admin, ctx, reviewId } = await setup(tx);
            await decide(ModerationStatusEnum.APPROVED);

            // Pause the DUPLICATE approval right after the conditional write answered
            // `changed: false`: whatever the service does next (an extra state write, a
            // follow-up update) can only happen after the opposite decision completed.
            const model = (service as unknown as { model: PausableModel }).model;
            const original = model.applyModeration.bind(model);
            let release: () => void = () => undefined;
            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });
            let markPaused: () => void = () => undefined;
            const paused = new Promise<void>((resolve) => {
                markPaused = resolve;
            });
            model.applyModeration = async (input, tx2) => {
                const outcome = await original(input, tx2);
                if (outcome && !outcome.changed) {
                    markPaused();
                    await gate;
                }
                return outcome;
            };

            const duplicate = decide(ModerationStatusEnum.APPROVED); // finds APPROVED: no-op
            await paused;
            const opposite = await decide(ModerationStatusEnum.REJECTED); // runs to completion
            release();
            const duplicateResult = await duplicate;

            // Read the final row WITHOUT issuing another decision.
            const final = await service.getById(admin, reviewId, ctx);

            expect(opposite.data?.transitioned).toBe(true);
            expect(duplicateResult.data?.transitioned).toBe(false);
            expect((final.data as { moderationState?: string } | undefined)?.moderationState).toBe(
                ModerationStatusEnum.REJECTED
            );
        });
    });

    it('an approval that finds the review rejected only reads it back when the state matches', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { decide } = await setup(tx);
            await decide(ModerationStatusEnum.REJECTED, 'first reason');

            const repeat = await decide(ModerationStatusEnum.REJECTED, 'second reason');

            expect(repeat.data?.transitioned).toBe(false);
            expect(repeat.data?.review.moderationState).toBe(ModerationStatusEnum.REJECTED);
            expect(repeat.data?.review.moderationReason).toBe('first reason');
        });
    });
});
