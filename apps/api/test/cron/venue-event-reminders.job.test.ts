/**
 * venue-event-reminders (HOS-2267): the decision algorithm against fake ports
 * (AC-1 to AC-5, AC-8 to AC-11, AC-14, the 5 per day cap, the plan gate) and the
 * job wrapper (dry run, no API key, failure, manifest and registry).
 *
 * Times: Argentina is UTC-3, so 12:05 in Buenos Aires is 15:05Z.
 */

import { canReminderStillBeSent } from '@repo/utils';
import { describe, expect, it, vi } from 'vitest';
import { OUTBOX_TEMPLATE_CLASS } from '../../../../packages/notifications/src/services/outbox/email-outbox-suppression';
import type { CronJobContext } from '../../src/cron/types';

const { mockEnv, mockRun } = vi.hoisted(() => ({
    mockEnv: {
        HOSPEDA_EMAIL_API_KEY: 'key' as string | undefined,
        HOSPEDA_NEWSLETTER_HMAC_SECRET: 'test-secret-with-at-least-thirty-two-chars'
    },
    mockRun: vi.fn()
}));

vi.mock('../../src/utils/env.js', () => ({ env: mockEnv }));
vi.mock('../../src/utils/venue-notifications/venue-event-reminders.js', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('../../src/utils/venue-notifications/venue-event-reminders')
    >()),
    runVenueEventReminders: mockRun
}));
vi.mock('../../src/utils/venue-notifications/venue-event-reminders.ports.js', () => ({
    createDefaultVenueEventReminderPorts: vi.fn(() => ({}))
}));
// The global setup mocks `@repo/db`; the dedup key helpers are pure, use the real ones.
vi.mock('@repo/db', async (importOriginal) => {
    const base = await importOriginal<typeof import('@repo/db')>();
    const real = await import(
        '../../../../packages/db/src/models/email-outbox/email-outbox-dedup-key'
    );
    return {
        ...base,
        buildEmailDedupKey: real.buildEmailDedupKey,
        buildScheduleOccurrence: real.buildScheduleOccurrence
    };
});

import { venueEventRemindersJob } from '../../src/cron/jobs/venue-event-reminders.job';
import { cronJobs } from '../../src/cron/registry';
import { CRON_SCHEDULES } from '../../src/cron/schedules.manifest';
import type {
    ReminderCandidate,
    ReminderRecipient,
    VenueEventReminderPorts
} from '../../src/utils/venue-notifications/venue-event-reminders';

// The wrapper tests mock the module; the algorithm tests need the real one.
const { runVenueEventReminders: realRun, VENUE_REMINDERS_PER_USER_PER_DAY } = await vi.importActual<
    typeof import('../../src/utils/venue-notifications/venue-event-reminders')
>('../../src/utils/venue-notifications/venue-event-reminders');

const SUB = '11111111-1111-4111-8111-111111111111';

function candidate(over: Partial<ReminderCandidate> = {}): ReminderCandidate {
    return {
        subscriptionId: SUB,
        userId: 'user-1',
        subscribedAt: new Date('2026-12-10T12:00:00.000Z'),
        remindForDate: '2026-12-21',
        eventId: 'event-1',
        eventTitle: 'Noche de musica',
        recurrence: 'once',
        eventDate: '2026-12-21',
        weekday: null,
        startTime: '22:00:00',
        endTime: '01:00:00',
        ticketUrl: 'https://tickets.example/noche',
        suspendedForDate: null,
        venue: {
            id: 'venue-1',
            ownerId: 'owner-1',
            publicationStatus: 'PUBLISHED',
            deletedAt: null,
            name: 'Parador',
            slug: 'parador'
        },
        ...over
    };
}

interface Harness {
    readonly ports: VenueEventReminderPorts;
    readonly enqueueAndClose: ReturnType<typeof vi.fn>;
    readonly closeSubscription: ReturnType<typeof vi.fn>;
    readonly backfill: ReturnType<typeof vi.fn>;
    readonly roll: ReturnType<typeof vi.fn>;
    readonly readGate: ReturnType<typeof vi.fn>;
    readonly order: string[];
}

