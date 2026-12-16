/**
 * Integration test: the owner notice of a listing review (HOS-3116).
 *
 * - Migration 0306 backfill: rows that existed BEFORE it ran, in each moderation state,
 *   are fed through the REAL hand SQL of the migration, and the claim is checked after.
 * - Release: a claim is given back only while it still holds the value it wrote.
 * - Two INDEPENDENT transactions (separate connections, committed data) moderating and
 *   claiming the same review concurrently.
 */
import { readFileSync } from 'node:fs';
import { LifecycleStatusEnum, ModerationStatusEnum } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { AccommodationReviewModel } from '../../src/models/accommodation/accommodationReview.model.ts';
import { ExperienceModel } from '../../src/models/experience/experience.model.ts';
import { ExperienceReviewModel } from '../../src/models/experience/experienceReview.model.ts';
import { VenueModel } from '../../src/models/venue/venue.model.ts';
import { VenueReviewModel } from '../../src/models/venue/venueReview.model.ts';
import { accommodations } from '../../src/schemas/accommodation/accommodation.dbschema.ts';
import { accommodationReviews } from '../../src/schemas/accommodation/accommodation_review.dbschema.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { experienceReviews } from '../../src/schemas/experience/experience_review.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { venueReviews } from '../../src/schemas/venue/venue_review.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import {
    closeTestPool,
    getTestDb,
    testData,
    withCleanSlate,
    withTestTransaction
} from './helpers.ts';

afterAll(async () => closeTestPool());

const CASES = [
    {
        name: 'venue',
        Listing: VenueModel,
        reviewModel: () => new VenueReviewModel(),
        reviewTable: venueReviews,
        listingKey: 'venueId',
        rating: { food: 5, service: 5, ambiance: 5, value: 5 },
        extra: { type: 'RESTAURANT', businessLines: ['food'] }
    },
    {
        name: 'experience',
        Listing: ExperienceModel,
        reviewModel: () => new ExperienceReviewModel(),
        reviewTable: experienceReviews,
        listingKey: 'experienceId',
        rating: { service: 5, value: 5, guide: 5, overall: 5 },
        extra: { type: 'EXCURSION' }
    }
] as const;

/** Accommodation has no `applyModeration` and no listing model here: it is inserted directly. */
const ACCOMMODATION_CASE = {
    name: 'accommodation',
    Listing: null,
    reviewModel: () => new AccommodationReviewModel(),
    reviewTable: accommodationReviews,
    listingKey: 'accommodationId',
    rating: {
        cleanliness: 5,
        hospitality: 5,
        services: 5,
        accuracy: 5,
        communication: 5,
        location: 5
    },
    extra: {}
} as const;

const ALL_CASES = [...CASES, ACCOMMODATION_CASE] as const;

type Fixture = (typeof ALL_CASES)[number];

/** The UPDATE statements of the 0306 backfill, read from the migration file itself. */
function backfillStatements(): string[] {
    const file = readFileSync(
        new URL('../../src/migrations/0306_motionless_lady_ursula.sql', import.meta.url),
        'utf8'
    );
    return file
        .split('--> statement-breakpoint')
        .map((part) =>
            part
                .split('\n')
                .filter((line) => !line.trim().startsWith('--'))
                .join('\n')
                .trim()
        )
        .filter((statement) => statement.toUpperCase().startsWith('UPDATE'));
}

async function seedListing(db: DrizzleClient, fixture: Fixture) {
    const owner = testData.user();
    const destination = testData.destination();
    await db.insert(users).values(owner);
    await db.insert(destinations).values(destination);
    if (fixture.Listing === null) {
        const [row] = await db
            .insert(accommodations)
            .values({
                publicationStatus: 'PUBLISHED' as const,
                inactiveSince: new Date(),
                deadlinesVersion: 1,
                ownerId: owner.id,
                destinationId: destination.id,
                slug: `notice-${crypto.randomUUID()}`,
                name: 'Notice accommodation',
                summary: 'summary',
                description: 'description',
                type: 'HOUSE' as const
            } as never)
            .returning({ id: accommodations.id });
        if (!row) throw new Error('accommodation insert failed');
        return { listingId: row.id, ownerId: owner.id };
    }
    const listing = await new (
        fixture.Listing as new () => {
            create: (d: never, tx: unknown) => Promise<{ id: string }>;
        }
    )().create(
        {
            ownerId: owner.id,
            destinationId: destination.id,
            summary: 'summary',
            description: 'description',
            name: `Notice ${crypto.randomUUID()}`,
            slug: `notice-${crypto.randomUUID()}`,
            ...fixture.extra
        } as never,
        db
    );
    return { listingId: listing.id, ownerId: owner.id };
}

