import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { accountClosureModel } from '../../src/models/account-closure/account-closure.model.ts';
import { listingPurgeModel } from '../../src/models/listing/listing-purge.model.ts';
import { VenueModel } from '../../src/models/venue/venue.model.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { venueEvents } from '../../src/schemas/venue/venue_event.dbschema.ts';
import {
    venueEventSubscriptions,
    venueFollows
} from '../../src/schemas/venue/venue_follow.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

/** SQLSTATE of a failed statement, wherever the driver put it (`code` or `cause.code`). */
async function sqlState(run: () => Promise<unknown>): Promise<string | undefined> {
    try {
        await run();
    } catch (error) {
        const direct = (error as { code?: string }).code;
        const cause = (error as { cause?: { code?: string } }).cause?.code;
        return direct ?? cause;
    }
    return undefined;
}

/** Owner, tourist, venue, one event, one follow and one subscription. */
async function seed(tx: DrizzleClient) {
    const owner = testData.user();
    const tourist = testData.user();
    const destination = testData.destination();
    await tx.insert(users).values([owner, tourist]);
    await tx.insert(destinations).values(destination);
    const venue = await new VenueModel().create(
        {
            name: `Notice fixture ${crypto.randomUUID()}`,
            slug: `vn-${crypto.randomUUID()}`,
            summary: 'summary',
            description: 'description',
            ownerId: owner.id,
            destinationId: destination.id,
            type: 'BAR',
            businessLines: ['nightlife']
        } as never,
        tx
    );
    const [event] = await tx
        .insert(venueEvents)
        .values({
            venueId: venue.id,
            title: 'Noche',
            recurrence: 'once',
            date: '2099-01-01',
            startTime: '23:00',
            displayOrder: 0
        })
        .returning({ id: venueEvents.id });
    const venueId = venue.id as string;
    const eventId = (event as { id: string }).id;
    const touristId = tourist.id as string;
    const [follow] = await tx
        .insert(venueFollows)
        .values({ userId: touristId, venueId })
        .returning({ id: venueFollows.id });
    const [subscription] = await tx
        .insert(venueEventSubscriptions)
        .values({ userId: touristId, venueId, venueEventId: eventId })
        .returning({ id: venueEventSubscriptions.id });
    return {
        venueId,
        eventId,
        touristId,
        ownerId: owner.id as string,
        followId: (follow as { id: string }).id,
        subscriptionId: (subscription as { id: string }).id
    };
}

describe('venue_follow and venue_event_subscription tables (HOS-2266)', () => {
    it('allows one live row per (user, venue) and per (user, event), and frees it after the soft delete', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const { venueId, eventId, touristId, followId, subscriptionId } = await seed(tx);

            // Act
            const duplicateFollow = await sqlState(() =>
                tx.transaction(async (inner) => {
                    await inner.insert(venueFollows).values({ userId: touristId, venueId });
                })
            );
            const duplicateSubscription = await sqlState(() =>
                tx.transaction(async (inner) => {
                    await inner
                        .insert(venueEventSubscriptions)
                        .values({ userId: touristId, venueId, venueEventId: eventId });
                })
            );
            await tx.execute(
                sql`UPDATE venue_follow SET deleted_at = now() WHERE id = ${followId}`
            );
            await tx.execute(
                sql`UPDATE venue_event_subscription SET deleted_at = now() WHERE id = ${subscriptionId}`
            );
            await tx.insert(venueFollows).values({ userId: touristId, venueId });
            await tx
                .insert(venueEventSubscriptions)
                .values({ userId: touristId, venueId, venueEventId: eventId });

            // Assert
            expect(duplicateFollow).toBe('23505');
            expect(duplicateSubscription).toBe('23505');
        });
    });

    it('cascades from the tourist, the venue and the event', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const { venueId, eventId, touristId } = await seed(tx);

            // Act
            await tx.execute(sql`DELETE FROM venue_events WHERE id = ${eventId}`);
            const afterEvent = await tx.execute(
                sql`SELECT count(*)::int AS n FROM venue_event_subscription WHERE user_id = ${touristId}`
            );
            await tx.execute(sql`DELETE FROM users WHERE id = ${touristId}`);
            const afterUser = await tx.execute(
                sql`SELECT count(*)::int AS n FROM venue_follow WHERE venue_id = ${venueId}`
            );

            // Assert
            expect(afterEvent.rows[0]).toEqual({ n: 0 });
            expect(afterUser.rows[0]).toEqual({ n: 0 });
        });
    });
});

describe('listing purge (AC-11)', () => {
    it('closes the follows of the venue and leaves no live subscription', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const { venueId, followId } = await seed(tx);
            const at = new Date('2026-12-01T00:00:00.000Z');

            // Act
            await listingPurgeModel.purgeListingContent({
                tx,
                vertical: 'venue',
                listingId: venueId,
                at
            });

            // Assert
            const follow = await tx.execute(
                sql`SELECT deleted_at FROM venue_follow WHERE id = ${followId}`
            );
            expect(new Date(String(follow.rows[0]?.deleted_at))).toEqual(at);
            const live = await tx.execute(
                sql`SELECT count(*)::int AS n FROM venue_event_subscription
                    WHERE venue_id = ${venueId} AND deleted_at IS NULL`
            );
            expect(live.rows[0]).toEqual({ n: 0 });
        });
    });

    it('does not touch the follows of another venue', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const mine = await seed(tx);
            const other = await seed(tx);

            // Act
            await listingPurgeModel.purgeListingContent({
                tx,
                vertical: 'venue',
                listingId: mine.venueId,
                at: new Date('2026-12-01T00:00:00.000Z')
            });

            // Assert
            const rows = await tx.execute(
                sql`SELECT deleted_at FROM venue_follow WHERE id = ${other.followId}`
            );
            expect(rows.rows[0]?.deleted_at).toBeNull();
        });
    });
});

describe('account closure', () => {
    it('soft-closes the follows and subscriptions of the closed tourist only', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const closed = await seed(tx);
            const kept = await seed(tx);
            const at = new Date('2026-12-02T10:00:00.000Z');

            // Act
            await accountClosureModel.closeAccount({
                tx,
                userId: closed.touristId,
                actorId: closed.ownerId,
                at,
                fingerprintAddress: ({ address }) =>
                    createHash('sha256').update(address).digest('hex')
            });

            // Assert
            const closedFollow = await tx.execute(
                sql`SELECT deleted_at, deleted_by_id FROM venue_follow WHERE id = ${closed.followId}`
            );
            const closedSub = await tx.execute(
                sql`SELECT deleted_at, deleted_by_id FROM venue_event_subscription WHERE id = ${closed.subscriptionId}`
            );
            expect(new Date(String(closedFollow.rows[0]?.deleted_at))).toEqual(at);
            expect(closedFollow.rows[0]?.deleted_by_id).toBe(closed.ownerId);
            expect(new Date(String(closedSub.rows[0]?.deleted_at))).toEqual(at);
            const keptRows = await tx.execute(
                sql`SELECT
                      (SELECT deleted_at FROM venue_follow WHERE id = ${kept.followId}) AS f,
                      (SELECT deleted_at FROM venue_event_subscription WHERE id = ${kept.subscriptionId}) AS s`
            );
            expect(keptRows.rows[0]).toEqual({ f: null, s: null });
        });
    });
});
