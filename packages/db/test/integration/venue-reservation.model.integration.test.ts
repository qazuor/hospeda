/**
 * HOS-2275 against PostgreSQL: the venue reservation tables and the model queries
 * whose correctness is the feature.
 *
 * - the partial unique index that stops the double click (and lets the slot be
 *   asked for again once the first one is cancelled);
 * - the CHECK constraints of the extras carril;
 * - the nightly headcount (only REQUESTED, CONFIRMED and CHECKED_IN hold people);
 * - the conditional transition (a compare-and-set on the status);
 * - the idempotent expiry and anonymization sweeps and the no-show counter;
 * - the FOR UPDATE lock on the setting row.
 */
import type { Venue } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { VenueModel } from '../../src/models/venue/venue.model.ts';
import { VenueReservationModel } from '../../src/models/venue/venueReservation.model.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

const model = new VenueReservationModel();

async function seedVenue(tx: DrizzleClient) {
    const owner = testData.user();
    const guest = testData.user();
    const destination = testData.destination();
    await tx.insert(users).values([owner, guest]);
    await tx.insert(destinations).values(destination);
    const venue = await new VenueModel().create(
        {
            name: `HOS2275 ${crypto.randomUUID()}`,
            slug: `hos2275-${crypto.randomUUID()}`,
            summary: 'summary',
            description: 'description',
            ownerId: owner.id,
            destinationId: destination.id,
            type: 'RESTAURANT',
            businessLines: ['food']
        } as Partial<Venue>,
        tx
    );
    return { venueId: venue.id, ownerId: owner.id, guestId: guest.id };
}

let codeSeq = 0;
const nextCode = () => `T${String(++codeSeq).padStart(7, '0')}`;

async function insertReservation(
    tx: DrizzleClient,
    args: {
        venueId: string;
        userId: string;
        status?: string;
        date?: string;
        time?: string;
        partySize?: number;
        expiresAt?: string;
        name?: string | null;
        phone?: string | null;
        anonymizedAt?: string | null;
    }
): Promise<string> {
    const result = await tx.execute(
        sql`INSERT INTO venue_reservation
            (venue_id, user_id, kind, reservation_date, reservation_time, party_size, status,
             contact_name, contact_phone, short_code, requested_at, expires_at, anonymized_at)
            VALUES (${args.venueId}, ${args.userId}, 'TABLE', ${args.date ?? '2026-12-26'},
             ${args.time ?? '21:00'}, ${args.partySize ?? 2}, ${args.status ?? 'REQUESTED'},
             ${args.name === undefined ? 'Lucía' : args.name},
             ${args.phone === undefined ? '+5493442123456' : args.phone}, ${nextCode()},
             '2026-12-20T10:00:00Z', ${args.expiresAt ?? '2026-12-21T10:00:00Z'},
             ${args.anonymizedAt ?? null})
            RETURNING id`
    );
    return String(result.rows[0]?.id);
}

/** Runs a statement that must be refused and reports the SQLSTATE; a savepoint keeps the tx alive. */
async function sqlstateOf(tx: DrizzleClient, run: () => Promise<unknown>): Promise<string> {
    await tx.execute(sql`SAVEPOINT refusal`);
    try {
        await run();
    } catch (error) {
        await tx.execute(sql`ROLLBACK TO SAVEPOINT refusal`);
        const cause = (error as { cause?: { code?: string } }).cause;
        return cause?.code ?? (error as { code?: string }).code ?? 'unknown';
    }
    await tx.execute(sql`RELEASE SAVEPOINT refusal`);
    return 'none';
}