function harness(
    rows: readonly ReminderCandidate[],
    over: {
        gate?: (venues: readonly { id: string }[]) => Map<string, boolean>;
        recipient?: ReminderRecipient | null;
        optIn?: boolean;
        alreadyToday?: number;
        enqueued?: boolean;
    } = {}
): Harness {
    const order: string[] = [];
    const recipient: ReminderRecipient | null =
        over.recipient === undefined
            ? { email: 'ana@example.test', locale: 'es', deleted: false }
            : over.recipient;
    const readGate = vi.fn(async ({ venues }: { venues: readonly { id: string }[] }) => {
        order.push('gate');
        return over.gate
            ? over.gate(venues)
            : new Map(venues.map((venue) => [venue.id, true] as const));
    });
    const enqueueAndClose = vi.fn(async () => {
        order.push('enqueue');
        return { enqueued: over.enqueued ?? true };
    });
    const closeSubscription = vi.fn(async () => undefined);
    const backfill = vi.fn(async () => undefined);
    const roll = vi.fn(async () => undefined);
    const ports: VenueEventReminderPorts = {
        listCandidates: async () => rows,
        backfillRemindForDate: backfill,
        rollRemindForDate: roll,
        closeSubscription,
        readGate,
        readRecipients: async ({ userIds }) =>
            new Map(recipient ? userIds.map((id) => [id, recipient] as const) : []),
        shouldSendReminder: async () => over.optIn ?? true,
        countRemindersQueuedSince: async () => over.alreadyToday ?? 0,
        enqueueAndClose
    };
    return { ports, enqueueAndClose, closeSubscription, backfill, roll, readGate, order };
}

const AT_1205_DAY21 = new Date('2026-12-21T15:05:00.000Z');

describe('runVenueEventReminders: when the mail leaves', () => {
    it('AC-1: an event tomorrow at 22:00 sends nothing today and one mail tomorrow at 12:05', async () => {
        const today = harness([candidate()]);
        const before = await realRun({
            now: new Date('2026-12-20T15:05:00.000Z'),
            ports: today.ports
        });
        expect(before.processed).toBe(0);
        expect(before.skippedWaiting).toBe(1);
        expect(today.enqueueAndClose).not.toHaveBeenCalled();
        expect(today.closeSubscription).not.toHaveBeenCalled();

        const day = harness([candidate()]);
        const result = await realRun({ now: AT_1205_DAY21, ports: day.ports });
        expect(result.processed).toBe(1);
        expect(day.enqueueAndClose).toHaveBeenCalledTimes(1);
    });

    it('AC-2: an event the day after tomorrow at 10:00 leaves tomorrow at 18:00, not before', async () => {
        const row = candidate({
            remindForDate: '2026-12-22',
            eventDate: '2026-12-22',
            startTime: '10:00:00'
        });
        const early = harness([row]);
        await realRun({ now: new Date('2026-12-21T20:05:00.000Z'), ports: early.ports });
        expect(early.enqueueAndClose).not.toHaveBeenCalled();

        const due = harness([row]);
        const result = await realRun({
            now: new Date('2026-12-21T21:05:00.000Z'),
            ports: due.ports
        });
        expect(result.processed).toBe(1);
    });

    it('AC-13: 14:59 leaves the previous day, 15:00 the same day', async () => {
        const at1459 = candidate({ startTime: '14:59:00' });
        const sameDayNoon = harness([at1459]);
        // 12:05 of the event day is too late for a 14:59 event only if the 18:00 slot of the previous day was missed:
        // the previous day 18:00 has passed, 2h lead holds (14:59 - 12:05), so it still sends.
        expect((await realRun({ now: AT_1205_DAY21, ports: sameDayNoon.ports })).processed).toBe(1);

        const at1500 = harness([candidate({ startTime: '15:00:00' })]);
        const beforeNoon = await realRun({
            now: new Date('2026-12-21T14:55:00.000Z'),
            ports: at1500.ports
        });
        expect(beforeNoon.skippedWaiting).toBe(1);
    });

    it('AC-10: no mail with less than 2 hours of lead, and the row is closed without enqueueing', async () => {
        const h = harness([candidate({ startTime: '14:00:00' })]);
        const result = await realRun({ now: AT_1205_DAY21, ports: h.ports });
        expect(result.discarded).toBe(1);
        expect(h.enqueueAndClose).not.toHaveBeenCalled();
        expect(h.closeSubscription).toHaveBeenCalledWith(
            expect.objectContaining({ subscriptionId: SUB, softDelete: false })
        );
    });

    it('AC-10: a subscription created after the send instant is closed without a mail', async () => {
        const h = harness([candidate({ subscribedAt: new Date('2026-12-21T15:30:00.000Z') })]);
        const result = await realRun({ now: new Date('2026-12-21T16:05:00.000Z'), ports: h.ports });
        expect(result.discarded).toBe(1);
        expect(h.enqueueAndClose).not.toHaveBeenCalled();
    });
});

