/**
 * HOS-2269 against real Postgres: three edits of one event in ten minutes become
 * ONE outbox row per subscriber, nothing leaves before the 15 minute silence
 * window, and running the job twice does not duplicate.
 *
 * Real database, models, `replaceVenueEvents` (the writer that stamps
 * `change_touched_at`) and the production ports of the job. Only the plan gate
 * is a fake (it reads the billing catalog, which is not under test here).
 */

vi.hoisted(() => {
    // The unsubscribe token of the notice is signed with this secret.
    process.env.HOSPEDA_NEWSLETTER_HMAC_SECRET =
        'integration-secret-with-at-least-thirty-two-chars';
});

import { emailOutbox, eq, getDb, VenueModel, venueEventSubscriptions, venueEvents } from '@repo/db';
import { NotificationType } from '@repo/notifications';
import { PermissionEnum, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { replaceVenueEvents } from '@repo/service-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runVenueEventChangeNotices } from '../../../src/utils/venue-notifications/venue-event-change-notices';
import { createDefaultVenueEventChangeNoticePorts } from '../../../src/utils/venue-notifications/venue-event-change-notices.ports';
import { testDb } from '../../e2e/setup/test-database';
import {
    createOwner,
    createVerticalDestination,
    createVerticalListing
} from '../listing-publication/publication-routes.helpers';

/** Sunday 2026-12-20 12:00 in Buenos Aires. */
const T0 = new Date('2026-12-20T15:00:00.000Z');
const MIN = 60_000;

const allowAll = async ({
    venues: list
}: {
    readonly venues: readonly { readonly id: string }[];
}) => new Map(list.map((venue) => [venue.id, true] as const));

interface Fixture {
    readonly ownerId: string;
    readonly venueId: string;
    readonly eventId: string;
    readonly subscriberIds: readonly string[];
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
    const subscriberIds: string[] = [];
    for (let index = 0; index < 3; index++) {
        const subscriber = await createOwner();
        subscriberIds.push(subscriber.id);
        await getDb()
            .insert(venueEventSubscriptions)
            .values({ userId: subscriber.id, venueId, venueEventId: eventId });
    }
    return { ownerId: owner.id, venueId, eventId, subscriberIds };
}

async function edit(fixture: Fixture, startTime: string, at: Date, isActive = true) {
    vi.setSystemTime(at);
    const result = await replaceVenueEvents(new VenueModel(), actorOf(fixture.ownerId), {
        venueId: fixture.venueId,
        agenda: {
            events: [
                {
                    id: fixture.eventId,
                    title: 'Viernes de jazz',
                    recurrence: 'weekly',
                    weekday: 5,
                    startTime,
                    isActive
                }
            ]
        }
    });
    if (result.error) throw new Error(JSON.stringify(result.error));
}

const runJob = (now: Date) =>
    runVenueEventChangeNotices({
        now,
        ports: createDefaultVenueEventChangeNoticePorts({ readGate: allowAll })
    });

async function outboxRows(fixture: Fixture) {
    const rows = await getDb()
        .select({ userId: emailOutbox.recipientUserId })
        .from(emailOutbox)
        .where(eq(emailOutbox.template, NotificationType.VENUE_EVENT_CHANGED));
    return rows.filter((row) => fixture.subscriberIds.includes(row.userId ?? ''));
}

async function readEvent(fixture: Fixture) {
    const [event] = await getDb()
        .select()
        .from(venueEvents)
        .where(eq(venueEvents.id, fixture.eventId));
    return event;
}

describe('venue-event-change-notices (real Postgres)', () => {
    beforeAll(async () => {
        await testDb.setup();
    });

    beforeEach(async () => {
        await testDb.clean();
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(T0);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    afterAll(async () => {
        await testDb.clean();
    });

    it('three edits in ten minutes produce one row per subscriber, and a second run adds none', async () => {
        const fixture = await makeFixture();
        await edit(fixture, '22:00', new Date(T0.getTime() + 1 * MIN));
        await edit(fixture, '23:00', new Date(T0.getTime() + 5 * MIN));
        await edit(fixture, '22:30', new Date(T0.getTime() + 10 * MIN));

        // Inside the silence window of the last edit (10 + 14 min): nothing leaves.
        const early = await runJob(new Date(T0.getTime() + 24 * MIN));
        expect(early.considered).toBe(0);
        expect(await outboxRows(fixture)).toHaveLength(0);

        // 16 minutes after the last edit: one notice per subscriber.
        const first = await runJob(new Date(T0.getTime() + 26 * MIN));
        expect(first).toMatchObject({ considered: 1, notified: 1, enqueued: 3, errors: 0 });
        const rows = await outboxRows(fixture);
        expect(rows).toHaveLength(3);
        expect(new Set(rows.map((row) => row.userId)).size).toBe(3);

        const event = await readEvent(fixture);
        expect(event?.changeTouchedAt).toBeNull();
        expect(event?.lastChangeNoticeAt).toStrictEqual(new Date(T0.getTime() + 26 * MIN));
        expect(event?.notifiedSnapshot).toMatchObject({ startTime: '22:30' });

        // Running the job again does not duplicate.
        const second = await runJob(new Date(T0.getTime() + 31 * MIN));
        expect(second).toMatchObject({ considered: 0, enqueued: 0 });
        expect(await outboxRows(fixture)).toHaveLength(3);
    });

    it('the payload carries the first and the last hour, not the intermediate ones', async () => {
        const fixture = await makeFixture();
        await edit(fixture, '23:00', new Date(T0.getTime() + 1 * MIN));
        await edit(fixture, '22:00', new Date(T0.getTime() + 2 * MIN));

        await runJob(new Date(T0.getTime() + 20 * MIN));

        const [row] = await getDb()
            .select({ payload: emailOutbox.payload })
            .from(emailOutbox)
            .where(eq(emailOutbox.template, NotificationType.VENUE_EVENT_CHANGED))
            .limit(1);
        expect(row?.payload).toMatchObject({
            kind: 'rescheduled',
            before: { startTime: '21:00' },
            after: { startTime: '22:00' }
        });
    });

    it('going back to the original hour inside the window sends nothing', async () => {
        const fixture = await makeFixture();
        await edit(fixture, '22:00', new Date(T0.getTime() + 1 * MIN));
        await edit(fixture, '21:00', new Date(T0.getTime() + 4 * MIN));

        const result = await runJob(new Date(T0.getTime() + 30 * MIN));

        expect(result.considered).toBe(0);
        expect(await outboxRows(fixture)).toHaveLength(0);
    });

    it('a venue without the plan key advances the snapshot and sends nothing', async () => {
        const fixture = await makeFixture();
        await edit(fixture, '22:00', new Date(T0.getTime() + 1 * MIN));

        const result = await runVenueEventChangeNotices({
            now: new Date(T0.getTime() + 20 * MIN),
            ports: createDefaultVenueEventChangeNoticePorts({ readGate: async () => new Map() })
        });

        expect(result).toMatchObject({ noGate: 1, enqueued: 0 });
        expect(await outboxRows(fixture)).toHaveLength(0);
        const event = await readEvent(fixture);
        expect(event?.changeTouchedAt).toBeNull();
        expect(event?.notifiedSnapshot).toMatchObject({ startTime: '22:00' });
    });

    it('HOS-2269: edits made while parked are never announced, not even after reactivating', async () => {
        const fixture = await makeFixture();
        await edit(fixture, '22:00', new Date(T0.getTime() + 1 * MIN), false);
        await edit(fixture, '23:00', new Date(T0.getTime() + 2 * MIN), false);
        const parked = await readEvent(fixture);
        expect(parked?.changeTouchedAt).toBeNull();
        expect(parked?.notifiedSnapshot).toMatchObject({ startTime: '23:00' });

        // Reactivated with the hour it already had: nothing to announce.
        await edit(fixture, '23:00', new Date(T0.getTime() + 3 * MIN), true);
        const result = await runJob(new Date(T0.getTime() + 30 * MIN));

        expect(result).toMatchObject({ considered: 0, enqueued: 0 });
        expect(await outboxRows(fixture)).toHaveLength(0);
    });

    it('HOS-2269: the job absorbs a stamp left on an event that is parked when it runs', async () => {
        const fixture = await makeFixture();
        await edit(fixture, '22:00', new Date(T0.getTime() + 1 * MIN));
        await getDb()
            .update(venueEvents)
            .set({ isActive: false })
            .where(eq(venueEvents.id, fixture.eventId));

        const result = await runJob(new Date(T0.getTime() + 20 * MIN));

        expect(result).toMatchObject({ parked: 1, enqueued: 0 });
        expect(await outboxRows(fixture)).toHaveLength(0);
        const event = await readEvent(fixture);
        expect(event?.changeTouchedAt).toBeNull();
        expect(event?.notifiedSnapshot).toMatchObject({ startTime: '22:00' });
    });
});
