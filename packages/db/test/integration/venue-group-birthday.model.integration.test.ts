/**
 * HOS-2277 (named groups) and HOS-2278 (birthday benefit) against PostgreSQL: the
 * new tables, the CHECKs of extras 068 and the model queries whose correctness is
 * the feature.
 *
 * - the partial unique index that allows one CONFIRMED membership per account;
 * - the unique invite token and the group CHECKs;
 * - the birthday snapshot consistency and the benefit CHECKs (party size, weekdays);
 * - FK RESTRICT from the reservation to the benefit, CASCADE to the members;
 * - the 90-day anonymization blanking member names in the same operation;
 * - the grouped member counts (ONE query) and the cancel-all cascade.
 */
import type { Venue } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { VenueModel } from '../../src/models/venue/venue.model.ts';
import { VenueBirthdayBenefitModel } from '../../src/models/venue/venueBirthdayBenefit.model.ts';
import { VenueReservationModel } from '../../src/models/venue/venueReservation.model.ts';
import { VenueReservationMemberModel } from '../../src/models/venue/venueReservationMember.model.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

const reservations = new VenueReservationModel();
const members = new VenueReservationMemberModel();
const benefits = new VenueBirthdayBenefitModel();

const TEXT = { es: 'Cumple', en: '', pt: '' };

async function seedVenue(tx: DrizzleClient) {
    const owner = testData.user();
    const organizer = testData.user();
    const friendA = testData.user();
    const friendB = testData.user();
    const destination = testData.destination();
    await tx.insert(users).values([owner, organizer, friendA, friendB]);
    await tx.insert(destinations).values(destination);
    const venue = await new VenueModel().create(
        {
            name: `HOS2277 ${crypto.randomUUID()}`,
            slug: `hos2277-${crypto.randomUUID()}`,
            summary: 'summary',
            description: 'description',
            ownerId: owner.id,
            destinationId: destination.id,
            type: 'RESTAURANT',
            businessLines: ['food']
        } as Partial<Venue>,
        tx
    );
    return {
        venueId: venue.id,
        organizerId: organizer.id,
        friendAId: friendA.id,
        friendBId: friendB.id
    };
}

let codeSeq = 0;
const nextCode = () => `G${String(++codeSeq).padStart(7, '0')}`;

async function insertReservation(
    tx: DrizzleClient,
    args: {
        venueId: string;
        userId: string;
        partySize?: number;
        groupName?: string | null;
        token?: string | null;
        date?: string;
        isBirthday?: boolean;
        benefitId?: string | null;
        snapshot?: boolean;
    }
): Promise<string> {
    const snapshot = args.snapshot
        ? JSON.stringify({ titleI18n: TEXT, descriptionI18n: TEXT, requiresId: false })
        : null;
    const result = await tx.execute(
        sql`INSERT INTO venue_reservation
            (venue_id, user_id, kind, reservation_date, reservation_time, party_size, status,
             contact_name, contact_phone, short_code, requested_at, expires_at,
             group_name, group_invite_token, is_birthday, birthday_benefit_id, birthday_benefit_snapshot)
            VALUES (${args.venueId}, ${args.userId}, 'TABLE', ${args.date ?? '2026-12-26'}, '21:00',
             ${args.partySize ?? 6}, 'CONFIRMED', 'Sofi', '+5493442123456', ${nextCode()},
             '2026-12-20T10:00:00Z', '2026-12-21T10:00:00Z',
             ${args.groupName ?? null}, ${args.token ?? null}, ${args.isBirthday ?? false},
             ${args.benefitId ?? null}, ${snapshot}::jsonb)
            RETURNING id`
    );
    return String(result.rows[0]?.id);
}

