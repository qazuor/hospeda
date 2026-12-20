/**
 * Real-Postgres coverage of the `venue-new-events-digest` job (HOS-2268).
 *
 * Real: the transaction, the `FOR UPDATE SKIP LOCKED` selection, the audience
 * reader, the follow facts, the recipients, the outbox (dedup key included), the
 * stamping and the monthly count. Fakes: the plan gate and the owner limit (the
 * plan catalog is not seeded here) and the HMAC token (no secret in the test env).
 */
import { destinations, eq, getDb, sql, users, venueEvents, venueFollows, venues } from '@repo/db';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
    runVenueNewEventsDigest,
    type VenueNewEventsDigestSummary
} from '../../../src/cron/jobs/venue-new-events-digest.job';
import {
    buildDefaultVenueNewEventsDigestDeps,
    type VenueNewEventsDigestDeps
} from '../../../src/cron/jobs/venue-new-events-digest.ports';
import { validateApiEnv } from '../../../src/utils/env';
import { countFollowerNoticesThisMonth } from '../../../src/utils/venue-notifications/follower-notice-count';
import { testDb } from '../../e2e/setup/test-database';

const FUTURE = '2099-03-06';

interface Seeded {
    readonly ownerId: string;
    readonly venueId: string;
    readonly eventIds: readonly string[];
    readonly followerIds: readonly string[];
}

async function insertUser(label: string): Promise<string> {
    const id = crypto.randomUUID();
    await getDb()
        .insert(users)
        .values({
            id,
            email: `${label}-${id}@example.com`,
            displayName: label,
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        } as typeof users.$inferInsert);
    return id;
}

async function seed(input: {
    readonly followers: number;
    readonly events: number;
}): Promise<Seeded> {
    const db = getDb();
    const ownerId = await insertUser('owner');
    const destinationId = crypto.randomUUID();
    const uid = crypto.randomUUID().slice(0, 8);
    await db.insert(destinations).values({
        id: destinationId,
        slug: `dig-dest-${uid}`,
        name: 'Digest Destination',
        destinationType: 'CITY',
        level: 4,
        path: `/dig/${uid}`,
        summary: 'summary',
        description: 'description',
        location: { state: 'ER', country: 'AR', coordinates: { lat: '-32.48', long: '-58.23' } },
        media: {
            featuredImage: { moderationState: 'APPROVED', url: 'https://example.com/d.jpg' }
        },
        lifecycleState: 'ACTIVE'
    } as typeof destinations.$inferInsert);
    const venueId = crypto.randomUUID();
    await db.insert(venues).values({
        id: venueId,
        slug: `dig-venue-${uid}`,
        name: 'La Parrilla',
        summary: 'summary',
        description: 'description for the venue',
        type: 'RESTAURANT',
        businessLines: ['food'],
        ownerId,
        destinationId,
        publicationStatus: 'PUBLISHED',
        inactiveSince: new Date(),
        deadlinesVersion: 1
    } as typeof venues.$inferInsert);
    const followerIds: string[] = [];
    for (let index = 0; index < input.followers; index++) {
        const userId = await insertUser(`follower${index}`);
        followerIds.push(userId);
        await db.insert(venueFollows).values({
            userId,
            venueId,
            createdAt: new Date(Date.now() - 86_400_000)
        });
    }
    const eventIds: string[] = [];
    for (let index = 0; index < input.events; index++) {
        const [event] = await db
            .insert(venueEvents)
            .values({
                venueId,
                title: `Evento ${index}`,
                recurrence: 'once',
                date: FUTURE,
                startTime: '21:00',
                displayOrder: index
            })
            .returning({ id: venueEvents.id });
        eventIds.push((event as { id: string }).id);
    }
    return { ownerId, venueId, eventIds, followerIds };
}

async function buildDeps(
    overrides: Partial<VenueNewEventsDigestDeps> = {}
): Promise<VenueNewEventsDigestDeps> {
    const base = await buildDefaultVenueNewEventsDigestDeps();
    return {
        ...base,
        readGate: async ({ venues: list }) => new Map(list.map((venue) => [venue.id, true])),
        readOwnerLimit: async () => 4,
        createFollowToken: ({ followId }) => `tok-${followId}`,
        ...overrides
    };
}

async function outboxCount(): Promise<number> {
    const result = await getDb().execute(
        sql`SELECT count(*)::int AS n FROM email_outbox WHERE template = 'venue_new_events_digest'`
    );
    return (result.rows[0] as { n: number }).n;
}

