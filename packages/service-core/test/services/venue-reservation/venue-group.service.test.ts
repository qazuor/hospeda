/**
 * VenueGroupService (HOS-2277) against in-memory models: the invite read, join,
 * leave, close link and my memberships. Covers the 404 uniformity, GROUP_FULL and
 * ALREADY_MEMBER, the lapsed-plan rule (nothing here reads the plan) and the join
 * concurrency (the count is read AFTER the row lock).
 */
import {
    VenueReservationStatusEnum as S,
    ServiceErrorCode,
    VenueReservationMemberStatusEnum
} from '@repo/schemas';
import { beforeEach, describe, expect, it } from 'vitest';
import {
    type Harness,
    makeHarness,
    NOW,
    ORGANIZER_ID,
    organizer,
    person,
    SATURDAY,
    userId
} from './group-harness';

const TOKEN = 'a'.repeat(32);
let h: Harness;

beforeEach(() => {
    h = makeHarness();
});

const join = (n: number, token = TOKEN, name?: string) =>
    h.groupService().join({ actor: person(userId(n), name ?? `Amigo ${n}`), token });

describe('getInvite', () => {
    it('shows the group, the venue, the date, the time and whether it is full: nothing else', async () => {
        await h.seedGroup();

        const result = await h.groupService().getInvite({ token: TOKEN });

        expect(result.data).toEqual({
            groupName: 'Despedida de Sofi',
            venueName: 'Parrilla Don José',
            date: SATURDAY,
            time: '21:00',
            full: false
        });
    });

    it('reports full when every seat is taken, without a count', async () => {
        const group = await h.seedGroup({ partySize: 3 });
        for (const n of [1, 2]) {
            await h.members.create({
                reservationId: group.id,
                userId: userId(n),
                status: VenueReservationMemberStatusEnum.CONFIRMED
            });
        }
        const result = await h.groupService().getInvite({ token: TOKEN });
        expect(result.data?.full).toBe(true);
        expect(JSON.stringify(result.data)).not.toContain(userId(1));
    });

    it('says a link the organizer closed is closed (410 GROUP_CLOSED), and nothing else is (HOS-3194)', async () => {
        await h.seedGroup({ groupInviteToken: '1'.repeat(32), groupInviteClosedAt: NOW });
        await h.seedGroup({ groupInviteToken: '2'.repeat(32), deletedAt: new Date() });

        const closed = await h.groupService().getInvite({ token: '1'.repeat(32) });
        const deleted = await h.groupService().getInvite({ token: '2'.repeat(32) });
        const unknown = await h.groupService().getInvite({ token: 'f'.repeat(32) });

        expect(closed.error?.code).toBe(ServiceErrorCode.GONE);
        expect(closed.error?.reason).toBe('GROUP_CLOSED');
        expect(closed.data).toBeUndefined();
        expect(deleted.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(unknown.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('answers the SAME 404 for unknown, malformed, not CONFIRMED, past and deleted-venue tokens', async () => {
        await h.seedGroup({ groupInviteToken: '2'.repeat(32), status: S.REQUESTED });
        await h.seedGroup({ groupInviteToken: '3'.repeat(32), status: S.CANCELLED_BY_VENUE });
        await h.seedGroup({ groupInviteToken: '4'.repeat(32), reservationDate: '2026-12-19' });
        await h.seedGroup({ groupInviteToken: '5'.repeat(32), deletedAt: new Date() });
        const tokens = [
            'f'.repeat(32),
            'short',
            '2'.repeat(32),
            '3'.repeat(32),
            '4'.repeat(32),
            '5'.repeat(32)
        ];

        const answers = await Promise.all(
            tokens.map((token) => h.groupService().getInvite({ token }))
        );

        for (const answer of answers) {
            expect(answer.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
            expect(answer.error).toEqual(answers[0]?.error);
        }
    });

    it('serves a reservation whose date is today', async () => {
        await h.seedGroup({ reservationDate: '2026-12-20' });
        expect((await h.groupService().getInvite({ token: TOKEN })).error).toBeUndefined();
    });

    it('is 404 when the venue is gone', async () => {
        await h.seedGroup();
        h.venue.deleted = true;
        const result = await h.groupService().getInvite({ token: TOKEN });
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });
});

describe('join', () => {
    it('adds the member with a copy of the profile name and returns only their own row', async () => {
        const group = await h.seedGroup();

        const result = await join(1, TOKEN, '  Ana  ');

        expect(result.error).toBeUndefined();
        expect(result.data!.membership).toMatchObject({
            groupName: 'Despedida de Sofi',
            venueName: 'Parrilla Don José',
            date: SATURDAY,
            time: '21:00',
            status: VenueReservationMemberStatusEnum.CONFIRMED
        });
        expect(result.data!.organizerId).toBe(ORGANIZER_ID);
        expect(result.data!.memberName).toBe('Ana');
        const stored = [...h.members.rows.values()];
        expect(stored).toHaveLength(1);
        expect(stored[0]).toMatchObject({ reservationId: group.id, displayName: 'Ana' });
        expect(Object.keys(result.data!.membership).sort()).toEqual([
            'date',
            'groupName',
            'id',
            'status',
            'time',
            'venueName',
            'venueSlug'
        ]);
    });

    it('needs a verified email', async () => {
        await h.seedGroup();
        const result = await h
            .groupService()
            .join({ actor: { ...person(userId(1)), emailVerified: false }, token: TOKEN });
        expect(result.error?.code).toBe(ServiceErrorCode.EMAIL_NOT_VERIFIED);
        expect(h.members.rows.size).toBe(0);
    });

    it('refuses ALREADY_MEMBER the second time (409)', async () => {
        await h.seedGroup();
        await join(1);

        const again = await join(1);

        expect(again.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(again.error?.reason).toBe('ALREADY_MEMBER');
        expect(h.members.rows.size).toBe(1);
    });

    it('refuses ALREADY_MEMBER for the organizer', async () => {
        await h.seedGroup();
        const result = await h.groupService().join({ actor: organizer, token: TOKEN });
        expect(result.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(result.error?.reason).toBe('ALREADY_MEMBER');
    });

    it('refuses GROUP_FULL (409) with a party of 3 and 2 members', async () => {
        await h.seedGroup({ partySize: 3 });
        await join(1);
        await join(2);

        const third = await join(3);

        expect(third.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(third.error?.reason).toBe('GROUP_FULL');
        expect(h.members.rows.size).toBe(2);
    });

    it('answers 404 for a closed link, a not CONFIRMED group, a past date and an unknown token', async () => {
        await h.seedGroup({ groupInviteToken: '1'.repeat(32), groupInviteClosedAt: NOW });
        await h.seedGroup({ groupInviteToken: '2'.repeat(32), status: S.CANCELLED_BY_GUEST });
        await h.seedGroup({ groupInviteToken: '3'.repeat(32), reservationDate: '2026-12-19' });

        for (const token of [
            '1'.repeat(32),
            '2'.repeat(32),
            '3'.repeat(32),
            'f'.repeat(32),
            'nope'
        ]) {
            const result = await join(1, token);
            expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        }
        expect(h.members.rows.size).toBe(0);
    });

    it('still works after a plan downgrade: nothing here reads the plan', async () => {
        // Arrange: the venue lost groups (switch off, reservations paused).
        await h.seedGroup();
        h.setSetting({ allowsGroups: false, isEnabled: false });

        // Act
        const result = await join(1);

        // Assert
        expect(result.error).toBeUndefined();
        expect(h.members.rows.size).toBe(1);
    });

    it('lets someone who left join again', async () => {
        await h.seedGroup();
        const first = await join(1);
        await h
            .groupService()
            .leave({ actor: person(userId(1)), membershipId: first.data!.membership.id });

        const again = await join(1);

        expect(again.error).toBeUndefined();
    });
});

describe('join concurrency (AC-6, unit level)', () => {
    it('20 simultaneous joins to a group of 6 leave exactly 5 members', async () => {
        // Arrange
        await h.seedGroup({ partySize: 6 });

        // Act
        const results = await Promise.all(Array.from({ length: 20 }, (_, i) => join(i + 1)));

        // Assert: the count is read after the row lock, so nobody oversells.
        expect(results.filter((r) => !r.error)).toHaveLength(5);
        expect(results.filter((r) => r.error?.reason === 'GROUP_FULL')).toHaveLength(15);
        expect(h.members.rows.size).toBe(5);
    });

    it('the same account racing itself joins once', async () => {
        await h.seedGroup({ partySize: 6 });
        const results = await Promise.all(Array.from({ length: 5 }, () => join(1)));
        expect(results.filter((r) => !r.error)).toHaveLength(1);
        expect(results.filter((r) => r.error?.reason === 'ALREADY_MEMBER')).toHaveLength(4);
    });
});

describe('leave', () => {
    it('leaves a group and frees the seat', async () => {
        await h.seedGroup({ partySize: 3 });
        const first = await join(1);
        await join(2);

        const result = await h
            .groupService()
            .leave({ actor: person(userId(1)), membershipId: first.data!.membership.id });

        expect(result.data?.status).toBe('LEFT');
        expect((await join(3)).error).toBeUndefined();
    });

    it('answers 404 for a foreign, unknown or already-left membership', async () => {
        await h.seedGroup();
        const mine = await join(1);
        const id = mine.data!.membership.id;

        const foreign = await h
            .groupService()
            .leave({ actor: person(userId(2)), membershipId: id });
        const unknown = await h.groupService().leave({
            actor: person(userId(1)),
            membershipId: 'ffffffff-ffff-4fff-8fff-ffffffffffff'
        });
        await h.groupService().leave({ actor: person(userId(1)), membershipId: id });
        const twice = await h.groupService().leave({ actor: person(userId(1)), membershipId: id });

        for (const r of [foreign, unknown, twice]) {
            expect(r.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        }
        expect(h.members.rows.get(id)?.status).toBe('LEFT');
    });

    it('refuses TOO_LATE_TO_CANCEL within 2 hours of the arrival', async () => {
        // 13:30 Buenos Aires today is 1.5 hours after NOW (12:00 BA).
        await h.seedGroup({ reservationDate: '2026-12-20', reservationTime: '13:30:00' });
        const joined = await join(1);

        const result = await h
            .groupService()
            .leave({ actor: person(userId(1)), membershipId: joined.data!.membership.id });

        expect(result.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(result.error?.reason).toBe('TOO_LATE_TO_CANCEL');
    });

    it('still works after a plan downgrade', async () => {
        await h.seedGroup();
        const joined = await join(1);
        h.setSetting({ allowsGroups: false, isEnabled: false });

        const result = await h
            .groupService()
            .leave({ actor: person(userId(1)), membershipId: joined.data!.membership.id });

        expect(result.error).toBeUndefined();
    });
});

describe('closeLink', () => {
    const close = (actor = organizer, reservationId = '') =>
        h.groupService().closeLink({ actor, reservationId });

    it('closes the link: the invite then answers 410, the join 404, and members are untouched', async () => {
        const group = await h.seedGroup();
        const joined = await join(1);

        const result = await close(organizer, group.id);

        expect(result.error).toBeUndefined();
        expect(h.reservations.rows.get(group.id)?.groupInviteClosedAt).toEqual(NOW);
        expect((await h.groupService().getInvite({ token: TOKEN })).error?.code).toBe(
            ServiceErrorCode.GONE
        );
        expect((await join(2)).error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(h.members.rows.get(joined.data!.membership.id)?.status).toBe('CONFIRMED');
    });

    it('is idempotent and keeps the first instant', async () => {
        const group = await h.seedGroup();
        await close(organizer, group.id);
        const later = new Date('2026-12-21T10:00:00Z');

        const again = await h
            .groupService(later)
            .closeLink({ actor: organizer, reservationId: group.id });

        expect(again.data?.closedAt).toEqual(NOW);
    });

    it('answers 404 to anyone but the organizer, and for ordinary or unlinked reservations', async () => {
        const group = await h.seedGroup();
        const ordinary = await h.reservations.create({
            venueId: group.venueId,
            userId: ORGANIZER_ID,
            partySize: 4,
            status: S.CONFIRMED
        } as never);
        const requested = await h.seedGroup({ status: S.REQUESTED, groupInviteToken: null });

        const results = await Promise.all([
            close(person(userId(9)), group.id),
            close(organizer, ordinary.id),
            close(organizer, requested.id),
            close(organizer, 'ffffffff-ffff-4fff-8fff-ffffffffffff')
        ]);

        for (const r of results) expect(r.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(h.reservations.rows.get(group.id)?.groupInviteClosedAt).toBeNull();
    });

    it('still works after a plan downgrade', async () => {
        const group = await h.seedGroup();
        h.setSetting({ allowsGroups: false, isEnabled: false });
        expect((await close(organizer, group.id)).error).toBeUndefined();
    });
});

describe('listMyMemberships', () => {
    it("returns only the caller's own memberships with the allowed fields", async () => {
        await h.seedGroup();
        await join(1);
        await join(2);

        const result = await h.groupService().listMyMemberships({ actor: person(userId(1)) });

        expect(result.data!.items).toHaveLength(1);
        expect(Object.keys(result.data!.items[0] as object).sort()).toEqual([
            'date',
            'groupName',
            'id',
            'status',
            'time',
            'venueName',
            'venueSlug'
        ]);
        const json = JSON.stringify(result.data);
        expect(json).not.toContain(userId(2));
        expect(json).not.toContain(ORGANIZER_ID);
        expect(json).not.toContain('+54');
    });

    it('is empty for someone who joined nothing', async () => {
        const result = await h.groupService().listMyMemberships({ actor: person(userId(5)) });
        expect(result.data?.items).toEqual([]);
    });
});