describe('venue_reservation constraints', () => {
    it('refuses the same slot twice while it is live (the double click) and allows it after a cancel', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const { venueId, guestId } = await seedVenue(tx);
            const first = await insertReservation(tx, { venueId, userId: guestId });

            // Act
            const duplicate = await sqlstateOf(tx, () =>
                insertReservation(tx, { venueId, userId: guestId })
            );
            await tx.execute(
                sql`UPDATE venue_reservation SET status = 'CANCELLED_BY_GUEST' WHERE id = ${first}`
            );
            const afterCancel = await sqlstateOf(tx, () =>
                insertReservation(tx, { venueId, userId: guestId })
            );

            // Assert
            expect(duplicate).toBe('23505');
            expect(afterCancel).toBe('none');
        });
    });

    it('lets the same guest hold two different times, or the same time on another night', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId, guestId } = await seedVenue(tx);
            await insertReservation(tx, { venueId, userId: guestId, time: '20:00' });
            await insertReservation(tx, { venueId, userId: guestId, time: '22:00' });
            await insertReservation(tx, { venueId, userId: guestId, date: '2026-12-27' });
            const count = await tx.execute(
                sql`SELECT count(*)::int AS n FROM venue_reservation WHERE venue_id = ${venueId}`
            );
            expect(count.rows[0]?.n).toBe(3);
        });
    });

    it.each([
        ['party size 0', { partySize: 0 }],
        ['expires_at not after requested_at', { expiresAt: '2026-12-20T10:00:00Z' }],
        ['a live row with no name', { name: null }],
        ['a live row with no phone', { phone: null }]
    ])('refuses %s with a CHECK violation', async (_label, over) => {
        await withTestTransaction(async (tx) => {
            const { venueId, guestId } = await seedVenue(tx);
            const code = await sqlstateOf(tx, () =>
                insertReservation(tx, { venueId, userId: guestId, ...over })
            );
            expect(code).toBe('23514');
        });
    });

    it('accepts an anonymized row with no name or phone', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId, guestId } = await seedVenue(tx);
            const code = await sqlstateOf(tx, () =>
                insertReservation(tx, {
                    venueId,
                    userId: guestId,
                    name: null,
                    phone: null,
                    anonymizedAt: '2027-03-30T00:00:00Z'
                })
            );
            expect(code).toBe('none');
        });
    });

    it.each([0, 5001])('refuses a setting capacity of %s', async (capacity) => {
        await withTestTransaction(async (tx) => {
            const { venueId } = await seedVenue(tx);
            const code = await sqlstateOf(tx, () =>
                tx.execute(
                    sql`INSERT INTO venue_reservation_setting (venue_id, total_capacity) VALUES (${venueId}, ${capacity})`
                )
            );
            expect(code).toBe('23514');
        });
    });

    it('allows one setting per venue only', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId } = await seedVenue(tx);
            await tx.execute(
                sql`INSERT INTO venue_reservation_setting (venue_id, total_capacity) VALUES (${venueId}, 40)`
            );
            const code = await sqlstateOf(tx, () =>
                tx.execute(
                    sql`INSERT INTO venue_reservation_setting (venue_id, total_capacity) VALUES (${venueId}, 50)`
                )
            );
            expect(code).toBe('23505');
        });
    });

    it('refuses to hard-delete a venue that has reservations (RESTRICT)', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId, guestId } = await seedVenue(tx);
            await insertReservation(tx, { venueId, userId: guestId });
            const code = await sqlstateOf(tx, () =>
                tx.execute(sql`DELETE FROM venues WHERE id = ${venueId}`)
            );
            expect(code).toBe('23503');
        });
    });
});

