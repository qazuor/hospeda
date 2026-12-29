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
import { ExperienceDepartureService } from '../../../src/services/experience/experience-departure.service';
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

    it('does not overwrite an expiry that commits while the owner is confirming', async () => {
        const actor = { id: ids.owner, roles: [], permissions: [] } as unknown as Actor;
        const db = getServiceTestDb();
        const pending = (
            await db
                .select()
                .from(experienceDepartureReservations)
                .where(inArray(experienceDepartureReservations.id, reservationIds))
        ).find((row) => row.status === 'REQUESTED')!;
        // Free the seats, so only the status can refuse the confirmation.
        await db
            .update(experienceDepartures)
            .set({ capacity: 20 })
            .where(eq(experienceDepartures.id, departureId));
        let decision: ReturnType<typeof service.decide> | undefined;

        await withTransaction(async (tx) => {
            await tx
                .update(experienceDepartureReservations)
                .set({ status: 'EXPIRED' })
                .where(eq(experienceDepartureReservations.id, pending.id));
            decision = service.decide({
                actor,
                experienceId,
                reservationId: pending.id,
                action: 'ACCEPT'
            });
            // Let the decision reach the locked row before the expiry commits.
            await new Promise((resolve) => setTimeout(resolve, 500));
        });

        expect((await decision)?.error?.reason).toBe('INVALID_TRANSITION');
        const [after] = await db
            .select()
            .from(experienceDepartureReservations)
            .where(eq(experienceDepartureReservations.id, pending.id));
        expect(after?.status).toBe('EXPIRED');
        await db
            .update(experienceDepartureReservations)
            .set({ status: 'REQUESTED' })
            .where(eq(experienceDepartureReservations.id, pending.id));
        await db
            .update(experienceDepartures)
            .set({ capacity: 4 })
            .where(eq(experienceDepartures.id, departureId));
    });

    it('keeps the reservations readable after deleting a started departure', async () => {
        const db = getServiceTestDb();
        const [past] = await db
            .insert(experienceDepartures)
            .values({ experienceId, capacity: 4, startsAt: new Date(Date.now() - 24 * HOUR) })
            .returning();
        const [confirmed] = await db
            .insert(experienceDepartureReservations)
            .values({
                departureId: past!.id,
                experienceId,
                userId: ids.guests[0]!,
                partySize: 2,
                status: 'CONFIRMED',
                contactName: 'Ana',
                contactPhone: '+5493442000000',
                shortCode: randomUUID().slice(0, 8),
                expiresAt: new Date(Date.now() + HOUR)
            })
            .returning();

        const departures = new ExperienceDepartureService(
            {},
            {
                enforce: async () => undefined,
                allowance: async () => ({ enabled: true, limit: null })
            }
        );

        const deleted = await departures.deleteOwn({
            actor: { id: ids.owner, roles: [], permissions: [] },
            experienceId,
            departureId: past!.id
        });

        expect(deleted.data).toEqual({ deleted: true });
        const [record] = await model.listRecords({ ids: [confirmed!.id] });

        expect(record?.reservation.status).toBe('CONFIRMED');
        await db
            .delete(experienceDepartureReservations)
            .where(eq(experienceDepartureReservations.id, confirmed!.id));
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