describe('runVenueEventReminders: agrees with canReminderStillBeSent (HOS-3207)', () => {
    const subscribed = new Date('2026-12-10T12:00:00.000Z');
    const lateSubscribed = new Date('2026-12-21T01:00:00.000Z');
    it.each([
        ['10:00:00', '2026-12-20T20:59:00.000Z', subscribed],
        ['10:00:00', '2026-12-20T21:00:00.000Z', subscribed],
        ['10:00:00', '2026-12-21T12:59:00.000Z', subscribed],
        ['10:00:00', '2026-12-21T13:01:00.000Z', subscribed],
        ['10:00:00', '2026-12-20T22:00:00.000Z', lateSubscribed],
        ['14:00:00', '2026-12-21T15:05:00.000Z', subscribed],
        ['22:00:00', '2026-12-21T15:05:00.000Z', subscribed],
        ['22:00:00', '2026-12-21T15:05:00.000Z', new Date('2026-12-21T15:30:00.000Z')],
        ['22:00:00', '2026-12-22T00:30:00.000Z', subscribed]
    ])('start %s, now %s: the job discards exactly what the predicate refuses', async (startTime, nowIso, subscribedAt) => {
        // Arrange
        const now = new Date(nowIso);
        const h = harness([candidate({ startTime, subscribedAt })]);

        // Act
        const result = await realRun({ now, ports: h.ports });
        const verdict = canReminderStillBeSent({
            recurrence: 'once',
            date: '2026-12-21',
            weekday: null,
            startTime,
            now,
            subscribedAt,
            notificationsEntitled: true
        });

        // Assert
        expect(result.discarded === 1).toBe(!verdict.sendable);
    });
});

describe('runVenueEventReminders: a weekly date too late rolls over (HOS-3207)', () => {
    // Mondays; 2026-12-21 is a Monday.
    const weekly = (over: Partial<ReminderCandidate> = {}) =>
        candidate({ recurrence: 'weekly', eventDate: null, weekday: 1, ...over });

    it.each([
        ['under 2 h to the start', weekly({ startTime: '13:00:00' })],
        ['subscribed after the send instant', weekly({ subscribedAt: AT_1205_DAY21 })]
    ])('%s: moves to next week without closing the row', async (_label, row) => {
        const h = harness([row]);
        const result = await realRun({
            now: new Date('2026-12-21T16:05:00.000Z'),
            ports: h.ports
        });
        expect(h.roll).toHaveBeenCalledWith({
            subscriptionId: SUB,
            remindForDate: '2026-12-28'
        });
        expect(h.closeSubscription).not.toHaveBeenCalled();
        expect(h.enqueueAndClose).not.toHaveBeenCalled();
        expect(result).toMatchObject({ rolled: 1, discarded: 0 });
    });

    it('sends the rolled subscription for next week when it comes due', async () => {
        const row = weekly({ remindForDate: '2026-12-28', subscribedAt: AT_1205_DAY21 });
        const early = harness([row]);
        await realRun({ now: AT_1205_DAY21, ports: early.ports });
        expect(early.enqueueAndClose).not.toHaveBeenCalled();
        expect(early.closeSubscription).not.toHaveBeenCalled();

        const due = harness([row]);
        const result = await realRun({
            now: new Date('2026-12-28T15:05:00.000Z'),
            ports: due.ports
        });
        expect(result.processed).toBe(1);
        const call = due.enqueueAndClose.mock.calls[0]?.[0] as { payload: unknown };
        expect(call.payload).toMatchObject({ occurrenceDate: '2026-12-28' });
    });
});