async function stampedEvents(): Promise<readonly { id: string; recipients: number | null }[]> {
    const result = await getDb().execute(
        sql`SELECT id, new_notice_recipients AS recipients FROM venue_events WHERE new_notice_at IS NOT NULL`
    );
    return result.rows as { id: string; recipients: number | null }[];
}

describe('venue-new-events-digest (real Postgres)', () => {
    beforeAll(async () => {
        validateApiEnv();
        await testDb.setup();
    });
    afterEach(async () => {
        await testDb.clean();
    });
    afterAll(async () => {
        await testDb.teardown();
    });

    it('one run enqueues one row per follower and stamps the events; the second run adds nothing', async () => {
        const seeded = await seed({ followers: 3, events: 2 });
        const deps = await buildDeps();
        const now = new Date();

        const first = await runVenueNewEventsDigest({ now, dryRun: false, deps });
        const second = await runVenueNewEventsDigest({ now, dryRun: false, deps });

        expect(first.enqueued).toBe(3);
        expect(await outboxCount()).toBe(3);
        const stamped = await stampedEvents();
        expect(stamped.map((entry) => entry.id).sort()).toEqual([...seeded.eventIds].sort());
        expect(stamped.every((entry) => entry.recipients === 3)).toBe(true);
        expect(second.events).toBe(0);
        expect(second.enqueued).toBe(0);
        expect(await outboxCount()).toBe(3);
    });

    it('an exception before commit leaves no stamp and no outbox row (atomicity)', async () => {
        await seed({ followers: 3, events: 1 });
        const base = await buildDeps();
        let calls = 0;
        const deps = await buildDeps({
            enqueue: async (input) => {
                calls++;
                if (calls === 2) throw new Error('boom before commit');
                return base.enqueue(input);
            }
        });

        await expect(
            runVenueNewEventsDigest({ now: new Date(), dryRun: false, deps })
        ).rejects.toThrow(/boom before commit/);

        expect(await outboxCount()).toBe(0);
        expect(await stampedEvents()).toEqual([]);
    });

    it('a venue the gate refuses enqueues nothing and is not stamped', async () => {
        await seed({ followers: 2, events: 1 });
        const deps = await buildDeps({ readGate: async () => new Map() });

        const summary: VenueNewEventsDigestSummary = await runVenueNewEventsDigest({
            now: new Date(),
            dryRun: false,
            deps
        });

        expect(summary.enqueued).toBe(0);
        expect(await outboxCount()).toBe(0);
        expect(await stampedEvents()).toEqual([]);
    });

    it('the monthly cap counts the real stamps of the month with recipients (real SQL)', async () => {
        const seeded = await seed({ followers: 0, events: 0 });
        const now = new Date('2026-12-20T15:00:00Z');
        const stampAt = async (iso: string, recipients: number, order: number) => {
            await getDb()
                .insert(venueEvents)
                .values({
                    venueId: seeded.venueId,
                    title: `stamped ${order}`,
                    recurrence: 'once',
                    date: FUTURE,
                    startTime: '20:00',
                    displayOrder: order,
                    newNoticeAt: new Date(iso),
                    newNoticeRecipients: recipients
                });
        };
        await stampAt('2026-12-01T02:59:59Z', 5, 0); // last second of November in Argentina
        await stampAt('2026-12-01T03:00:00Z', 5, 1); // first instant of December: counts
        await stampAt('2026-12-15T12:00:00Z', 2, 2); // mid December: counts
        await stampAt('2026-12-16T12:00:00Z', 0, 3); // zero recipients: does not count
        await stampAt('2027-01-01T02:59:59Z', 1, 4); // still December in Argentina: counts
        await stampAt('2027-01-01T03:00:00Z', 1, 5); // January: does not count

        const used = await countFollowerNoticesThisMonth({
            tx: getDb(),
            ownerId: seeded.ownerId,
            now
        });

        expect(used).toBe(3);
        const other = await countFollowerNoticesThisMonth({
            tx: getDb(),
            ownerId: crypto.randomUUID(),
            now
        });
        expect(other).toBe(0);
        await getDb().delete(venueEvents).where(eq(venueEvents.venueId, seeded.venueId));
    });

    it('an owner at the monthly limit announces nothing', async () => {
        await seed({ followers: 2, events: 1 });
        const deps = await buildDeps({
            readOwnerLimit: async () => 4,
            countNotices: async () => 4
        });

        const summary = await runVenueNewEventsDigest({ now: new Date(), dryRun: false, deps });

        expect(summary.skippedByCap).toBe(1);
        expect(await outboxCount()).toBe(0);
        expect(await stampedEvents()).toEqual([]);
    });
});