async function seedReview(
    db: DrizzleClient,
    fixture: Fixture,
    listingId: string,
    state: ModerationStatusEnum
) {
    const reviewer = testData.user();
    await db.insert(users).values(reviewer);
    const [row] = await db
        .insert(fixture.reviewTable)
        .values({
            [fixture.listingKey]: listingId,
            userId: reviewer.id,
            rating: fixture.rating,
            averageRating: 4.5,
            lifecycleState: LifecycleStatusEnum.ACTIVE,
            moderationState: state
        } as never)
        .returning({ id: fixture.reviewTable.id });
    if (!row) throw new Error('review insert failed');
    return row.id;
}

/** Approves a review the way an admin decision does, whatever the vertical. */
async function approve(db: DrizzleClient, fixture: Fixture, id: string) {
    await db.execute(
        sql`UPDATE ${fixture.reviewTable} SET moderation_state = 'APPROVED' WHERE id = ${id}`
    );
}

describe.each(ALL_CASES)('$name migration 0306 backfill (HOS-3116)', (fixture) => {
    it('marks APPROVED and REJECTED rows that pre-date it as announced, and leaves PENDING claimable', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange: rows exist BEFORE the backfill runs (column is NULL everywhere)
            const { listingId } = await seedListing(tx, fixture);
            const approved = await seedReview(
                tx,
                fixture,
                listingId,
                ModerationStatusEnum.APPROVED
            );
            const rejected = await seedReview(
                tx,
                fixture,
                listingId,
                ModerationStatusEnum.REJECTED
            );
            const pending = await seedReview(tx, fixture, listingId, ModerationStatusEnum.PENDING);
            const model = fixture.reviewModel();
            await tx.execute(sql`UPDATE ${fixture.reviewTable} SET owner_notified_at = NULL`);

            // Act: the real hand SQL of the migration
            for (const statement of backfillStatements()) await tx.execute(sql.raw(statement));

            // Assert: an approved review is not announced again, a rejected one that is
            // approved later is not either, and a pending one notifies once when approved
            expect(await model.claimOwnerNotice({ id: approved }, tx)).toBeNull();
            await approve(tx, fixture, rejected);
            expect(await model.claimOwnerNotice({ id: rejected }, tx)).toBeNull();
            await approve(tx, fixture, pending);
            expect(await model.claimOwnerNotice({ id: pending }, tx)).not.toBeNull();
            expect(await model.claimOwnerNotice({ id: pending }, tx)).toBeNull();
        });
    });
});

describe.each(CASES)('$name releaseOwnerNotice (HOS-3116)', (fixture) => {
    it('gives the claim back only while it still holds the value that was written', async () => {
        await withTestTransaction(async (tx) => {
            const { listingId } = await seedListing(tx, fixture);
            const id = await seedReview(tx, fixture, listingId, ModerationStatusEnum.APPROVED);
            const model = fixture.reviewModel();
            const claim = await model.claimOwnerNotice({ id }, tx);
            if (!claim) throw new Error('claim expected');

            const stale = await model.releaseOwnerNotice(
                { id, claimedAt: new Date(claim.claimedAt.getTime() + 1) },
                tx
            );
            const released = await model.releaseOwnerNotice({ id, claimedAt: claim.claimedAt }, tx);
            const again = await model.releaseOwnerNotice({ id, claimedAt: claim.claimedAt }, tx);

            expect(stale).toBe(false);
            expect(released).toBe(true);
            expect(again).toBe(false);
            expect(await model.claimOwnerNotice({ id }, tx)).not.toBeNull();
        });
    });
});

describe.each(CASES)('$name independent transactions (HOS-3116)', (fixture) => {
    it('lets exactly one of two concurrent moderations change the state and one claim win', async () => {
        await withCleanSlate(async () => {
            const db = getTestDb();
            const { listingId, ownerId } = await seedListing(db, fixture);
            const id = await seedReview(db, fixture, listingId, ModerationStatusEnum.PENDING);
            const model = fixture.reviewModel();

            const approve = () =>
                db.transaction(async (tx) => {
                    const outcome = await model.applyModeration(
                        { id, decision: 'APPROVED', moderatedById: ownerId },
                        tx as unknown as DrizzleClient
                    );
                    const claim = await model.claimOwnerNotice(
                        { id },
                        tx as unknown as DrizzleClient
                    );
                    return { changed: outcome?.changed ?? false, claimed: claim !== null };
                });
            const results = await Promise.all([approve(), approve()]);

            expect(results.filter((r) => r.changed)).toHaveLength(1);
            expect(results.filter((r) => r.claimed)).toHaveLength(1);
        });
    });
});
