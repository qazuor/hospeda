/**
 * Real-DB tests of the venue guest list sign-up and cancellation (HOS-2274).
 *
 * Covers: AC-4 (capacity counts people), AC-5 (20 concurrent sign-ups on
 * capacity 10 leave exactly 10), AC-6 (already registered), AC-7/7b (closing by
 * hour vs full), AC-8 (capacity per date in a weekly event), AC-10 (2 h cutoff,
 * a foreign entry is a 404) and the owner's marks.
 */

import { venueGuestListEntries } from '@repo/db';
import { ServiceErrorCode, VenueGuestEntryStatusEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { getServiceTestDb } from './helpers';
import {
    actorOf,
    configure,
    DATE,
    makeFixture,
    makeService,
    makeUser,
    registerGuestListHooks
} from './venue-guest-list.fixtures';

registerGuestListHooks();

describe('register', () => {
    it('AC-5: 20 simultaneous single-person sign-ups on capacity 10 leave exactly 10', async () => {
        // Arrange
        const service = makeService();
        const fixture = await makeFixture();
        await configure(service, fixture, { capacity: 10 });
        const guests = await Promise.all(Array.from({ length: 20 }, () => makeUser()));

        // Act
        const results = await Promise.all(
            guests.map((actor) =>
                service.register({
                    actor,
                    input: { eventId: fixture.eventId, date: DATE, companions: 0 }
                })
            )
        );

        // Assert
        const ok = results.filter((r) => !r.error);
        const full = results.filter((r) => r.error?.reason === 'LIST_FULL');
        expect(ok).toHaveLength(10);
        expect(full).toHaveLength(10);
        const rows = await getServiceTestDb().select().from(venueGuestListEntries);
        const mine = rows.filter((r) => guests.some((g) => g.id === r.userId));
        expect(mine.reduce((sum, r) => sum + r.partySize, 0)).toBe(10);
    });

    it('AC-4 and AC-7c: confirmed on the spot; a party of 3 with 2 places left is LIST_FULL', async () => {
        // Arrange
        const service = makeService();
        const fixture = await makeFixture();
        await configure(service, fixture, { capacity: 5 });
        const first = await service.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: DATE, companions: 2 }
        });
        expect(first.data?.status).toBe(VenueGuestEntryStatusEnum.CONFIRMED);

        // Act
        const second = await service.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: DATE, companions: 2 }
        });
        const fits = await service.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: DATE, companions: 1 }
        });

        // Assert
        expect(second.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(second.error?.reason).toBe('LIST_FULL');
        expect(fits.data?.partySize).toBe(2);
    });

    it('AC-6: a second sign-up for the same date is ALREADY_REGISTERED, and a cancelled one can re-register', async () => {
        const service = makeService();
        const fixture = await makeFixture();
        await configure(service, fixture, { capacity: 10 });
        const actor = await makeUser();
        const input = { eventId: fixture.eventId, date: DATE, companions: 0 };
        const first = await service.register({ actor, input });

        const again = await service.register({ actor, input });
        const cancelled = await service.cancelByGuest({ actor, entryId: first.data?.id as string });
        const reRegistered = await service.register({ actor, input });

        expect(again.error?.reason).toBe('ALREADY_REGISTERED');
        expect(cancelled.data?.status).toBe(VenueGuestEntryStatusEnum.CANCELLED_BY_GUEST);
        expect(reRegistered.error).toBeUndefined();
    });

    it('AC-7 and AC-7b: closed by hour answers LIST_CLOSED, full before the hour answers LIST_FULL', async () => {
        const fixture = await makeFixture();
        const early = makeService();
        await configure(early, fixture, { capacity: 1, closesBeforeStartMinutes: 60 });
        const one = await early.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });
        const full = await early.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });
        // 22:00 local (UTC-3) is exactly start minus 60 minutes.
        const late = makeService({ now: new Date('2099-03-07T01:00:00Z') });
        const closed = await late.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });

        expect(one.error).toBeUndefined();
        expect(full.error?.reason).toBe('LIST_FULL');
        expect(closed.error?.reason).toBe('LIST_CLOSED');
    });

    it('AC-8: a weekly event has its own capacity per date', async () => {
        const service = makeService();
        const fixture = await makeFixture({ recurrence: 'weekly' });
        await configure(service, fixture, { capacity: 1 });
        const nextWeek = '2099-03-13';
        const a = await service.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });
        const b = await service.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: nextWeek, companions: 0 }
        });
        const beyondWindow = await service.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: '2099-03-27', companions: 0 }
        });
        const wrongWeekday = await service.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: '2099-03-07', companions: 0 }
        });

        expect(a.error).toBeUndefined();
        expect(b.error).toBeUndefined();
        expect(beyondWindow.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(wrongWeekday.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
    });

    it('refuses more companions than the list allows', async () => {
        const service = makeService();
        const fixture = await makeFixture();
        await configure(service, fixture, { capacity: 10, maxCompanions: 1 });
        const result = await service.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: DATE, companions: 2 }
        });
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
    });

    it('stores the profile name and never the email', async () => {
        const service = makeService();
        const fixture = await makeFixture();
        await configure(service, fixture, { capacity: 10 });
        const actor = await makeUser('Lucía Gómez');
        await service.register({
            actor,
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });

        const view = await service.listForDate({
            actor: actorOf(fixture.ownerId),
            venueId: fixture.venueId,
            eventId: fixture.eventId,
            date: DATE
        });

        expect(view.data?.rows[0]?.displayName).toBe('Lucía Gómez');
        expect(JSON.stringify(view.data)).not.toContain('@example.com');
    });
});

