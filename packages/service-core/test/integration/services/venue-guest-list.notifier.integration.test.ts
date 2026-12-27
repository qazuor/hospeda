/**
 * Real-DB tests of the venue guest list notifier contract, the public status and
 * the event-delete guard (HOS-2274): AC-13 (an event with active entries cannot
 * be deleted), notifier called after commit (a failing one never rolls the entry
 * back), and the public status never carries a count.
 */
import { eq, VenueModel, venueEvents } from '@repo/db';
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { replaceVenueEvents } from '../../../src/services/venue/venue.events';
import type { VenueGuestListNotifier } from '../../../src/services/venue-guest-list/venue-guest-list.ports';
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

describe('notifier', () => {
    it('is called after commit, and a failing notifier never rolls the entry back', async () => {
        const notifier: VenueGuestListNotifier = {
            confirmed: vi.fn(async () => {
                throw new Error('mail down');
            }),
            cancelledByVenue: vi.fn(async () => undefined),
            cancelledByGuest: vi.fn(async () => undefined)
        };
        const service = makeService({ notifier });
        const fixture = await makeFixture();
        await configure(service, fixture, { capacity: 10 });
        const actor = await makeUser();

        const result = await service.register({
            actor,
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });
        await service.cancelByGuest({ actor, entryId: result.data?.id as string });

        expect(result.error).toBeUndefined();
        expect(notifier.confirmed).toHaveBeenCalledWith({ entryId: result.data?.id });
        expect(notifier.cancelledByGuest).toHaveBeenCalledWith({ entryId: result.data?.id });
    });

    it('closeList cancels the active entries and tells each guest', async () => {
        const notifier: VenueGuestListNotifier = {
            confirmed: vi.fn(async () => undefined),
            cancelledByVenue: vi.fn(async () => undefined),
            cancelledByGuest: vi.fn(async () => undefined)
        };
        const service = makeService({ notifier });
        const fixture = await makeFixture();
        await configure(service, fixture, { capacity: 10 });
        await service.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });
        await service.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });

        const closed = await service.closeList({
            actor: actorOf(fixture.ownerId),
            venueId: fixture.venueId,
            eventId: fixture.eventId
        });

        expect(closed.data?.cancelled).toBe(2);
        expect(notifier.cancelledByVenue).toHaveBeenCalledTimes(2);
    });
});

describe('publicStatus', () => {
    it('answers NOT_FOUND for an event that has no list', async () => {
        const service = makeService();
        const fixture = await makeFixture();

        const result = await service.publicStatus({
            venueId: fixture.venueId,
            eventId: fixture.eventId,
            date: DATE
        });

        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('reports open, then full, and never carries a count', async () => {
        const service = makeService();
        const fixture = await makeFixture();
        await configure(service, fixture, { capacity: 1 });
        const before = await service.publicStatus({
            venueId: fixture.venueId,
            eventId: fixture.eventId,
            date: DATE
        });
        await service.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });
        const after = await service.publicStatus({
            venueId: fixture.venueId,
            eventId: fixture.eventId,
            date: DATE
        });

        expect(before.data?.open).toBe(true);
        expect(after.data?.full).toBe(true);
        expect(after.data?.open).toBe(false);
        expect(Object.keys(after.data ?? {}).sort()).toEqual([
            'closesAt',
            'full',
            'maxCompanions',
            'open'
        ]);
    });
});

describe('replaceVenueEvents with a guest list (AC-13)', () => {
    it('refuses to delete an event with active entries, and deletes it once the list is closed', async () => {
        // Arrange
        const service = makeService();
        const fixture = await makeFixture();
        await configure(service, fixture, { capacity: 10 });
        await service.register({
            actor: await makeUser(),
            input: { eventId: fixture.eventId, date: DATE, companions: 0 }
        });
        const owner = actorOf(fixture.ownerId, [PermissionEnum.VENUE_EDIT_OWN]);
        const model = new VenueModel();
        const emptyAgenda = { venueId: fixture.venueId, agenda: { events: [] } };

        // Act
        const blocked = await replaceVenueEvents(model, owner, emptyAgenda);
        await service.closeList({
            actor: owner,
            venueId: fixture.venueId,
            eventId: fixture.eventId
        });
        const allowed = await replaceVenueEvents(model, owner, emptyAgenda);

        // Assert
        expect(blocked.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(blocked.error?.reason).toBe('EVENT_HAS_ACTIVE_ENTRIES');
        expect(allowed.error).toBeUndefined();
        const remaining = await getServiceTestDb()
            .select()
            .from(venueEvents)
            .where(eq(venueEvents.id, fixture.eventId));
        expect(remaining).toHaveLength(0);
    });
});
