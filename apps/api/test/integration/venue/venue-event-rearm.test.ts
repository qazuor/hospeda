/**
 * HOS-2267 OQ-6 against real Postgres: the «Avisame para la próxima fecha» write re-arms a
 * subscription for the date AFTER the suspended one, restores a closed one, prefers a live
 * sibling, refuses a parked event and is idempotent.
 */

import { eq, getDb, VenueModel, venueEventSubscriptions, venueEvents } from '@repo/db';
import { PermissionEnum, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { replaceVenueEvents } from '@repo/service-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { applyVenueEventRearm } from '../../../src/utils/venue-notifications/rearm';
import { testDb } from '../../e2e/setup/test-database';
import {
    createOwner,
    createVerticalDestination,
    createVerticalListing
} from '../listing-publication/publication-routes.helpers';

/** Sunday 2026-12-20 12:00 in Buenos Aires. The event is a weekly Friday at 21:00. */
const NOW = new Date('2026-12-20T15:00:00.000Z');
const SUSPENDED = '2026-12-25';
const NEXT_AFTER_SUSPENDED = '2027-01-01';

interface Fixture {
    readonly venueId: string;
    readonly eventId: string;
    readonly subscriberId: string;
    readonly subscriptionId: string;
}

const actorOf = (ownerId: string) =>
    ({ id: ownerId, role: 'USER', permissions: [PermissionEnum.VENUE_EDIT_OWN] }) as never;

async function makeFixture(): Promise<Fixture> {
    const owner = await createOwner();
    const destinationId = await createVerticalDestination();
    const venueId = await createVerticalListing({
        vertical: VerticalEnum.VENUE,
        ownerId: owner.id,
        destinationId,
        status: PublicationStatusEnum.PUBLISHED
    });
    const created = await replaceVenueEvents(new VenueModel(), actorOf(owner.id), {
        venueId,
        agenda: {
            events: [
                { title: 'Viernes de jazz', recurrence: 'weekly', weekday: 5, startTime: '21:00' }
            ]
        }
    });
    const eventId = created.data?.events[0]?.id;
    if (!eventId) throw new Error(`event not created: ${JSON.stringify(created.error)}`);
    await getDb()
        .update(venueEvents)
        .set({ suspendedForDate: SUSPENDED })
        .where(eq(venueEvents.id, eventId));
    const subscriber = await createOwner();
    const [row] = await getDb()
        .insert(venueEventSubscriptions)
        .values({ userId: subscriber.id, venueId, venueEventId: eventId, remindForDate: SUSPENDED })
        .returning({ id: venueEventSubscriptions.id });
    if (!row) throw new Error('subscription not created');
    return { venueId, eventId, subscriberId: subscriber.id, subscriptionId: row.id };
}

async function readSubscription(id: string) {
    const [row] = await getDb()
        .select()
        .from(venueEventSubscriptions)
        .where(eq(venueEventSubscriptions.id, id));
    return row;
}

describe('applyVenueEventRearm (real Postgres)', () => {
    beforeAll(async () => {
        await testDb.setup();
    });

    beforeEach(async () => {
        await testDb.clean();
    });

    afterAll(async () => {
        await testDb.clean();
    });

    it('points a live subscription at the date after the suspended one and re-arms it', async () => {
        const fixture = await makeFixture();
        await getDb()
            .update(venueEventSubscriptions)
            .set({ remindedAt: new Date('2026-12-24T15:00:00Z') })
            .where(eq(venueEventSubscriptions.id, fixture.subscriptionId));

        const outcome = await applyVenueEventRearm({
            subscriptionId: fixture.subscriptionId,
            now: NOW
        });

        expect(outcome).toEqual({ status: 'rearmed', remindForDate: NEXT_AFTER_SUSPENDED });
        const row = await readSubscription(fixture.subscriptionId);
        expect(row?.remindForDate).toBe(NEXT_AFTER_SUSPENDED);
        expect(row?.remindedAt).toBeNull();
        expect(row?.deletedAt).toBeNull();
    });

    it('is idempotent: the second click changes nothing', async () => {
        const fixture = await makeFixture();

        await applyVenueEventRearm({ subscriptionId: fixture.subscriptionId, now: NOW });
        const second = await applyVenueEventRearm({
            subscriptionId: fixture.subscriptionId,
            now: NOW
        });

        expect(second).toEqual({ status: 'already_rearmed', remindForDate: NEXT_AFTER_SUSPENDED });
    });

    it('restores a subscription the reminder job already closed after the suspended date', async () => {
        const fixture = await makeFixture();
        await getDb()
            .update(venueEventSubscriptions)
            .set({ deletedAt: new Date('2026-12-26T15:00:00Z'), deletedById: fixture.subscriberId })
            .where(eq(venueEventSubscriptions.id, fixture.subscriptionId));

        const outcome = await applyVenueEventRearm({
            subscriptionId: fixture.subscriptionId,
            now: new Date('2026-12-27T15:00:00.000Z')
        });

        expect(outcome).toEqual({ status: 'rearmed', remindForDate: NEXT_AFTER_SUSPENDED });
        const row = await readSubscription(fixture.subscriptionId);
        expect(row?.deletedAt).toBeNull();
        expect(row?.deletedById).toBeNull();
    });

    it('re-arms the live sibling instead of restoring a second row for the same person', async () => {
        const fixture = await makeFixture();
        await getDb()
            .update(venueEventSubscriptions)
            .set({ deletedAt: new Date('2026-12-26T15:00:00Z') })
            .where(eq(venueEventSubscriptions.id, fixture.subscriptionId));
        const [sibling] = await getDb()
            .insert(venueEventSubscriptions)
            .values({
                userId: fixture.subscriberId,
                venueId: fixture.venueId,
                venueEventId: fixture.eventId,
                remindForDate: SUSPENDED
            })
            .returning({ id: venueEventSubscriptions.id });
        if (!sibling) throw new Error('sibling not created');

        const outcome = await applyVenueEventRearm({
            subscriptionId: fixture.subscriptionId,
            now: new Date('2026-12-27T15:00:00.000Z')
        });

        expect(outcome.status).toBe('rearmed');
        expect((await readSubscription(sibling.id))?.remindForDate).toBe(NEXT_AFTER_SUSPENDED);
        expect((await readSubscription(fixture.subscriptionId))?.deletedAt).not.toBeNull();
    });

    it('writes nothing when the event is parked', async () => {
        const fixture = await makeFixture();
        await getDb()
            .update(venueEvents)
            .set({ isActive: false })
            .where(eq(venueEvents.id, fixture.eventId));

        const outcome = await applyVenueEventRearm({
            subscriptionId: fixture.subscriptionId,
            now: NOW
        });

        expect(outcome).toEqual({ status: 'unavailable' });
        expect((await readSubscription(fixture.subscriptionId))?.remindForDate).toBe(SUSPENDED);
    });

    it('answers unavailable for an unknown subscription', async () => {
        await makeFixture();

        const outcome = await applyVenueEventRearm({
            subscriptionId: '00000000-0000-4000-8000-000000000000',
            now: NOW
        });

        expect(outcome).toEqual({ status: 'unavailable' });
    });
});
