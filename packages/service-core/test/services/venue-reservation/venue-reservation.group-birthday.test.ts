/**
 * VenueReservationService, group (HOS-2277) and birthday (HOS-2278) parts, against
 * in-memory models: the request gates and the ENTITLEMENT matrix of every entry
 * point, the invite token, the cancel cascade, the projections and their privacy.
 */
import {
    VenueReservationStatusEnum as S,
    ServiceErrorCode,
    VenueReservationMemberStatusEnum
} from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    benefitRow,
    type Harness,
    makeHarness,
    no,
    ORGANIZER_ID,
    organizer,
    owner,
    person,
    requestBody,
    SATURDAY,
    stranger,
    TUESDAY,
    userId,
    VENUE_ID,
    yes
} from './group-harness';

vi.mock('../../../src/services/listing/listing-revalidation', () => ({
    scheduleListingMediaRevalidation: vi.fn(async () => undefined)
}));

let h: Harness;

beforeEach(() => {
    h = makeHarness();
});

const ask = (over: Record<string, unknown>, group: () => Promise<boolean> = yes) =>
    h.reservationService().request({
        actor: organizer,
        input: requestBody(over),
        isOwnerEntitled: yes,
        isOwnerGroupEntitled: group
    });

const addMember = (reservationId: string, n: number, name = `Amigo ${n}`) =>
    h.members.create({
        reservationId,
        userId: userId(n),
        displayName: name,
        status: VenueReservationMemberStatusEnum.CONFIRMED,
        joinedAt: new Date()
    });