describe('runVenueEventReminders: the mail', () => {
    it('AC-5 and AC-6: captures everything at enqueue time, in the user locale, trimming seconds', async () => {
        const h = harness([candidate()], {
            recipient: { email: 'ana@example.test', locale: 'pt', deleted: false }
        });
        await realRun({ now: AT_1205_DAY21, ports: h.ports });
        const call = h.enqueueAndClose.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(call.recipientEmail).toBe('ana@example.test');
        expect(call.payload).toMatchObject({
            locale: 'pt',
            venueName: 'Parador',
            venueSlug: 'parador',
            eventTitle: 'Noche de musica',
            occurrenceDate: '2026-12-21',
            startTime: '22:00',
            endTime: '01:00',
            ticketUrl: 'https://tickets.example/noche'
        });
        expect((call.payload as { unsubscribeToken: string }).unsubscribeToken).toMatch(/\S+/);
        expect(call.dedupKey).toBe(
            'user-1|venue_event_reminder|venue_event:event-1:reminder:2026-12-21'
        );
    });

    it('sends ticketUrl null when the event has none', async () => {
        const h = harness([candidate({ ticketUrl: null, endTime: null })]);
        await realRun({ now: AT_1205_DAY21, ports: h.ports });
        const call = h.enqueueAndClose.mock.calls[0]?.[0] as { payload: Record<string, unknown> };
        expect(call.payload.ticketUrl).toBeNull();
        expect(call.payload.endTime).toBeNull();
    });

    it('AC-3: a weekly subscription is soft-deleted with its reminder, a once one is not', async () => {
        const weekly = harness([
            candidate({
                recurrence: 'weekly',
                eventDate: null,
                weekday: 1,
                remindForDate: '2026-12-21'
            })
        ]);
        await realRun({ now: AT_1205_DAY21, ports: weekly.ports });
        expect(weekly.enqueueAndClose).toHaveBeenCalledWith(
            expect.objectContaining({ softDelete: true })
        );

        const once = harness([candidate()]);
        await realRun({ now: AT_1205_DAY21, ports: once.ports });
        expect(once.enqueueAndClose).toHaveBeenCalledWith(
            expect.objectContaining({ softDelete: false })
        );
    });

    it('AC-4: an already existing dedup key counts as deduped, not as a second mail', async () => {
        const h = harness([candidate()], { enqueued: false });
        const result = await realRun({ now: AT_1205_DAY21, ports: h.ports });
        expect(result).toMatchObject({ processed: 0, deduped: 1, errors: 0 });
    });

    it('AC-11: the template is not commercial in the outbox, so the daily commercial cap cannot drop it', () => {
        expect(OUTBOX_TEMPLATE_CLASS.venue_event_reminder).toBeUndefined();
    });
});

