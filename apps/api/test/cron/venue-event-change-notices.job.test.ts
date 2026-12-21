/**
 * venue-event-change-notices (HOS-2269): the decision algorithm against fake
 * ports (AC-1 to AC-4, AC-10 to AC-12, AC-16, AC-17, the plan gate) and the job
 * wrapper (dry run, no API key, failure, manifest and registry).
 *
 * Times: Argentina is UTC-3. `NOW` is Sunday 2026-12-20 12:00 in Buenos Aires.
 */

import { describe, expect, it, vi } from 'vitest';
import type { CronJobContext } from '../../src/cron/types';

const { mockEnv, mockRun } = vi.hoisted(() => ({
    mockEnv: {
        HOSPEDA_EMAIL_API_KEY: 'key' as string | undefined,
        HOSPEDA_NEWSLETTER_HMAC_SECRET: 'test-secret-with-at-least-thirty-two-chars'
    },
    mockRun: vi.fn()
}));

vi.mock('../../src/utils/env.js', () => ({ env: mockEnv }));
vi.mock(
    '../../src/utils/venue-notifications/venue-event-change-notices.js',
    async (importOriginal) => ({
        ...(await importOriginal<
            typeof import('../../src/utils/venue-notifications/venue-event-change-notices')
        >()),
        runVenueEventChangeNotices: mockRun
    })
);
vi.mock('../../src/utils/venue-notifications/venue-event-change-notices.ports.js', () => ({
    createDefaultVenueEventChangeNoticePorts: vi.fn(() => ({}))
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

import { venueEventChangeNoticesJob } from '../../src/cron/jobs/venue-event-change-notices.job';
import { cronJobs } from '../../src/cron/registry';
import { CRON_SCHEDULES } from '../../src/cron/schedules.manifest';
import { verifyVenueEventRearmToken } from '../../src/utils/venue-notifications/unsubscribe-token';
import type {
    ChangeCandidateEvent,
    ChangeRecipient,
    ChangeSubscriber,
    EnqueueChangeNoticeInput,
    VenueEventChangeNoticePorts
} from '../../src/utils/venue-notifications/venue-event-change-notices';

// The wrapper tests mock the module; the algorithm tests need the real one.
const {
    runVenueEventChangeNotices: realRun,
    VENUE_EVENT_CHANGE_COOLDOWN_MS,
    VENUE_EVENT_CHANGE_DEBOUNCE_MS
} = await vi.importActual<
    typeof import('../../src/utils/venue-notifications/venue-event-change-notices')
>('../../src/utils/venue-notifications/venue-event-change-notices');

const NOW = new Date('2026-12-20T15:00:00.000Z');
const MIN = 60_000;
const HOUR = 3_600_000;
const SUB_ID = '11111111-1111-4111-8111-111111111111';

const SNAPSHOT = {
    recurrence: 'weekly',
    date: null,
    weekday: 5,
    startTime: '21:00',
    endTime: null,
    suspendedForDate: null
};

function event(over: Partial<ChangeCandidateEvent> = {}): ChangeCandidateEvent {
    return {
        eventId: 'event-1',
        title: 'Viernes de jazz',
        recurrence: 'weekly',
        date: null,
        weekday: 5,
        startTime: '22:00:00', // moved from 21:00
        endTime: null,
        suspendedForDate: null,
        isActive: true,
        notifiedSnapshot: { ...SNAPSHOT },
        changeTouchedAt: new Date(NOW.getTime() - 20 * MIN),
        lastChangeNoticeAt: null,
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
    readonly ports: VenueEventChangeNoticePorts;
    readonly enqueued: EnqueueChangeNoticeInput[];
    readonly settled: { snapshot: unknown; lastChangeNoticeAt: Date | null }[];
    readonly cleared: { count: number };
    readonly readGate: ReturnType<typeof vi.fn>;
    readonly listCandidateEventIds: ReturnType<typeof vi.fn>;
    readonly lockCutoffs: Date[];
}

function harness(
    events: readonly ChangeCandidateEvent[],
    over: {
        subscribers?: number;
        gate?: (venues: readonly { id: string }[]) => Map<string, boolean>;
        optOut?: ReadonlySet<string>;
        recipient?: ChangeRecipient | null;
        enqueued?: boolean;
        locked?: ReadonlySet<string>;
        failOn?: ReadonlySet<string>;
    } = {}
): Harness {
    const enqueued: EnqueueChangeNoticeInput[] = [];
    const settled: { snapshot: unknown; lastChangeNoticeAt: Date | null }[] = [];
    const cleared = { count: 0 };
    const lockCutoffs: Date[] = [];
    const readGate = vi.fn(async ({ venues }: { venues: readonly { id: string }[] }) =>
        over.gate ? over.gate(venues) : new Map(venues.map((v) => [v.id, true] as const))
    );
    const listCandidateEventIds = vi.fn(async () => events.map((e) => e.eventId));
    const subscribers: ChangeSubscriber[] = Array.from(
        { length: over.subscribers ?? 3 },
        (_, index) => ({ userId: `user-${index + 1}`, subscriptionId: SUB_ID })
    );
    const recipient: ChangeRecipient | null =
        over.recipient === undefined
            ? { email: 'ana@example.test', locale: 'es', deleted: false }
            : over.recipient;
    const ports: VenueEventChangeNoticePorts = {
        listCandidateEventIds,
        withLockedEvent: async ({ eventId, cutoff }, fn) => {
            lockCutoffs.push(cutoff);
            if (over.locked?.has(eventId)) return null;
            if (over.failOn?.has(eventId)) throw new Error('boom');
            const found = events.find((e) => e.eventId === eventId);
            if (!found) return null;
            return fn({
                event: found,
                listSubscribers: async () => ({ subscribers, nextAfterId: null }),
                enqueue: async (mail) => {
                    enqueued.push(mail);
                    return { enqueued: over.enqueued ?? true };
                },
                settle: async (value) => {
                    settled.push(value);
                },
                clearTouched: async () => {
                    cleared.count++;
                }
            });
        },
        readGate,
        readRecipients: async ({ userIds }) =>
            new Map(recipient ? userIds.map((id) => [id, recipient] as const) : []),
        shouldSend: async ({ userId }) => !over.optOut?.has(userId)
    };
    return { ports, enqueued, settled, cleared, readGate, listCandidateEventIds, lockCutoffs };
}

const run = (h: Harness) => realRun({ now: NOW, ports: h.ports });

describe('runVenueEventChangeNotices: when a notice leaves', () => {
    it('AC-1: queues one mail per subscriber with the old and the new hour and advances the snapshot', async () => {
        const h = harness([event()]);

        const result = await run(h);

        expect(result).toMatchObject({ considered: 1, notified: 1, enqueued: 3, errors: 0 });
        expect(h.enqueued.map((m) => m.userId)).toStrictEqual(['user-1', 'user-2', 'user-3']);
        expect(h.enqueued[0]?.payload).toMatchObject({
            kind: 'rescheduled',
            venueName: 'Parador',
            before: { startTime: '21:00' },
            after: { startTime: '22:00' },
            suspendedForDate: null
        });
        expect(h.settled).toStrictEqual([
            {
                snapshot: expect.objectContaining({ startTime: '22:00' }),
                lastChangeNoticeAt: NOW
            }
        ]);
    });

    it('asks only for edits older than the 15 minute silence window (and locks with the same cutoff)', async () => {
        const h = harness([event()]);

        await run(h);

        const cutoff = new Date(NOW.getTime() - VENUE_EVENT_CHANGE_DEBOUNCE_MS);
        expect(VENUE_EVENT_CHANGE_DEBOUNCE_MS).toBe(15 * MIN);
        expect(h.listCandidateEventIds).toHaveBeenCalledWith({ cutoff, limit: expect.any(Number) });
        expect(h.lockCutoffs).toStrictEqual([cutoff]);
    });

    it('HOS-2269: a PARKED event announces nothing and advances the snapshot in silence', async () => {
        const h = harness([event({ isActive: false })]);

        const result = await run(h);

        expect(result).toMatchObject({ parked: 1, notified: 0, enqueued: 0, errors: 0 });
        expect(h.enqueued).toStrictEqual([]);
        expect(h.readGate).not.toHaveBeenCalled();
        expect(h.settled).toStrictEqual([
            { snapshot: expect.objectContaining({ startTime: '22:00' }), lastChangeNoticeAt: null }
        ]);
    });

    it('HOS-2269: the same change on an active event is announced (control)', async () => {
        const h = harness([event({ isActive: true })]);

        const result = await run(h);

        expect(result).toMatchObject({ parked: 0, notified: 1, enqueued: 3 });
    });

    it('AC-4: back at the snapshot sends nothing and clears the stamp', async () => {
        const h = harness([event({ startTime: '21:00:00' })]);

        const result = await run(h);

        expect(result).toMatchObject({ unchanged: 1, enqueued: 0 });
        expect(h.enqueued).toStrictEqual([]);
        expect(h.cleared.count).toBe(1);
        expect(h.settled).toStrictEqual([]);
    });

    it('AC-10: the dedup key carries the epoch of the last edit, so a second run collides and a new edit does not', async () => {
        const first = harness([event()]);
        const second = harness([event()]);
        const edited = harness([event({ changeTouchedAt: new Date(NOW.getTime() - 18 * MIN) })]);

        await run(first);
        await run(second);
        await run(edited);

        const epoch = Math.floor((NOW.getTime() - 20 * MIN) / 1000);
        expect(first.enqueued[0]?.dedupKey).toContain(`change:${epoch}`);
        expect(first.enqueued.map((m) => m.dedupKey)).toStrictEqual(
            second.enqueued.map((m) => m.dedupKey)
        );
        expect(edited.enqueued[0]?.dedupKey).not.toBe(first.enqueued[0]?.dedupKey);
        // One key per subscriber.
        expect(new Set(first.enqueued.map((m) => m.dedupKey)).size).toBe(3);
    });

    it('counts a dedup collision as deduped, not as a second mail', async () => {
        const h = harness([event()], { enqueued: false });

        const result = await run(h);

        expect(result).toMatchObject({ enqueued: 0, deduped: 3 });
    });
});

describe('runVenueEventChangeNotices: cooldown (AC-11, AC-16)', () => {
    it('AC-11: a pure reschedule inside the 2 hour cooldown waits, untouched', async () => {
        const h = harness([event({ lastChangeNoticeAt: new Date(NOW.getTime() - HOUR) })]);

        const result = await run(h);

        expect(VENUE_EVENT_CHANGE_COOLDOWN_MS).toBe(2 * HOUR);
        expect(result).toMatchObject({ coolingDown: 1, enqueued: 0 });
        expect(h.enqueued).toStrictEqual([]);
        expect(h.settled).toStrictEqual([]);
        expect(h.cleared.count).toBe(0);
        expect(h.readGate).not.toHaveBeenCalled();
    });

    it('AC-11: after the cooldown the accumulated state goes out', async () => {
        const h = harness([event({ lastChangeNoticeAt: new Date(NOW.getTime() - 3 * HOUR) })]);

        const result = await run(h);

        expect(result).toMatchObject({ enqueued: 3 });
    });

    it('AC-16: a suspension ignores the cooldown', async () => {
        const h = harness([
            event({
                startTime: '21:00:00',
                suspendedForDate: '2026-12-25',
                lastChangeNoticeAt: new Date(NOW.getTime() - 30 * MIN)
            })
        ]);

        const result = await run(h);

        expect(result).toMatchObject({ enqueued: 3, coolingDown: 0 });
        expect(h.enqueued[0]?.payload).toMatchObject({
            kind: 'suspended',
            suspendedForDate: '2026-12-25'
        });
    });

    it('HOS-2267 OQ-6: the suspension of a weekly event carries a re-arm link that dies when the next date starts', async () => {
        const h = harness([event({ startTime: '21:00:00', suspendedForDate: '2026-12-25' })]);

        await run(h);

        const payload = h.enqueued[0]?.payload as { rearmToken?: string };
        expect(payload.rearmToken).toEqual(expect.any(String));
        const verified = verifyVenueEventRearmToken({
            token: payload.rearmToken ?? '',
            now: NOW,
            secret: mockEnv.HOSPEDA_NEWSLETTER_HMAC_SECRET
        });
        // The next Friday after the suspended 2026-12-25, 21:00 in Buenos Aires.
        expect(verified).toEqual({
            ok: true,
            id: SUB_ID,
            expiresAt: new Date('2027-01-02T00:00:00.000Z')
        });
    });

    it('HOS-2267 OQ-6: a reschedule, a resumption and a one-off suspension carry no re-arm link', async () => {
        const rescheduled = harness([event()]);
        const resumed = harness([
            event({
                startTime: '21:00:00',
                suspendedForDate: null,
                notifiedSnapshot: { ...SNAPSHOT, suspendedForDate: '2026-12-25' }
            })
        ]);
        const oneOff = harness([
            event({
                recurrence: 'once',
                date: '2026-12-25',
                weekday: null,
                startTime: '21:00:00',
                suspendedForDate: '2026-12-25',
                notifiedSnapshot: {
                    ...SNAPSHOT,
                    recurrence: 'once',
                    date: '2026-12-25',
                    weekday: null
                }
            })
        ]);

        await run(rescheduled);
        await run(resumed);
        await run(oneOff);

        expect(oneOff.enqueued[0]?.payload).toMatchObject({ kind: 'suspended' });
        for (const h of [rescheduled, resumed, oneOff]) {
            expect(h.enqueued[0]?.payload).not.toHaveProperty('rearmToken');
        }
    });

    it('AC-16: a resumption ignores the cooldown too', async () => {
        const h = harness([
            event({
                startTime: '21:00:00',
                suspendedForDate: null,
                notifiedSnapshot: { ...SNAPSHOT, suspendedForDate: '2026-12-25' },
                lastChangeNoticeAt: new Date(NOW.getTime() - 30 * MIN)
            })
        ]);

        const result = await run(h);

        expect(result).toMatchObject({ enqueued: 3, coolingDown: 0 });
        expect(h.enqueued[0]?.payload).toMatchObject({ kind: 'resumed', suspendedForDate: null });
    });

    it('a suspension that also moved the hour reads as suspended, not as a reschedule', async () => {
        const h = harness([
            event({
                suspendedForDate: '2026-12-25',
                lastChangeNoticeAt: new Date(NOW.getTime() - 30 * MIN)
            })
        ]);

        await run(h);

        expect(h.enqueued[0]?.payload).toMatchObject({
            kind: 'suspended',
            before: { startTime: '21:00' },
            after: { startTime: '22:00' }
        });
    });
});

describe('runVenueEventChangeNotices: the plan gate (AC-12)', () => {
    it('gate false: nothing is queued and the snapshot advances in silence', async () => {
        const h = harness([event()], {
            gate: (venues) => new Map(venues.map((v) => [v.id, false]))
        });

        const result = await run(h);

        expect(result).toMatchObject({ noGate: 1, enqueued: 0 });
        expect(h.enqueued).toStrictEqual([]);
        expect(h.settled).toStrictEqual([
            { snapshot: expect.objectContaining({ startTime: '22:00' }), lastChangeNoticeAt: null }
        ]);
    });

    it('an EMPTY gate map is a no: nothing is queued and the snapshot advances', async () => {
        const h = harness([event()], { gate: () => new Map() });

        const result = await run(h);

        expect(result).toMatchObject({ noGate: 1, enqueued: 0 });
        expect(h.enqueued).toStrictEqual([]);
        expect(h.settled).toHaveLength(1);
    });

    it('gate true: the notices are queued', async () => {
        const h = harness([event()], {
            gate: (venues) => new Map(venues.map((v) => [v.id, true]))
        });

        const result = await run(h);

        expect(result).toMatchObject({ noGate: 0, enqueued: 3 });
        expect(h.enqueued).toHaveLength(3);
    });

    it('is read right before enqueueing, once per event, with that event venue', async () => {
        const h = harness([event()]);

        await run(h);

        expect(h.readGate).toHaveBeenCalledTimes(1);
        expect(h.readGate).toHaveBeenCalledWith({
            venues: [expect.objectContaining({ id: 'venue-1', ownerId: 'owner-1' })]
        });
    });
});

describe('runVenueEventChangeNotices: the rest of the rules', () => {
    it('a finished one-off event advances the snapshot without a mail or a gate read', async () => {
        const over = {
            recurrence: 'once' as const,
            date: '2026-12-01',
            weekday: null,
            notifiedSnapshot: { ...SNAPSHOT, recurrence: 'once', date: '2026-12-01', weekday: null }
        };
        const h = harness([event(over)]);

        const result = await run(h);

        expect(result).toMatchObject({ finished: 1, enqueued: 0 });
        expect(h.readGate).not.toHaveBeenCalled();
        expect(h.settled).toHaveLength(1);
    });

    it('skips an opted-out user and a user without an address, mailing the rest', async () => {
        const h = harness([event()], { optOut: new Set(['user-2']) });

        const result = await run(h);

        expect(result).toMatchObject({ enqueued: 2, skippedOptOut: 1 });
        expect(h.enqueued.map((m) => m.userId)).toStrictEqual(['user-1', 'user-3']);

        const noAddress = harness([event()], {
            recipient: { email: null, locale: 'es', deleted: false }
        });
        expect(await run(noAddress)).toMatchObject({ enqueued: 0, skippedNoRecipient: 3 });
    });

    it('writes the locale of the recipient into the payload', async () => {
        const h = harness([event()], {
            recipient: { email: 'ana@example.test', locale: 'pt', deleted: false }
        });

        await run(h);

        expect(h.enqueued[0]?.payload).toMatchObject({ locale: 'pt' });
    });

    it('with no subscribers nothing goes out and no cooldown starts', async () => {
        const h = harness([event()], { subscribers: 0 });

        const result = await run(h);

        expect(result).toMatchObject({ notified: 0, enqueued: 0 });
        expect(h.settled).toStrictEqual([
            { snapshot: expect.objectContaining({ startTime: '22:00' }), lastChangeNoticeAt: null }
        ]);
    });

    it('an event another run holds is skipped, and one failing event does not stop the others', async () => {
        const h = harness(
            [event({ eventId: 'e1' }), event({ eventId: 'e2' }), event({ eventId: 'e3' })],
            { locked: new Set(['e1']), failOn: new Set(['e2']) }
        );

        const result = await run(h);

        expect(result).toMatchObject({ considered: 3, skippedLocked: 1, errors: 1, notified: 1 });
    });

    it('a candidate without a readable snapshot is set to its current state, in silence', async () => {
        const h = harness([event({ notifiedSnapshot: null })]);

        const result = await run(h);

        expect(result).toMatchObject({ noSnapshot: 1, enqueued: 0 });
        expect(h.settled).toHaveLength(1);
    });
});

function makeContext(over: Partial<CronJobContext> = {}): CronJobContext {
    return {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: NOW,
        runId: 'run-test',
        correlationId: '00000000-0000-4000-8000-00000000c0de',
        dryRun: false,
        ...over
    };
}

describe('venueEventChangeNoticesJob', () => {
    it('is registered in the manifest and the registry every five minutes', () => {
        const entry = CRON_SCHEDULES.find((job) => job.name === 'venue-event-change-notices');
        expect(entry).toMatchObject({ schedule: '*/5 * * * *', category: 'notifications' });
        expect(venueEventChangeNoticesJob.schedule).toBe('*/5 * * * *');
        expect(cronJobs).toContain(venueEventChangeNoticesJob);
    });

    it('does nothing without HOSPEDA_EMAIL_API_KEY', async () => {
        mockEnv.HOSPEDA_EMAIL_API_KEY = undefined;
        mockRun.mockClear();
        const result = await venueEventChangeNoticesJob.handler(makeContext());
        mockEnv.HOSPEDA_EMAIL_API_KEY = 'key';
        expect(result).toMatchObject({ success: true, processed: 0 });
        expect(mockRun).not.toHaveBeenCalled();
    });

    it('does nothing on a dry run', async () => {
        mockRun.mockClear();
        const result = await venueEventChangeNoticesJob.handler(makeContext({ dryRun: true }));
        expect(result.success).toBe(true);
        expect(mockRun).not.toHaveBeenCalled();
    });

    it('reports the counters of the run', async () => {
        mockRun.mockResolvedValue({
            considered: 5,
            notified: 2,
            enqueued: 6,
            noGate: 1,
            coolingDown: 1,
            errors: 1
        });
        const ctx = makeContext();
        const result = await venueEventChangeNoticesJob.handler(ctx);
        expect(mockRun).toHaveBeenCalledWith(expect.objectContaining({ now: ctx.startedAt }));
        expect(result).toMatchObject({ success: true, processed: 6, errors: 1 });
    });

    it('reports a failure instead of throwing', async () => {
        mockRun.mockRejectedValue(new Error('db down'));
        const result = await venueEventChangeNoticesJob.handler(makeContext());
        expect(result).toMatchObject({ success: false, errors: 1 });
    });
});