describe('request as a group: entitlement matrix and rules', () => {
    it('refuses a group when the owner lacks the group key: 409 RESERVATIONS_DISABLED, nothing held', async () => {
        const result = await ask({ groupName: 'Despedida de Sofi' }, no);

        expect(result.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(result.error?.reason).toBe('RESERVATIONS_DISABLED');
        expect(h.reservations.rows.size).toBe(0);
    });

    it('refuses a group without the key even when the venue switched allowsGroups on', async () => {
        h.setSetting({ allowsGroups: true });
        const result = await ask({ groupName: 'Despedida de Sofi' }, no);
        expect(result.error?.reason).toBe('RESERVATIONS_DISABLED');
    });

    it('never reveals the plan: a missing key answers the same as a paused venue', async () => {
        const missingKey = await ask({ groupName: 'Despedida de Sofi' }, no);
        h.setSetting({ isEnabled: false });
        const paused = await ask({ groupName: 'Despedida de Sofi' }, yes);
        expect(missingKey.error).toEqual({ ...paused.error, message: missingKey.error?.message });
    });

    it('does not ask the group entitlement for an ordinary booking', async () => {
        const group = vi.fn(async () => false);
        const result = await ask({}, group);
        expect(result.error).toBeUndefined();
        expect(group).not.toHaveBeenCalled();
    });

    it('refuses with GROUPS_NOT_ALLOWED (400) when the venue does not accept groups', async () => {
        h.setSetting({ allowsGroups: false });
        const result = await ask({ groupName: 'Despedida de Sofi' });
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(result.error?.reason).toBe('GROUPS_NOT_ALLOWED');
    });

    it('refuses a group of one person (400)', async () => {
        const result = await ask({ groupName: 'Despedida de Sofi', partySize: 1 });
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(h.reservations.rows.size).toBe(0);
    });

    it('rejects a group name with a link or under 3 characters (400)', async () => {
        for (const groupName of ['https://x.co/promo', 'ab']) {
            const result = await ask({ groupName });
            expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        }
    });

    it('stores the group name, holds its people and issues NO token before CONFIRMED', async () => {
        const result = await ask({ groupName: '  Despedida de Sofi ', partySize: 6 });

        expect(result.error).toBeUndefined();
        const row = result.data!.reservation;
        expect(row.groupName).toBe('Despedida de Sofi');
        expect(row.status).toBe(S.REQUESTED);
        expect(row.groupInviteToken).toBeNull();
        expect(result.data!.guestView.group).toEqual({
            name: 'Despedida de Sofi',
            inviteToken: null,
            linkClosed: false,
            members: []
        });
        expect(
            await h.reservations.sumHeldPeople({ venueId: VENUE_ID, reservationDate: SATURDAY })
        ).toBe(6);
    });
});

describe('request as a birthday: entitlement matrix and rules', () => {
    beforeEach(() => {
        h.benefits.rows.set(VENUE_ID, benefitRow());
    });

    it('refuses a birthday when the owner lacks the group key: 409 RESERVATIONS_DISABLED', async () => {
        const result = await ask({ isBirthday: true }, no);
        expect(result.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(result.error?.reason).toBe('RESERVATIONS_DISABLED');
        expect(h.reservations.rows.size).toBe(0);
    });

    it('does not consult the key for isBirthday: false', async () => {
        const group = vi.fn(async () => false);
        const result = await ask({ isBirthday: false }, group);
        expect(result.error).toBeUndefined();
        expect(group).not.toHaveBeenCalled();
    });

    it('refuses BIRTHDAY_NOT_AVAILABLE when the venue has no benefit or an inactive one', async () => {
        h.benefits.rows.clear();
        expect((await ask({ isBirthday: true })).error?.reason).toBe('BIRTHDAY_NOT_AVAILABLE');
        h.benefits.rows.set(VENUE_ID, benefitRow({ isActive: false }));
        const inactive = await ask({ isBirthday: true });
        expect(inactive.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(inactive.error?.reason).toBe('BIRTHDAY_NOT_AVAILABLE');
    });

    it('refuses BIRTHDAY_MIN_PARTY below the minimum', async () => {
        h.benefits.rows.set(VENUE_ID, benefitRow({ minPartySize: 6 }));
        const result = await ask({ isBirthday: true, partySize: 4 });
        expect(result.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(result.error?.reason).toBe('BIRTHDAY_MIN_PARTY');
    });

    it('refuses BIRTHDAY_DAY_NOT_VALID on a Tuesday when only Friday and Saturday count', async () => {
        h.benefits.rows.set(VENUE_ID, benefitRow({ validWeekdays: [5, 6] }));
        const tuesday = await ask({ isBirthday: true, date: TUESDAY });
        expect(tuesday.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(tuesday.error?.reason).toBe('BIRTHDAY_DAY_NOT_VALID');
        expect((await ask({ isBirthday: true, date: SATURDAY })).error).toBeUndefined();
    });

    it('stores the flag, the benefit id and a snapshot, and nothing personal', async () => {
        const result = await ask({ isBirthday: true });

        expect(result.error).toBeUndefined();
        const row = result.data!.reservation;
        expect(row.isBirthday).toBe(true);
        expect(row.birthdayBenefitId).toBe('99999999-9999-4999-8999-999999999999');
        expect(row.birthdayBenefitSnapshot?.titleI18n.es).toBe('Postre gratis');
        const keys = Object.keys(row);
        expect(keys.filter((k) => /dni|birth(date|day)?$/i.test(k) && k !== 'isBirthday')).toEqual(
            []
        );
    });

    it('rejects a body that tries to send a DNI or a date of birth (strict, 400)', async () => {
        for (const extra of [{ dni: '30111222' }, { birthDate: '1990-05-05' }]) {
            const result = await ask({ isBirthday: true, ...extra });
            expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        }
    });

    it('keeps the snapshot when the venue edits the benefit afterwards', async () => {
        const result = await ask({ isBirthday: true });
        h.benefits.rows.set(
            VENUE_ID,
            benefitRow({ titleI18n: { es: 'Otro premio', en: '', pt: '' }, requiresId: true })
        );

        const day = await h.reservationService().listForDay({
            actor: owner,
            venueId: VENUE_ID,
            query: { date: SATURDAY }
        });

        const view = day.data!.items.find((i) => i.id === result.data!.reservation.id)!;
        expect(view.birthday?.titleI18n.es).toBe('Postre gratis');
        expect(view.birthday?.requiresId).toBe(false);
        expect(view.isBirthday).toBe(true);
    });

    it('a birthday can also be a group', async () => {
        const result = await ask({ isBirthday: true, groupName: 'Cumple de Lu', partySize: 10 });
        expect(result.error).toBeUndefined();
        expect(result.data!.reservation).toMatchObject({
            groupName: 'Cumple de Lu',
            isBirthday: true
        });
    });

    it('a group asked as a birthday still needs the key for BOTH parts (one check, fail closed)', async () => {
        const result = await ask({ isBirthday: true, groupName: 'Cumple de Lu' }, no);
        expect(result.error?.reason).toBe('RESERVATIONS_DISABLED');
    });
});

describe('configureCapacity: allowsGroups entitlement', () => {
    const configure = (
        input: Record<string, unknown>,
        isOwnerGroupEntitled?: () => Promise<boolean>,
        actor = owner
    ) =>
        h.reservationService().configureCapacity({
            actor,
            venueId: VENUE_ID,
            input: { totalCapacity: 50, ...input },
            isOwnerGroupEntitled
        });

    beforeEach(() => {
        h.settings.clear();
    });

    it('refuses allowsGroups: true without the key (403 ENTITLEMENT_REQUIRED) and stores nothing', async () => {
        const result = await configure({ allowsGroups: true }, no);
        expect(result.error?.code).toBe(ServiceErrorCode.ENTITLEMENT_REQUIRED);
        expect(h.settings.size).toBe(0);
    });

    it('fails closed when no entitlement callback is supplied', async () => {
        const result = await configure({ allowsGroups: true });
        expect(result.error?.code).toBe(ServiceErrorCode.ENTITLEMENT_REQUIRED);
    });

    it('turns it on with the key', async () => {
        const result = await configure({ allowsGroups: true }, yes);
        expect(result.data?.allowsGroups).toBe(true);
        expect(h.settings.get(VENUE_ID)?.allowsGroups).toBe(true);
    });

    it('turning it off never asks the plan, even from a lapsed one', async () => {
        await configure({ allowsGroups: true }, yes);
        const group = vi.fn(async () => false);
        const result = await configure({ allowsGroups: false }, group);
        expect(result.data?.allowsGroups).toBe(false);
        expect(group).not.toHaveBeenCalled();
    });

    it('leaving allowsGroups out keeps the stored value and never asks the plan', async () => {
        await configure({ allowsGroups: true }, yes);
        const group = vi.fn(async () => false);
        const result = await configure({ totalCapacity: 80 }, group);
        expect(result.data).toMatchObject({ totalCapacity: 80, allowsGroups: true });
        expect(group).not.toHaveBeenCalled();
    });

    it('an actor who does not own the venue gets 404 before the plan is read', async () => {
        const group = vi.fn(async () => true);
        const result = await configure({ allowsGroups: true }, group, stranger);
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(group).not.toHaveBeenCalled();
    });

    it('reads allowsGroups back in getSettings', async () => {
        await configure({ allowsGroups: true }, yes);
        const result = await h
            .reservationService()
            .getSettings({ actor: owner, venueId: VENUE_ID });
        expect(result.data?.allowsGroups).toBe(true);
    });
});

describe('ACCEPT issues the invite token; cancel cascades to the members', () => {
    const request = async (over: Record<string, unknown> = {}) => {
        const result = await ask({ groupName: 'Despedida de Sofi', partySize: 6, ...over });
        return result.data!.reservation;
    };
    const accept = (reservationId: string) =>
        h.reservationService().accept({ actor: owner, venueId: VENUE_ID, reservationId });

    it('issues a 32-hex token on ACCEPT of a group, and only then', async () => {
        const row = await request();
        expect(row.groupInviteToken).toBeNull();

        const accepted = await accept(row.id);

        expect(accepted.data!.reservation.groupInviteToken).toMatch(/^[0-9a-f]{32}$/);
        expect(accepted.data!.reservation.status).toBe(S.CONFIRMED);
    });

    it('does not issue a token for an ordinary reservation', async () => {
        const row = (await ask({})).data!.reservation;
        const accepted = await accept(row.id);
        expect(accepted.data!.reservation.groupInviteToken).toBeNull();
    });

    it('does not issue a token on REJECT', async () => {
        const row = await request();
        const rejected = await h
            .reservationService()
            .reject({ actor: owner, venueId: VENUE_ID, reservationId: row.id });
        expect(rejected.data!.reservation.groupInviteToken).toBeNull();
    });

    it('the venue cancelling moves every CONFIRMED member to CANCELLED_BY_VENUE and reports them', async () => {
        const row = await request();
        await accept(row.id);
        await addMember(row.id, 1, 'Ana');
        await addMember(row.id, 2, 'Beto');
        const left = await addMember(row.id, 3, 'Carla');
        await h.members.updateStatus({
            id: left.id,
            to: VenueReservationMemberStatusEnum.LEFT,
            now: new Date()
        });

        const result = await h
            .reservationService()
            .cancelByVenue({ actor: owner, venueId: VENUE_ID, reservationId: row.id });

        expect(result.data!.affectedMembers.map((m) => m.userId).sort()).toEqual([
            userId(1),
            userId(2)
        ]);
        expect(result.data!.affectedMembers.map((m) => m.displayName).sort()).toEqual([
            'Ana',
            'Beto'
        ]);
        const statuses = [...h.members.rows.values()].map((m) => m.status).sort();
        expect(statuses).toEqual(['CANCELLED_BY_VENUE', 'CANCELLED_BY_VENUE', 'LEFT']);
    });

    it('the organizer cancelling moves them to CANCELLED_BY_ORGANIZER', async () => {
        const row = await request();
        await accept(row.id);
        await addMember(row.id, 1, 'Ana');

        const result = await h
            .reservationService()
            .cancelByGuest({ actor: organizer, reservationId: row.id });

        expect(result.data!.affectedMembers).toEqual([{ userId: userId(1), displayName: 'Ana' }]);
        expect([...h.members.rows.values()][0]?.status).toBe('CANCELLED_BY_ORGANIZER');
        expect(result.data!.guestView.group?.inviteToken).toBeNull();
    });

    it('cancelling still works after the plan lapsed (no entitlement is read)', async () => {
        const row = await request();
        await accept(row.id);
        h.setSetting({ allowsGroups: false });

        const result = await h
            .reservationService()
            .cancelByGuest({ actor: organizer, reservationId: row.id });

        expect(result.error).toBeUndefined();
    });

    it('an ordinary reservation has no affected members', async () => {
        const row = (await ask({})).data!.reservation;
        const result = await h
            .reservationService()
            .cancelByGuest({ actor: organizer, reservationId: row.id });
        expect(result.data!.affectedMembers).toEqual([]);
    });
});

describe('views: counts, and nothing that identifies a member', () => {
    it('the panel shows "confirmed of size" counting the organizer, with ONE grouped query', async () => {
        const group = await h.seedGroup({ partySize: 12 });
        await h.seedGroup({
            partySize: 4,
            groupInviteToken: 'b'.repeat(32),
            groupName: 'Otro grupo'
        });
        await h.reservations.create({
            venueId: VENUE_ID,
            userId: ORGANIZER_ID,
            kind: 'TABLE',
            reservationDate: SATURDAY,
            reservationTime: '20:00:00',
            partySize: 2,
            status: S.CONFIRMED,
            shortCode: 'PLAIN001',
            requestedAt: new Date(),
            expiresAt: new Date()
        } as never);
        for (const n of [1, 2, 3, 4, 5, 6]) await addMember(group.id, n);
        h.members.groupedQueries = 0;

        const day = await h.reservationService().listForDay({
            actor: owner,
            venueId: VENUE_ID,
            query: { date: SATURDAY }
        });

        expect(h.members.groupedQueries).toBe(1);
        const view = day.data!.items.find((i) => i.id === group.id)!;
        expect(view.group).toEqual({ name: 'Despedida de Sofi', confirmed: 7, size: 12 });
        expect(day.data!.items.filter((i) => i.group === null)).toHaveLength(1);
    });

    it('the panel never carries a member id, name or email', async () => {
        const group = await h.seedGroup();
        await addMember(group.id, 1, 'Ana Secreta');

        const day = await h.reservationService().listForDay({
            actor: owner,
            venueId: VENUE_ID,
            query: { date: SATURDAY }
        });

        const json = JSON.stringify(day.data);
        expect(json).not.toContain('Ana Secreta');
        expect(json).not.toContain(userId(1));
        expect(json).not.toContain('@');
        expect(json).not.toContain('a'.repeat(32)); // not even the invite token
    });

    it('the organizer sees display names and the token while CONFIRMED and open', async () => {
        const group = await h.seedGroup();
        await addMember(group.id, 1, 'Ana');

        const list = await h.reservationService().listForGuest({ actor: organizer });

        const view = list.data!.items.find((i) => i.id === group.id)!;
        expect(view.group).toEqual({
            name: 'Despedida de Sofi',
            inviteToken: 'a'.repeat(32),
            linkClosed: false,
            members: [{ displayName: 'Ana' }]
        });
        expect(JSON.stringify(view)).not.toContain(userId(1));
    });

    it('hides the token once the link is closed or the reservation is no longer CONFIRMED', async () => {
        const closed = await h.seedGroup({ groupInviteClosedAt: new Date() });
        const cancelled = await h.seedGroup({
            status: S.CANCELLED_BY_VENUE,
            groupInviteToken: 'c'.repeat(32)
        });

        const list = await h.reservationService().listForGuest({ actor: person(ORGANIZER_ID) });

        const byId = new Map(list.data!.items.map((i) => [i.id, i]));
        expect(byId.get(closed.id)?.group).toMatchObject({ inviteToken: null, linkClosed: true });
        expect(byId.get(cancelled.id)?.group?.inviteToken).toBeNull();
    });

    it('listForGuest loads the members of every group with ONE grouped query', async () => {
        await h.seedGroup();
        await h.seedGroup({ groupInviteToken: 'd'.repeat(32) });
        h.members.groupedQueries = 0;

        await h.reservationService().listForGuest({ actor: organizer });

        expect(h.members.groupedQueries).toBe(1);
    });
});
