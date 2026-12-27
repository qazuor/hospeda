/**
 * HOS-1040 — real-DB checks of what mocks cannot show: the row lock under two
 * parallel confirmations (R-1) and the raw SQL of the deadline move, the expiry
 * sweep and the anonymization.
 */
import { randomUUID } from 'node:crypto';
import {
    destinations,
    ExperienceReservationModel,
    eq,
    experienceDepartureReservations,
    experienceDepartures,
    experiences,
    inArray,
    users,
    withTransaction
} from '@repo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ExperienceReservationService } from '../../../src/services/experience-reservation/experience-reservation.service';
import type { Actor } from '../../../src/types';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

const HOUR = 3_600_000;
const ids = { owner: randomUUID(), guests: [randomUUID(), randomUUID()] };

function userRow(id: string) {
    return {
        id,
        email: `hos1040-${id}@example.com`,
        displayName: 'HOS-1040',
        emailVerified: true,
        lifecycleState: 'ACTIVE'
    } as typeof users.$inferInsert;
}

describe('departure reservations (real DB)', () => {
    const service = new ExperienceReservationService();
    const model = new ExperienceReservationModel();
    let experienceId: string;
    let departureId: string;
    let destinationId: string;
    let reservationIds: string[];

    beforeAll(async () => {
        const db = getServiceTestDb();
        await db.insert(users).values([ids.owner, ...ids.guests].map(userRow));
        const slug = `hos1040-${randomUUID()}`;
        const [destination] = await db
            .insert(destinations)
            .values({
                slug,
                name: 'Destination',
                destinationType: 'CITY',
                path: `/${slug}`,
                level: 4,
                summary: 'Summary of the destination',
                description: 'Description of the destination',
                location: {
                    state: 'Entre Rios',
                    country: 'Argentina',
                    coordinates: { lat: '-32.48', long: '-58.23' }
                },
                media: {
                    featuredImage: {
                        moderationState: 'APPROVED',
                        url: 'https://example.com/destination.jpg'
                    }
                },
                lifecycleState: 'ACTIVE'
            } as typeof destinations.$inferInsert)
            .returning();
        destinationId = destination!.id;
        const [listing] = await db
            .insert(experiences)
            .values({
                name: 'Outing',
                slug: randomUUID(),
                summary: 'Summary',
                description: 'Description',
                type: 'EXCURSION',
                ownerId: ids.owner,
                destinationId,
                publicationStatus: 'PUBLISHED',
                inactiveSince: new Date('2029-01-01T00:00:00Z'),
                deadlinesVersion: 1
            } as typeof experiences.$inferInsert)
            .returning();
        experienceId = listing!.id;
        const [departure] = await db
            .insert(experienceDepartures)
            .values({ experienceId, capacity: 4, startsAt: new Date(Date.now() + 72 * HOUR) })
            .returning();
        departureId = departure!.id;
        const rows = await db
            .insert(experienceDepartureReservations)
            .values(
                ids.guests.map((userId, index) => ({
                    departureId,
                    experienceId,
                    userId,
                    partySize: 3,
                    contactName: 'Ana',
                    contactPhone: '+5493442000000',
                    shortCode: `T${index}${randomUUID().slice(0, 6)}`,
                    expiresAt: new Date(Date.now() + 24 * HOUR)
                }))
            )
            .returning();
        reservationIds = rows.map((row) => row.id);
    });

    afterAll(async () => {
        const db = getServiceTestDb();
        await db
            .delete(experienceDepartureReservations)
            .where(eq(experienceDepartureReservations.experienceId, experienceId));
        await db.delete(experiences).where(eq(experiences.id, experienceId));
        await db.delete(destinations).where(eq(destinations.id, destinationId));
        await db.delete(users).where(inArray(users.id, [ids.owner, ...ids.guests]));
        await closeServiceTestPool();
    });

    it('lets only one of two parallel confirmations take the seats', async () => {
        const actor = { id: ids.owner, roles: [], permissions: [] } as unknown as Actor;

        const results = await Promise.all(
            reservationIds.map((reservationId) =>
                service.decide({ actor, experienceId, reservationId, action: 'ACCEPT' })
            )
        );

        expect(results.filter((result) => result.data)).toHaveLength(1);
        expect(results.find((result) => result.error)?.error?.reason).toBe('NO_AVAILABILITY');
        const tallies = await model.tallies({ departureIds: [departureId] });
        expect(tallies.get(departureId)).toEqual({ confirmed: 3, pending: 1 });
    });

    it('moves the deadline with the outing, expires once and anonymizes old rows', async () => {
        const startsAt = new Date(Date.now() + 2 * HOUR);
        await withTransaction((tx) =>
            model.moveDeadlines({
                departureId,
                startsAt,
                responseHours: 24,
                beforeStartHours: 1,
                tx
            })
        );
        const later = new Date(Date.now() + 2 * HOUR);
        expect(await model.expireOverdue({ now: later, limit: 10 })).toHaveLength(1);
        expect(await model.expireOverdue({ now: later, limit: 10 })).toHaveLength(0);

        const cutoff = new Date(Date.now() + 100 * HOUR);
        expect(await model.anonymizeOverdue({ cutoff, now: new Date() })).toBe(2);
        expect(await model.anonymizeOverdue({ cutoff, now: new Date() })).toBe(0);
    });
});