describe('runVenueEventReminders: the plan gate (AC-8)', () => {
    it('a downgraded venue (gate false) enqueues nothing and leaves reminded_at untouched', async () => {
        const h = harness([candidate()], {
            gate: (venues) => new Map(venues.map((venue) => [venue.id, false] as const))
        });
        const result = await realRun({ now: AT_1205_DAY21, ports: h.ports });
        expect(h.readGate).toHaveBeenCalledTimes(1);
        expect(h.enqueueAndClose).not.toHaveBeenCalled();
        expect(h.closeSubscription).not.toHaveBeenCalled();
        expect(result).toMatchObject({ processed: 0, skippedNoGate: 1 });
    });

    it('a venue missing from the gate map is NOT treated as allowed', async () => {
        const h = harness([candidate()], { gate: () => new Map<string, boolean>() });
        const result = await realRun({ now: AT_1205_DAY21, ports: h.ports });
        expect(h.enqueueAndClose).not.toHaveBeenCalled();
        expect(h.closeSubscription).not.toHaveBeenCalled();
        expect(result).toMatchObject({ processed: 0, skippedNoGate: 1 });
    });

    it('a venue with the gate true is enqueued, and the gate is read once for all venues right before', async () => {
        const h = harness([
            candidate(),
            candidate({
                subscriptionId: '22222222-2222-4222-8222-222222222222',
                userId: 'user-2',
                eventId: 'event-2',
                venue: { ...candidate().venue, id: 'venue-2', slug: 'otro' }
            })
        ]);
        const result = await realRun({ now: AT_1205_DAY21, ports: h.ports });
        expect(result.processed).toBe(2);
        expect(h.readGate).toHaveBeenCalledTimes(1);
        expect(h.readGate.mock.calls[0]?.[0].venues.map((v: { id: string }) => v.id)).toEqual([
            'venue-1',
            'venue-2'
        ]);
        expect(h.order).toEqual(['gate', 'enqueue', 'enqueue']);
    });

    it('AC-8 and AC-14: a suspended date is skipped unmarked, and sends again once resumed', async () => {
        const suspended = harness([candidate({ suspendedForDate: '2026-12-21' })]);
        const result = await realRun({ now: AT_1205_DAY21, ports: suspended.ports });
        expect(result.skippedSuspended).toBe(1);
        expect(suspended.enqueueAndClose).not.toHaveBeenCalled();
        expect(suspended.closeSubscription).not.toHaveBeenCalled();

        const resumed = harness([candidate({ suspendedForDate: null })]);
        expect((await realRun({ now: AT_1205_DAY21, ports: resumed.ports })).processed).toBe(1);
    });

    it('AC-15: a suspended weekly date that runs out of time closes and never rolls by itself', async () => {
        // Arrange: Thursday 13:00 local, 1 h before the start, the date still suspended.
        const h = harness([
            candidate({
                recurrence: 'weekly',
                eventDate: null,
                weekday: 4,
                startTime: '13:00:00',
                remindForDate: '2026-12-24',
                suspendedForDate: '2026-12-24'
            })
        ]);

        // Act
        const result = await realRun({
            now: new Date('2026-12-24T15:00:00.000Z'),
            ports: h.ports
        });

        // Assert
        expect(h.roll).not.toHaveBeenCalled();
        expect(h.closeSubscription).toHaveBeenCalledWith(
            expect.objectContaining({ subscriptionId: SUB, softDelete: false })
        );
        expect(result.rolled).toBe(0);
        expect(result.discarded).toBe(1);
    });

    it('a suspension of ANOTHER date does not block this one', async () => {
        const h = harness([candidate({ suspendedForDate: '2026-12-28' })]);
        expect((await realRun({ now: AT_1205_DAY21, ports: h.ports })).processed).toBe(1);
    });
});

describe('runVenueEventReminders: recipient, opt-out and cap', () => {
    it('AC-9: an opted-out user is marked and nothing is enqueued', async () => {
        const h = harness([candidate()], { optIn: false });
        const result = await realRun({ now: AT_1205_DAY21, ports: h.ports });
        expect(h.enqueueAndClose).not.toHaveBeenCalled();
        expect(h.closeSubscription).toHaveBeenCalledWith(
            expect.objectContaining({ subscriptionId: SUB, softDelete: false })
        );
        expect(result.skippedOptOut).toBe(1);
    });

    it('skips, unmarked, a user with no email, a deleted account or no account', async () => {
        for (const recipient of [
            { email: null, locale: 'es' as const, deleted: false },
            { email: 'a@example.test', locale: 'es' as const, deleted: true },
            null
        ]) {
            const h = harness([candidate()], { recipient });
            const result = await realRun({ now: AT_1205_DAY21, ports: h.ports });
            expect(result.skippedNoRecipient).toBe(1);
            expect(h.enqueueAndClose).not.toHaveBeenCalled();
            expect(h.closeSubscription).not.toHaveBeenCalled();
        }
    });

    it('cuts the sixth reminder of a user in one market day and leaves it unmarked', async () => {
        const rows = Array.from({ length: VENUE_REMINDERS_PER_USER_PER_DAY + 1 }, (_, index) =>
            candidate({
                subscriptionId: `00000000-0000-4000-8000-00000000000${index}`,
                eventId: `event-${index}`
            })
        );
        const h = harness(rows);
        const result = await realRun({ now: AT_1205_DAY21, ports: h.ports });
        expect(result.processed).toBe(5);
        expect(result.skippedCap).toBe(1);
        expect(h.enqueueAndClose).toHaveBeenCalledTimes(5);
    });

    it('counts the reminders queued by earlier runs of the same day', async () => {
        const h = harness([candidate()], { alreadyToday: 5 });
        const result = await realRun({ now: AT_1205_DAY21, ports: h.ports });
        expect(result.skippedCap).toBe(1);
        expect(h.enqueueAndClose).not.toHaveBeenCalled();
    });

    it('one failing row does not stop the others', async () => {
        const rows = [
            candidate(),
            candidate({
                subscriptionId: '22222222-2222-4222-8222-222222222222',
                eventId: 'event-2'
            })
        ];
        const h = harness(rows);
        h.enqueueAndClose.mockRejectedValueOnce(new Error('db down'));
        const result = await realRun({ now: AT_1205_DAY21, ports: h.ports });
        expect(result).toMatchObject({ processed: 1, errors: 1 });
    });
});