async function insertBenefit(tx: DrizzleClient, venueId: string): Promise<string> {
    const result = await tx.execute(
        sql`INSERT INTO venue_birthday_benefit (venue_id, title_i18n, description_i18n)
            VALUES (${venueId}, ${JSON.stringify(TEXT)}::jsonb, ${JSON.stringify(TEXT)}::jsonb)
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
        // The model wraps driver errors; walk the cause chain to the SQLSTATE.
        let current: unknown = error;
        for (let depth = 0; depth < 5 && current; depth++) {
            const code = (current as { code?: unknown }).code;
            if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
            current = (current as { cause?: unknown }).cause;
        }
        return 'unknown';
    }
    await tx.execute(sql`RELEASE SAVEPOINT refusal`);
    return 'none';
}

describe('venue_reservation group columns', () => {
    it('refuses a token without a group name and a group of one person (CHECKs)', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId, organizerId } = await seedVenue(tx);

            const tokenWithoutGroup = await sqlstateOf(tx, () =>
                insertReservation(tx, { venueId, userId: organizerId, token: 'a'.repeat(32) })
            );
            const groupOfOne = await sqlstateOf(tx, () =>
                insertReservation(tx, {
                    venueId,
                    userId: organizerId,
                    groupName: 'Solo',
                    partySize: 1
                })
            );
            const valid = await sqlstateOf(tx, () =>
                insertReservation(tx, {
                    venueId,
                    userId: organizerId,
                    groupName: 'Despedida',
                    partySize: 2,
                    token: 'b'.repeat(32)
                })
            );

            expect(tokenWithoutGroup).toBe('23514');
            expect(groupOfOne).toBe('23514');
            expect(valid).toBe('none');
        });
    });

    it('keeps the invite token unique and lets many rows carry none', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId, organizerId, friendAId } = await seedVenue(tx);
            const token = 'c'.repeat(32);
            await insertReservation(tx, { venueId, userId: organizerId, groupName: 'Uno', token });

            const duplicate = await sqlstateOf(tx, () =>
                insertReservation(tx, { venueId, userId: friendAId, groupName: 'Dos', token })
            );
            const noTokenA = await sqlstateOf(tx, () =>
                insertReservation(tx, { venueId, userId: friendAId, date: '2026-12-27' })
            );
            const noTokenB = await sqlstateOf(tx, () =>
                insertReservation(tx, { venueId, userId: friendAId, date: '2026-12-28' })
            );

            expect(duplicate).toBe('23505');
            expect(noTokenA).toBe('none');
            expect(noTokenB).toBe('none');
        });
    });

    it('finds a group by its token and locks the row', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId, organizerId } = await seedVenue(tx);
            const token = 'd'.repeat(32);
            const id = await insertReservation(tx, {
                venueId,
                userId: organizerId,
                groupName: 'Hola',
                token
            });

            const byToken = await reservations.findByInviteToken({ token, tx });
            const unknown = await reservations.findByInviteToken({ token: 'e'.repeat(32), tx });
            const locked = await reservations.lockReservationRow({ id, tx });

            expect(byToken?.id).toBe(id);
            expect(byToken?.groupName).toBe('Hola');
            expect(unknown).toBeNull();
            expect(locked?.id).toBe(id);
        });
    });
});

describe('venue_reservation birthday columns', () => {
    it('requires the snapshot and the benefit together with the flag (CHECK)', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId, organizerId } = await seedVenue(tx);
            const benefitId = await insertBenefit(tx, venueId);

            const flagWithoutSnapshot = await sqlstateOf(tx, () =>
                insertReservation(tx, { venueId, userId: organizerId, isBirthday: true })
            );
            const snapshotWithoutFlag = await sqlstateOf(tx, () =>
                insertReservation(tx, { venueId, userId: organizerId, snapshot: true, benefitId })
            );
            const snapshotWithoutBenefit = await sqlstateOf(tx, () =>
                insertReservation(tx, {
                    venueId,
                    userId: organizerId,
                    isBirthday: true,
                    snapshot: true
                })
            );
            const valid = await sqlstateOf(tx, () =>
                insertReservation(tx, {
                    venueId,
                    userId: organizerId,
                    isBirthday: true,
                    snapshot: true,
                    benefitId
                })
            );

            expect(flagWithoutSnapshot).toBe('23514');
            expect(snapshotWithoutFlag).toBe('23514');
            expect(snapshotWithoutBenefit).toBe('23514');
            expect(valid).toBe('none');
        });
    });

    it('refuses to delete a benefit a reservation still references (FK RESTRICT)', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId, organizerId } = await seedVenue(tx);
            const benefitId = await insertBenefit(tx, venueId);
            await insertReservation(tx, {
                venueId,
                userId: organizerId,
                isBirthday: true,
                snapshot: true,
                benefitId
            });

            const refusal = await sqlstateOf(tx, () =>
                tx.execute(sql`DELETE FROM venue_birthday_benefit WHERE id = ${benefitId}`)
            );

            expect(refusal).toBe('23503');
        });
    });
});

describe('venue_birthday_benefit constraints and model', () => {
    it('allows one benefit per venue', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId } = await seedVenue(tx);
            await insertBenefit(tx, venueId);

            const second = await sqlstateOf(tx, () => insertBenefit(tx, venueId));

            expect(second).toBe('23505');
        });
    });

    it.each([
        ['party size 1', 'min_party_size', '1', '23514'],
        ['party size 51', 'min_party_size', '51', '23514'],
        ['party size 2', 'min_party_size', '2', 'none'],
        ['party size 50', 'min_party_size', '50', 'none'],
        ['weekday 7', 'valid_weekdays', 'ARRAY[7]::smallint[]', '23514'],
        ['weekday -1', 'valid_weekdays', 'ARRAY[-1]::smallint[]', '23514'],
        ['no weekdays', 'valid_weekdays', "'{}'::smallint[]", '23514'],
        ['eight weekdays', 'valid_weekdays', 'ARRAY[0,1,2,3,4,5,6,0]::smallint[]', '23514'],
        ['weekdays 0 and 6', 'valid_weekdays', 'ARRAY[0,6]::smallint[]', 'none']
    ])('CHECK: %s -> %s', async (_label, column, value, expected) => {
        await withTestTransaction(async (tx) => {
            const { venueId } = await seedVenue(tx);

            const outcome = await sqlstateOf(tx, () =>
                tx.execute(
                    sql.raw(
                        `INSERT INTO venue_birthday_benefit (venue_id, title_i18n, description_i18n, ${column})
                         VALUES ('${venueId}', '{"es":"t","en":"","pt":""}'::jsonb, '{"es":"d","en":"","pt":""}'::jsonb, ${value})`
                    )
                )
            );

            expect(outcome).toBe(expected);
        });
    });

    it('upserts in place, revives nothing twice, deactivates and reads the active ones in one query', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId, organizerId } = await seedVenue(tx);
            const values = {
                titleI18n: TEXT,
                descriptionI18n: TEXT,
                minPartySize: 4,
                requiresId: true,
                validWeekdays: [5, 6],
                isActive: true
            };

            const created = await benefits.upsert({ venueId, values, actorId: organizerId, tx });
            const edited = await benefits.upsert({
                venueId,
                values: { ...values, minPartySize: null, validWeekdays: null },
                actorId: organizerId,
                tx
            });
            const active = await benefits.findActiveByVenueIds({ venueIds: [venueId], tx });
            const off = await benefits.deactivate({ venueId, actorId: organizerId, tx });
            const afterOff = await benefits.findActiveByVenueIds({ venueIds: [venueId], tx });
            const stillThere = await benefits.findByVenueId({ venueId, tx });

            expect(edited.id).toBe(created.id);
            expect(created.validWeekdays).toEqual([5, 6]);
            expect(edited.minPartySize).toBeNull();
            expect(edited.validWeekdays).toBeNull();
            expect(active.get(venueId)?.id).toBe(created.id);
            expect(off?.isActive).toBe(false);
            expect(afterOff.size).toBe(0);
            expect(stillThere?.isActive).toBe(false);
        });
    });
});

describe('venue_reservation_member', () => {
    async function seedGroup(tx: DrizzleClient, partySize = 6) {
        const seeded = await seedVenue(tx);
        const reservationId = await insertReservation(tx, {
            venueId: seeded.venueId,
            userId: seeded.organizerId,
            groupName: 'Despedida de Sofi',
            partySize,
            token: crypto.randomUUID().replaceAll('-', '')
        });
        return { ...seeded, reservationId };
    }

    it('keeps ONE confirmed membership per account and lets it come back after leaving', async () => {
        await withTestTransaction(async (tx) => {
            const { reservationId, friendAId } = await seedGroup(tx);
            const first = await members.create(
                { reservationId, userId: friendAId, displayName: 'Ana' },
                tx
            );

            const duplicate = await sqlstateOf(tx, () =>
                members.create({ reservationId, userId: friendAId, displayName: 'Ana' }, tx)
            );
            const left = await members.updateStatus({
                id: first.id,
                to: 'LEFT',
                now: new Date(),
                tx
            });
            const again = await sqlstateOf(tx, () =>
                members.create({ reservationId, userId: friendAId, displayName: 'Ana' }, tx)
            );

            expect(duplicate).toBe('23505');
            expect(left?.status).toBe('LEFT');
            expect(left?.leftAt).toBeInstanceOf(Date);
            expect(again).toBe('none');
        });
    });

    it('moves a membership out of CONFIRMED only once (compare-and-set)', async () => {
        await withTestTransaction(async (tx) => {
            const { reservationId, friendAId } = await seedGroup(tx);
            const member = await members.create(
                { reservationId, userId: friendAId, displayName: 'Ana' },
                tx
            );

            const first = await members.updateStatus({
                id: member.id,
                to: 'LEFT',
                now: new Date(),
                tx
            });
            const second = await members.updateStatus({
                id: member.id,
                to: 'LEFT',
                now: new Date(),
                tx
            });

            expect(first?.status).toBe('LEFT');
            expect(second).toBeNull();
        });
    });

    it('refuses a live member with no name unless it was anonymized (CHECK)', async () => {
        await withTestTransaction(async (tx) => {
            const { reservationId, friendAId } = await seedGroup(tx);

            const outcome = await sqlstateOf(tx, () =>
                members.create({ reservationId, userId: friendAId, displayName: null }, tx)
            );

            expect(outcome).toBe('23514');
        });
    });

    it('counts and finds members: one grouped query for many reservations', async () => {
        await withTestTransaction(async (tx) => {
            const a = await seedGroup(tx);
            const b = await seedGroup(tx);
            const empty = await seedGroup(tx);
            await members.create(
                { reservationId: a.reservationId, userId: a.friendAId, displayName: 'Ana' },
                tx
            );
            await members.create(
                { reservationId: a.reservationId, userId: a.friendBId, displayName: 'Beto' },
                tx
            );
            await members.create(
                { reservationId: b.reservationId, userId: b.friendAId, displayName: 'Cris' },
                tx
            );
            const leaver = await members.create(
                { reservationId: b.reservationId, userId: b.friendBId, displayName: 'Dani' },
                tx
            );
            await members.updateStatus({ id: leaver.id, to: 'LEFT', now: new Date(), tx });

            const counts = await members.countConfirmedByReservations({
                reservationIds: [a.reservationId, b.reservationId, empty.reservationId],
                tx
            });
            const single = await members.countConfirmed({ reservationId: a.reservationId, tx });
            const mine = await members.findActiveByUserAndReservation({
                reservationId: a.reservationId,
                userId: a.friendAId,
                tx
            });
            const gone = await members.findActiveByUserAndReservation({
                reservationId: b.reservationId,
                userId: b.friendBId,
                tx
            });
            const listed = await members.listConfirmedByReservation({
                reservationId: a.reservationId,
                tx
            });

            expect(counts.get(a.reservationId)).toBe(2);
            expect(counts.get(b.reservationId)).toBe(1);
            expect(counts.has(empty.reservationId)).toBe(false);
            expect(single).toBe(2);
            expect(mine?.displayName).toBe('Ana');
            expect(gone).toBeNull();
            // Both rows share the transaction's `joined_at`, so only the set is stable.
            expect(listed.map((row) => row.displayName).sort()).toEqual(['Ana', 'Beto']);
        });
    });

    it('cancels every confirmed member at once, returns them, and a second run moves none', async () => {
        await withTestTransaction(async (tx) => {
            const { reservationId, friendAId, friendBId } = await seedGroup(tx);
            await members.create({ reservationId, userId: friendAId, displayName: 'Ana' }, tx);
            const leaver = await members.create(
                { reservationId, userId: friendBId, displayName: 'Beto' },
                tx
            );
            await members.updateStatus({ id: leaver.id, to: 'LEFT', now: new Date(), tx });

            const first = await members.cancelAllConfirmed({
                reservationId,
                to: 'CANCELLED_BY_VENUE',
                now: new Date(),
                tx
            });
            const second = await members.cancelAllConfirmed({
                reservationId,
                to: 'CANCELLED_BY_VENUE',
                now: new Date(),
                tx
            });

            expect(first.map((row) => [row.userId, row.displayName, row.status])).toEqual([
                [friendAId, 'Ana', 'CANCELLED_BY_VENUE']
            ]);
            expect(second).toHaveLength(0);
        });
    });

    it('lists the memberships of an account with the group and venue facts only', async () => {
        await withTestTransaction(async (tx) => {
            const { reservationId, friendAId, venueId } = await seedGroup(tx);
            await members.create({ reservationId, userId: friendAId, displayName: 'Ana' }, tx);

            const rows = await members.listByUser({ userId: friendAId, tx });

            expect(rows).toHaveLength(1);
            expect(rows[0]).toMatchObject({
                groupName: 'Despedida de Sofi',
                reservationDate: '2026-12-26',
                status: 'CONFIRMED'
            });
            expect(rows[0]?.venueSlug).toContain('hos2277-');
            expect(Object.keys(rows[0] ?? {})).not.toContain('userId');
            expect(venueId).toBeTruthy();
        });
    });

    it('dies with its reservation (ON DELETE CASCADE)', async () => {
        await withTestTransaction(async (tx) => {
            const { reservationId, friendAId } = await seedGroup(tx);
            await members.create({ reservationId, userId: friendAId, displayName: 'Ana' }, tx);

            await tx.execute(sql`DELETE FROM venue_reservation WHERE id = ${reservationId}`);
            const left = await tx.execute(
                sql`SELECT count(*)::int AS n FROM venue_reservation_member WHERE reservation_id = ${reservationId}`
            );

            expect(left.rows[0]?.n).toBe(0);
        });
    });

    it('blanks the member display name in the same anonymization, keeps the group name, does it once', async () => {
        await withTestTransaction(async (tx) => {
            const old = await seedGroup(tx);
            const recent = await seedVenue(tx);
            const recentId = await insertReservation(tx, {
                venueId: recent.venueId,
                userId: recent.organizerId,
                groupName: 'Reciente',
                date: '2026-09-22'
            });
            await tx.execute(
                sql`UPDATE venue_reservation SET reservation_date = '2026-09-21' WHERE id = ${old.reservationId}`
            );
            await members.create(
                { reservationId: old.reservationId, userId: old.friendAId, displayName: 'Ana' },
                tx
            );
            await members.create(
                { reservationId: recentId, userId: recent.friendAId, displayName: 'Zoe' },
                tx
            );
            const now = new Date('2026-12-20T12:00:00Z');

            const first = await reservations.anonymizeOverdue({
                cutoffDate: '2026-09-21',
                now,
                tx
            });
            const second = await reservations.anonymizeOverdue({
                cutoffDate: '2026-09-21',
                now,
                tx
            });

            const rows = await tx.execute(
                sql`SELECT reservation_id, display_name, anonymized_at FROM venue_reservation_member`
            );
            const byReservation = new Map(
                rows.rows.map((row) => [String(row.reservation_id), row])
            );
            const group = await tx.execute(
                sql`SELECT group_name FROM venue_reservation WHERE id = ${old.reservationId}`
            );
            expect(first).toBe(1);
            expect(second).toBe(0);
            expect(byReservation.get(old.reservationId)?.display_name).toBeNull();
            expect(byReservation.get(old.reservationId)?.anonymized_at).not.toBeNull();
            expect(byReservation.get(recentId)?.display_name).toBe('Zoe');
            expect(byReservation.get(recentId)?.anonymized_at).toBeNull();
            expect(group.rows[0]?.group_name).toBe('Despedida de Sofi');
        });
    });
});