describe('VenueReservationModel queries', () => {
    it('sums only the statuses that hold people, for one venue and one night', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const { venueId, guestId } = await seedVenue(tx);
            const other = await seedVenue(tx);
            const rows: Array<[string, number, string?]> = [
                ['REQUESTED', 2],
                ['CONFIRMED', 3],
                ['CHECKED_IN', 4],
                ['REJECTED', 5],
                ['EXPIRED', 6],
                ['CANCELLED_BY_GUEST', 7],
                ['CANCELLED_BY_VENUE', 8],
                ['NO_SHOW', 9]
            ];
            for (const [i, [status, partySize]] of rows.entries()) {
                await insertReservation(tx, {
                    venueId,
                    userId: guestId,
                    status,
                    partySize,
                    time: `${10 + i}:00`
                });
            }
            await insertReservation(tx, {
                venueId,
                userId: guestId,
                partySize: 11,
                date: '2026-12-27'
            });
            await insertReservation(tx, {
                venueId: other.venueId,
                userId: other.guestId,
                partySize: 12
            });

            // Act
            const held = await model.sumHeldPeople({ venueId, reservationDate: '2026-12-26', tx });

            // Assert
            expect(held).toBe(2 + 3 + 4);
        });
    });

    it('returns 0 for an empty night', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId } = await seedVenue(tx);
            expect(await model.sumHeldPeople({ venueId, reservationDate: '2026-12-26', tx })).toBe(
                0
            );
        });
    });

    it('moves a row only from the listed statuses (compare-and-set)', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId, guestId } = await seedVenue(tx);
            const id = await insertReservation(tx, { venueId, userId: guestId });

            const first = await model.transition({
                id,
                from: ['REQUESTED'],
                to: 'CONFIRMED' as never,
                tx
            });
            const second = await model.transition({
                id,
                from: ['REQUESTED'],
                to: 'CONFIRMED' as never,
                tx
            });

            expect(first?.status).toBe('CONFIRMED');
            expect(second).toBeNull();
        });
    });

    it('expires only the overdue REQUESTED rows, and a second run moves none', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId, guestId } = await seedVenue(tx);
            const overdue = await insertReservation(tx, {
                venueId,
                userId: guestId,
                time: '20:00',
                expiresAt: '2026-12-21T10:00:00Z'
            });
            await insertReservation(tx, {
                venueId,
                userId: guestId,
                time: '21:00',
                expiresAt: '2026-12-23T10:00:00Z'
            });
            await insertReservation(tx, {
                venueId,
                userId: guestId,
                time: '22:00',
                status: 'CONFIRMED',
                expiresAt: '2026-12-21T10:00:00Z'
            });
            const now = new Date('2026-12-22T00:00:00Z');

            const first = await model.expireOverdue({ now, limit: 100, tx });
            const second = await model.expireOverdue({ now, limit: 100, tx });

            expect(first.map((row) => row.id)).toEqual([overdue]);
            expect(first[0]?.status).toBe('EXPIRED');
            expect(second).toHaveLength(0);
        });
    });

    it('anonymizes by service date, stamps the row and does it once', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId, guestId } = await seedVenue(tx);
            const old = await insertReservation(tx, {
                venueId,
                userId: guestId,
                date: '2026-09-21'
            });
            const recent = await insertReservation(tx, {
                venueId,
                userId: guestId,
                date: '2026-09-22'
            });
            const now = new Date('2026-12-20T12:00:00Z');

            const first = await model.anonymizeOverdue({ cutoffDate: '2026-09-21', now, tx });
            const second = await model.anonymizeOverdue({ cutoffDate: '2026-09-21', now, tx });

            const rows = await tx.execute(
                sql`SELECT id, contact_name, contact_phone, note, anonymized_at FROM venue_reservation WHERE venue_id = ${venueId}`
            );
            const byId = new Map(rows.rows.map((row) => [String(row.id), row]));
            expect(first).toBe(1);
            expect(second).toBe(0);
            expect(byId.get(old)?.contact_name).toBeNull();
            expect(byId.get(old)?.contact_phone).toBeNull();
            expect(byId.get(old)?.anonymized_at).not.toBeNull();
            expect(byId.get(recent)?.contact_name).toBe('Lucía');
        });
    });

    it('counts no-shows per guest at ONE venue, ignoring anonymized rows', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId, guestId } = await seedVenue(tx);
            const other = await seedVenue(tx);
            await insertReservation(tx, {
                venueId,
                userId: guestId,
                status: 'NO_SHOW',
                time: '18:00'
            });
            await insertReservation(tx, {
                venueId,
                userId: guestId,
                status: 'NO_SHOW',
                time: '19:00'
            });
            await insertReservation(tx, {
                venueId,
                userId: guestId,
                status: 'CONFIRMED',
                time: '20:00'
            });
            await insertReservation(tx, {
                venueId,
                userId: guestId,
                status: 'NO_SHOW',
                time: '21:00',
                name: null,
                phone: null,
                anonymizedAt: '2027-03-30T00:00:00Z'
            });
            await insertReservation(tx, {
                venueId: other.venueId,
                userId: guestId,
                status: 'NO_SHOW'
            });

            const counts = await model.countNoShowsByUser({ venueId, userIds: [guestId], tx });

            expect(counts.get(guestId)).toBe(2);
        });
    });

    it('locks and returns the setting row, and null when the venue has none', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId } = await seedVenue(tx);
            expect(await model.lockSetting({ venueId, tx })).toBeNull();

            await tx.execute(
                sql`INSERT INTO venue_reservation_setting (venue_id, total_capacity) VALUES (${venueId}, 40)`
            );
            const locked = await model.lockSetting({ venueId, tx });

            expect(locked?.totalCapacity).toBe(40);
            expect(locked?.isEnabled).toBe(true);
        });
    });
});