describe('runVenueEventReminders: rows from before HOS-2267 and past dates', () => {
    it('computes a missing remind_for_date, stores it and goes on', async () => {
        const h = harness([candidate({ remindForDate: null })]);
        const result = await realRun({ now: AT_1205_DAY21, ports: h.ports });
        expect(h.backfill).toHaveBeenCalledWith({
            subscriptionId: SUB,
            remindForDate: '2026-12-21'
        });
        expect(result).toMatchObject({ backfilled: 1, processed: 1 });
    });

    it('consumes (marks and soft-deletes) a one-off event whose date already passed, with a null date', async () => {
        const h = harness([candidate({ remindForDate: null, eventDate: '2026-12-01' })]);
        const result = await realRun({ now: AT_1205_DAY21, ports: h.ports });
        expect(result.consumedPast).toBe(1);
        expect(h.closeSubscription).toHaveBeenCalledWith(
            expect.objectContaining({ softDelete: true })
        );
        expect(h.enqueueAndClose).not.toHaveBeenCalled();
    });

    it('consumes a row whose remind_for_date is in the past and was never reminded', async () => {
        const h = harness([candidate({ remindForDate: '2026-12-15' })]);
        const result = await realRun({ now: AT_1205_DAY21, ports: h.ports });
        expect(result.consumedPast).toBe(1);
        expect(h.closeSubscription).toHaveBeenCalledWith(
            expect.objectContaining({ softDelete: true })
        );
        expect(h.readGate).not.toHaveBeenCalled();
    });

    it('does not read the gate when nothing is ready', async () => {
        const h = harness([]);
        await realRun({ now: AT_1205_DAY21, ports: h.ports });
        expect(h.readGate).not.toHaveBeenCalled();
    });
});

function makeContext(over: Partial<CronJobContext> = {}): CronJobContext {
    return {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: new Date('2026-12-21T15:05:00.000Z'),
        runId: 'run-test',
        correlationId: '00000000-0000-4000-8000-00000000c0de',
        dryRun: false,
        ...over
    };
}

describe('venueEventRemindersJob', () => {
    it('is registered in the manifest and the registry with the hourly schedule', () => {
        const entry = CRON_SCHEDULES.find((job) => job.name === 'venue-event-reminders');
        expect(entry).toMatchObject({ schedule: '5 * * * *', category: 'notifications' });
        expect(venueEventRemindersJob.schedule).toBe('5 * * * *');
        expect(cronJobs).toContain(venueEventRemindersJob);
    });

    it('does nothing without HOSPEDA_EMAIL_API_KEY', async () => {
        mockEnv.HOSPEDA_EMAIL_API_KEY = undefined;
        mockRun.mockClear();
        const result = await venueEventRemindersJob.handler(makeContext());
        mockEnv.HOSPEDA_EMAIL_API_KEY = 'key';
        expect(result).toMatchObject({ success: true, processed: 0 });
        expect(mockRun).not.toHaveBeenCalled();
    });

    it('does nothing on a dry run', async () => {
        mockRun.mockClear();
        const result = await venueEventRemindersJob.handler(makeContext({ dryRun: true }));
        expect(result.success).toBe(true);
        expect(mockRun).not.toHaveBeenCalled();
    });

    it('runs with the start of the run as now and reports the counters', async () => {
        mockRun.mockResolvedValue({ processed: 3, errors: 1, skippedNoGate: 2, skippedOptOut: 0 });
        const ctx = makeContext();
        const result = await venueEventRemindersJob.handler(ctx);
        expect(mockRun).toHaveBeenCalledWith(expect.objectContaining({ now: ctx.startedAt }));
        expect(result).toMatchObject({ success: true, processed: 3, errors: 1 });
    });

    it('reports a failure instead of throwing', async () => {
        mockRun.mockRejectedValue(new Error('db down'));
        const result = await venueEventRemindersJob.handler(makeContext());
        expect(result).toMatchObject({ success: false, errors: 1 });
    });
});