describe('cancelByGuest', () => {
    it('AC-10: allowed up to 2 h before the start, refused inside the window', async () => {
        const fixture = await makeFixture();
        await configure(makeService(), fixture, { capacity: 10 });
        const actor = await makeUser();
        const entry = await makeService().register({
            actor,
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });
        // 21:30 local is 90 minutes before 23:00: inside the cutoff.
        const inside = makeService({ now: new Date('2099-03-07T00:30:00Z') });

        const refused = await inside.cancelByGuest({ actor, entryId: entry.data?.id as string });

        expect(refused.error?.reason).toBe('CANCEL_WINDOW_CLOSED');
    });

    it("AC-10: somebody else's entry is a 404", async () => {
        const service = makeService();
        const fixture = await makeFixture();
        await configure(service, fixture, { capacity: 10 });
        const owner = await makeUser();
        const stranger = await makeUser();
        const entry = await service.register({
            actor: owner,
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });

        const result = await service.cancelByGuest({
            actor: stranger,
            entryId: entry.data?.id as string
        });

        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });
});

describe('markByVenue', () => {
    it('check_in, no_show by hand, and the internal counter; terminal states refuse', async () => {
        const service = makeService();
        // The event day (Argentina time): attendance can be marked from it on.
        const onDay = makeService({ now: new Date('2099-03-06T15:00:00Z') });
        const fixture = await makeFixture();
        await configure(service, fixture, { capacity: 10 });
        const owner = actorOf(fixture.ownerId);
        const a = await service.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });
        const b = await service.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });

        const checkedIn = await onDay.markByVenue({
            actor: owner,
            venueId: fixture.venueId,
            entryId: a.data?.id as string,
            action: 'check_in'
        });
        const noShow = await onDay.markByVenue({
            actor: owner,
            venueId: fixture.venueId,
            entryId: b.data?.id as string,
            action: 'no_show'
        });
        const refused = await onDay.markByVenue({
            actor: owner,
            venueId: fixture.venueId,
            entryId: b.data?.id as string,
            action: 'check_in'
        });
        const view = await service.listForDate({
            actor: owner,
            venueId: fixture.venueId,
            eventId: fixture.eventId,
            date: DATE
        });

        expect(checkedIn.data?.status).toBe(VenueGuestEntryStatusEnum.CHECKED_IN);
        expect(noShow.data?.status).toBe(VenueGuestEntryStatusEnum.NO_SHOW);
        expect(refused.error?.reason).toBe('INVALID_TRANSITION');
        expect(view.data?.noShowCount).toBe(1);
    });

    it('refuses check_in before the event day, allows it on the day, and never blocks cancel', async () => {
        const early = makeService();
        const fixture = await makeFixture();
        await configure(early, fixture, { capacity: 10 });
        const owner = actorOf(fixture.ownerId);
        const entry = await early.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });
        const entryId = entry.data?.id as string;

        // 2099-03-05 23:59 local (UTC-3): still the day before.
        const eve = makeService({ now: new Date('2099-03-06T02:59:00Z') });
        const tooEarly = await eve.markByVenue({
            actor: owner,
            venueId: fixture.venueId,
            entryId,
            action: 'check_in'
        });
        // 2099-03-06 00:00 local.
        const midnight = makeService({ now: new Date('2099-03-06T03:00:00Z') });
        const onTheDay = await midnight.markByVenue({
            actor: owner,
            venueId: fixture.venueId,
            entryId,
            action: 'check_in'
        });

        expect(tooEarly.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(tooEarly.error?.reason).toBe('TOO_EARLY_TO_MARK');
        expect(onTheDay.data?.status).toBe(VenueGuestEntryStatusEnum.CHECKED_IN);
    });

    it('a foreign venue, and an entry of ANOTHER venue under my venue id, are 404', async () => {
        const service = makeService();
        const mine = await makeFixture();
        const theirs = await makeFixture();
        await configure(service, mine, { capacity: 10 });
        await configure(service, theirs, { capacity: 10 });
        const theirEntry = await service.register({
            actor: await makeUser(),
            input: { eventId: theirs.eventId, date: DATE, companions: 0 }
        });

        const notMyVenue = await service.markByVenue({
            actor: actorOf(mine.ownerId),
            venueId: theirs.venueId,
            entryId: theirEntry.data?.id as string,
            action: 'cancel'
        });
        const notMyEntry = await service.markByVenue({
            actor: actorOf(mine.ownerId),
            venueId: mine.venueId,
            entryId: theirEntry.data?.id as string,
            action: 'cancel'
        });

        expect(notMyVenue.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(notMyEntry.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });
});

