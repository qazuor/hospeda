/**
 * HOS-2275 against PostgreSQL: the capacity lock under REAL concurrency (AC-4).
 *
 * The unit test proves the arithmetic against an in-memory lock. This one proves
 * the lock is real: 20 simultaneous one-person requests for a venue of capacity
 * 10 go through the service on separate pooled connections, each in its own
 * transaction, and exactly 10 may end up holding people.
 *
 * Unlike its siblings it COMMITS (a rolled-back transaction cannot be raced by
 * another connection), so it seeds with the pool directly and deletes what it
 * wrote at the end. The database is the worker's own clone, dropped at teardown.
 */
import { sql, users } from '@repo/db';
import { PublicationStatusEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VenueReservationService } from '../../../src/services/venue-reservation/venue-reservation.service';
import type { Actor } from '../../../src/types';
import { closeServiceTestPool, getServiceTestDb, seedVenue } from './helpers';

const CAPACITY = 10;
const ATTEMPTS = 20;

const guestActor = (id: string): Actor => ({
    id,
    roles: [RoleEnum.USER],
    permissions: [],
    emailVerified: true,
    name: 'Guest'
});

describe('VenueReservationService capacity lock - real DB, real concurrency (AC-4)', () => {
    let venueId: string;
    let guestIds: string[];

    beforeAll(async () => {
        const db = getServiceTestDb();
        const seeded = await seedVenue(db, { publicationStatus: PublicationStatusEnum.PUBLISHED });
        venueId = seeded.venueId;
        guestIds = Array.from({ length: ATTEMPTS }, () => crypto.randomUUID());
        for (const id of guestIds) {
            await db.insert(users).values({
                id,
                email: `guest-${id}@example.com`,
                displayName: 'Guest',
                emailVerified: true,
                lifecycleState: 'ACTIVE'
            } as typeof users.$inferInsert);
        }
        await db.execute(
            sql`INSERT INTO venue_reservation_setting (venue_id, total_capacity)
                VALUES (${venueId}, ${CAPACITY})`
        );
    });

    afterAll(async () => {
        const db = getServiceTestDb();
        await db.execute(sql`DELETE FROM venue_reservation WHERE venue_id = ${venueId}`);
        await db.execute(sql`DELETE FROM venue_reservation_setting WHERE venue_id = ${venueId}`);
        await closeServiceTestPool();
    });

    it('holds exactly the capacity when 20 one-person requests race', async () => {
        // Arrange
        const service = new VenueReservationService();
        const date = new Date(Date.now() + 7 * 24 * 3_600_000).toISOString().slice(0, 10);

        // Act
        const results = await Promise.all(
            guestIds.map((id) =>
                service.request({
                    isOwnerEntitled: async () => true,
                    isOwnerGroupEntitled: async () => true,
                    actor: guestActor(id),
                    input: {
                        venueId,
                        kind: 'TABLE',
                        date,
                        time: '21:00',
                        partySize: 1,
                        phone: '+54 9 3442 123456'
                    }
                })
            )
        );

        // Assert
        const accepted = results.filter((result) => !result.error);
        const refused = results.filter((result) => result.error?.reason === 'NO_AVAILABILITY');
        const stored = await getServiceTestDb().execute(
            sql`SELECT COALESCE(SUM(party_size), 0)::int AS held, count(*)::int AS rows
                FROM venue_reservation
                WHERE venue_id = ${venueId} AND status IN ('REQUESTED', 'CONFIRMED', 'CHECKED_IN')`
        );
        expect(
            results.filter((result) => result.error && result.error.reason !== 'NO_AVAILABILITY')
        ).toEqual([]);
        expect(accepted).toHaveLength(CAPACITY);
        expect(refused).toHaveLength(ATTEMPTS - CAPACITY);
        expect(stored.rows[0]).toEqual({ held: CAPACITY, rows: CAPACITY });
    });
});
