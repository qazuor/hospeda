/**
 * HOS-2277 against PostgreSQL: the group join under REAL concurrency (AC-6).
 *
 * 20 accounts join one CONFIRMED group of 6 at the same instant, each through the
 * service on its own pooled connection and its own transaction. The seat count is
 * read after `SELECT ... FOR UPDATE` on the reservation row, so exactly 5 (the
 * party minus the organizer) may get in and the other 15 are told GROUP_FULL.
 *
 * Like its sibling it COMMITS (a rolled-back transaction cannot be raced), seeds
 * through the pool and deletes what it wrote. The database is the worker's own
 * clone, dropped at teardown.
 */
import { sql, users } from '@repo/db';
import { PublicationStatusEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VenueGroupService } from '../../../src/services/venue-reservation/venue-group.service';
import type { Actor } from '../../../src/types';
import { closeServiceTestPool, getServiceTestDb, seedVenue } from './helpers';

const PARTY_SIZE = 6;
const ATTEMPTS = 20;

const joinerActor = (id: string): Actor => ({
    id,
    roles: [RoleEnum.USER],
    permissions: [],
    emailVerified: true,
    name: 'Joiner'
});

describe('VenueGroupService join - real DB, real concurrency (AC-6)', () => {
    let venueId: string;
    let reservationId: string;
    let token: string;
    let joinerIds: string[];
    let organizerId: string;

    beforeAll(async () => {
        const db = getServiceTestDb();
        const seeded = await seedVenue(db, { publicationStatus: PublicationStatusEnum.PUBLISHED });
        venueId = seeded.venueId;
        organizerId = crypto.randomUUID();
        joinerIds = Array.from({ length: ATTEMPTS }, () => crypto.randomUUID());
        for (const id of [organizerId, ...joinerIds]) {
            await db.insert(users).values({
                id,
                email: `grp-${id}@example.com`,
                displayName: 'Person',
                emailVerified: true,
                lifecycleState: 'ACTIVE'
            } as typeof users.$inferInsert);
        }
        token = crypto.randomUUID().replaceAll('-', '');
        const date = new Date(Date.now() + 7 * 24 * 3_600_000).toISOString().slice(0, 10);
        const inserted = await db.execute(
            sql`INSERT INTO venue_reservation
                (venue_id, user_id, kind, reservation_date, reservation_time, party_size, status,
                 contact_name, contact_phone, short_code, requested_at, expires_at,
                 group_name, group_invite_token)
                VALUES (${venueId}, ${organizerId}, 'TABLE', ${date}, '21:00', ${PARTY_SIZE},
                 'CONFIRMED', 'Organizer', '+5493442123456', 'GRPTEST1', now(),
                 now() + interval '1 day', 'Despedida de Sofi', ${token})
                RETURNING id`
        );
        reservationId = (inserted.rows[0] as { id: string }).id;
    });

    afterAll(async () => {
        const db = getServiceTestDb();
        await db.execute(
            sql`DELETE FROM venue_reservation_member WHERE reservation_id = ${reservationId}`
        );
        await db.execute(sql`DELETE FROM venue_reservation WHERE venue_id = ${venueId}`);
        await closeServiceTestPool();
    });

    it('lets exactly party size minus one account in when 20 race', async () => {
        // Arrange
        const service = new VenueGroupService();

        // Act
        const results = await Promise.all(
            joinerIds.map((id) => service.join({ actor: joinerActor(id), token }))
        );

        // Assert
        const stored = await getServiceTestDb().execute(
            sql`SELECT count(*)::int AS members
                FROM venue_reservation_member
                WHERE reservation_id = ${reservationId} AND status = 'CONFIRMED'`
        );
        expect(
            results.filter((result) => result.error && result.error.reason !== 'GROUP_FULL')
        ).toEqual([]);
        expect(results.filter((result) => !result.error)).toHaveLength(PARTY_SIZE - 1);
        expect(results.filter((result) => result.error?.reason === 'GROUP_FULL')).toHaveLength(
            ATTEMPTS - (PARTY_SIZE - 1)
        );
        expect(stored.rows[0]).toEqual({ members: PARTY_SIZE - 1 });
    });
});