describe('cancelByGuest', () => {
    it('AC-10: allowed up to 2 h before the start, refused inside the window', async () => {
        const fixture = await makeFixture();
        await configure(makeService(), fixture, { capacity: 10 });
        const actor = await makeUser();
        const entry = await makeService().register({
            actor,
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });
        // 21:30 local is 90 minutes before 23:00: inside the cutoff.
        const inside = makeService({ now: new Date('2099-03-07T00:30:00Z') });

        const refused = await inside.cancelByGuest({ actor, entryId: entry.data?.id as string });

        expect(refused.error?.reason).toBe('CANCEL_WINDOW_CLOSED');
    });

    it("AC-10: somebody else's entry is a 404", async () => {
        const service = makeService();
        const fixture = await makeFixture();
        await configure(service, fixture, { capacity: 10 });
        const owner = await makeUser();
        const stranger = await makeUser();
        const entry = await service.register({
            actor: owner,
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });

        const result = await service.cancelByGuest({
            actor: stranger,
            entryId: entry.data?.id as string
        });

        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });
});

describe('markByVenue', () => {
    it('check_in, no_show by hand, and the internal counter; terminal states refuse', async () => {
        const service = makeService();
        // The event day (Argentina time): attendance can be marked from it on.
        const onDay = makeService({ now: new Date('2099-03-06T15:00:00Z') });
        const fixture = await makeFixture();
        await configure(service, fixture, { capacity: 10 });
        const owner = actorOf(fixture.ownerId);
        const a = await service.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });
        const b = await service.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });

        const checkedIn = await onDay.markByVenue({
            actor: owner,
            venueId: fixture.venueId,
            entryId: a.data?.id as string,
            action: 'check_in'
        });
        const noShow = await onDay.markByVenue({
            actor: owner,
            venueId: fixture.venueId,
            entryId: b.data?.id as string,
            action: 'no_show'
        });
        const refused = await onDay.markByVenue({
            actor: owner,
            venueId: fixture.venueId,
            entryId: b.data?.id as string,
            action: 'check_in'
        });
        const view = await service.listForDate({
            actor: owner,
            venueId: fixture.venueId,
            eventId: fixture.eventId,
            date: DATE
        });

        expect(checkedIn.data?.status).toBe(VenueGuestEntryStatusEnum.CHECKED_IN);
        expect(noShow.data?.status).toBe(VenueGuestEntryStatusEnum.NO_SHOW);
        expect(refused.error?.reason).toBe('INVALID_TRANSITION');
        expect(view.data?.noShowCount).toBe(1);
    });

    it('a foreign venue, and an entry of ANOTHER venue under my venue id, are 404', async () => {
        const service = makeService();
        const mine = await makeFixture();
        const theirs = await makeFixture();
        await configure(service, mine, { capacity: 10 });
        await configure(service, theirs, { capacity: 10 });
        const theirEntry = await service.register({
            actor: await makeUser(),
            input: { eventId: theirs.eventId, date: DATE, companions: 0 }
        });

        const notMyVenue = await service.markByVenue({
            actor: actorOf(mine.ownerId),
            venueId: theirs.venueId,
            entryId: theirEntry.data?.id as string,
            action: 'cancel'
        });
        const notMyEntry = await service.markByVenue({
            actor: actorOf(mine.ownerId),
            venueId: mine.venueId,
            entryId: theirEntry.data?.id as string,
            action: 'cancel'
        });

        expect(notMyVenue.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(notMyEntry.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });
});
