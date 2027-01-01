/**
 * The sweep of many calendars inside the time of one cron job (HOS-4102), with a fake clock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calendarSyncGoogleJob } from '../../src/cron/jobs/calendar-sync-google.job.js';
import { calendarSyncIcalJob } from '../../src/cron/jobs/calendar-sync-ical.job.js';
import type { CronJobContext } from '../../src/cron/types.js';
import {
    type CalendarSyncOutcome,
    runCalendarSyncs,
    sortMostOverdueFirst
} from '../../src/services/calendar-sync/calendar-sync-runner.js';
import { CALENDAR_SECRETS, expectNoCalendarSecret } from '../helpers/calendar-secrets';

const mocks = vi.hoisted(() => ({ findActive: vi.fn(), google: vi.fn(), ical: vi.fn() }));
vi.mock('@repo/db', () => ({
    accommodationCalendarSyncModel: { findAllActiveByProvider: mocks.findActive }
}));
vi.mock('../../src/services/google-calendar/google-calendar-sync.service.js', () => ({
    syncAccommodationCalendar: mocks.google
}));
vi.mock('../../src/services/ical-calendar/ical-calendar-sync.service.js', () => ({
    syncAccommodationIcalCalendar: mocks.ical
}));

/** The limit of both calendar jobs, which the scheduler enforces. */
const JOB_LIMIT_MS = 300_000;
const OK: CalendarSyncOutcome = { status: 'ok' };
const FAILED: CalendarSyncOutcome = { status: 'error', kind: 'fetch_error' };

const connectionsOf = (count: number, prefix = 'c') =>
    Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index}` }));
const inMs = <T>(ms: number, value: T) =>
    new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

/** Counts how many syncs are in flight, and remembers the most there ever were. */
function gauge() {
    const seen = { now: 0, most: 0 };
    const track = async <T>(work: Promise<T>): Promise<T> => {
        seen.now += 1;
        seen.most = Math.max(seen.most, seen.now);
        const value = await work;
        seen.now -= 1;
        return value;
    };
    return { seen, track };
}

/** Runs something to its end on the fake clock, and tells how long it took. */
async function timed<T>(run: () => Promise<T>) {
    const start = Date.now();
    const running = run().then((value) => ({ value, ms: Date.now() - start }));
    await vi.runAllTimersAsync();
    return running;
}

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
});

describe('runCalendarSyncs (HOS-4102)', () => {
    it('AC-7.10: forty dead feeds do not keep 200 healthy ones from finishing', async () => {
        const dead = connectionsOf(40, 'dead');
        const { seen, track } = gauge();

        const { value, ms } = await timed(() =>
            runCalendarSyncs({
                connections: [...dead, ...connectionsOf(200, 'ok')],
                startedAt: new Date(),
                syncOne: ({ connection }) =>
                    track<CalendarSyncOutcome>(
                        connection.id.startsWith('dead') ? inMs(8_000, FAILED) : inMs(1_000, OK)
                    )
            })
        );

        expect(value).toMatchObject({ ok: 200, errors: 40, skipped: 0, deferred: 0 });
        expect(value.failures).toHaveLength(40);
        expect(value.failures).toContain('dead0: fetch_error');
        expect(ms).toBeLessThan(240_000);
        expect(seen.most).toBe(4);
    });

    it('defers the least overdue when the budget ends, counted from the start of the job', async () => {
        const started: string[] = [];
        // The job had already spent two seconds reading the connections.
        const startedAt = new Date(Date.now() - 2_000);

        const { value } = await timed(() =>
            runCalendarSyncs({
                connections: connectionsOf(10),
                startedAt,
                concurrency: 2,
                budgetMs: 5_000,
                syncOne: ({ connection }) => {
                    started.push(connection.id);
                    return inMs(1_000, OK);
                }
            })
        );

        expect(started).toEqual(['c0', 'c1', 'c2', 'c3', 'c4', 'c5']);
        expect(value).toMatchObject({ ok: 6, errors: 0, deferred: 4, failures: [] });
    });

    it('ends within the limit of the job even if no sync ever answers', async () => {
        const { value, ms } = await timed(() =>
            runCalendarSyncs({
                connections: connectionsOf(100),
                startedAt: new Date(),
                syncOne: () => new Promise(() => undefined)
            })
        );

        expect(ms).toBeLessThan(JOB_LIMIT_MS);
        expect(value.errors + value.deferred).toBe(100);
        expect(value.failures[0]).toBe('c0: timeout');
    });

    it('starts nothing in the place of a sync that was given up but is still running', async () => {
        const { seen, track } = gauge();
        const { value } = await timed(() =>
            runCalendarSyncs({
                connections: connectionsOf(12),
                startedAt: new Date(),
                // Longer than the time a sync is given: what a lock of the database does.
                syncOne: () => track(inMs(70_000, OK))
            })
        );

        expect(seen.most).toBe(4);
        expect(value).toMatchObject({ ok: 0, errors: 12, deferred: 0 });
    });

    it('tells a slow sync to stop, and waits for it to record its failure', async () => {
        const { value, ms } = await timed(() =>
            runCalendarSyncs({
                connections: connectionsOf(1),
                startedAt: new Date(),
                syncOne: ({ signal }) =>
                    new Promise((resolve) => {
                        signal.addEventListener('abort', () =>
                            resolve({ status: 'error', kind: 'transient' })
                        );
                    })
            })
        );

        expect(ms).toBe(35_000);
        expect(value.failures).toEqual(['c0: transient']);
    });

    it('a sync that throws is only its own error, and says nothing of the calendar', async () => {
        const { value } = await timed(() =>
            runCalendarSyncs({
                connections: connectionsOf(3),
                startedAt: new Date(),
                syncOne: async ({ connection }) => {
                    if (connection.id === 'c0') throw new TypeError(CALENDAR_SECRETS.address);
                    return OK;
                }
            })
        );

        expect(value).toMatchObject({ ok: 2, errors: 1, failures: ['c0: threw (TypeError)'] });
        expectNoCalendarSecret(value);
    });

    it('connections that always fail do not starve the others across runs', async () => {
        const stored = connectionsOf(12).map(({ id }, index) => ({
            id,
            lastSyncAt: null as Date | null,
            fails: index < 4,
            synced: 0
        }));

        for (let run = 0; run < 3; run += 1) {
            await timed(() =>
                runCalendarSyncs({
                    connections: sortMostOverdueFirst({ connections: stored }),
                    startedAt: new Date(),
                    concurrency: 4,
                    budgetMs: 1_000,
                    // Like the services: a run stamps when it began, also when it fails.
                    syncOne: async ({ connection }) => {
                        connection.lastSyncAt = new Date();
                        connection.synced += 1;
                        return inMs(1_000, connection.fails ? FAILED : OK);
                    }
                })
            );
        }

        expect(stored.map(({ synced }) => synced)).toEqual(Array(12).fill(1));
    });
});

describe('sortMostOverdueFirst', () => {
    it('never synced first, then the oldest, and the id breaks a tie', () => {
        const at = (id: string, day: string | null) => ({
            id,
            lastSyncAt: day === null ? null : new Date(day)
        });
        const connections = [
            at('d', '2026-12-02'),
            at('c', '2026-12-01'),
            at('b', null),
            at('e', '2026-12-01'),
            at('a', null)
        ];

        const sorted = sortMostOverdueFirst({ connections });

        expect(sorted.map(({ id }) => id)).toEqual(['a', 'b', 'c', 'e', 'd']);
        expect(connections[0]?.id).toBe('d');
    });
});

describe('the two calendar jobs', () => {
    const context = (): CronJobContext => ({
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: new Date(),
        runId: 'run-hos-4102',
        correlationId: '00000000-0000-4000-8000-000000004102',
        dryRun: false
    });
    const activeOf = (provider: string, count: number, lastSyncAt: Date | null = null) =>
        connectionsOf(count, provider).map(({ id }) => ({
            id,
            accommodationId: id,
            unitId: `unit-${id}`,
            lastSyncAt
        }));

    it('never have more than eight syncs in flight between them', async () => {
        const { seen, track } = gauge();
        mocks.findActive.mockImplementation(async ({ provider }) => activeOf(provider, 20));
        mocks.google.mockImplementation(() => track(inMs(1_000, { status: 'skipped' })));
        mocks.ical.mockImplementation(() => track(inMs(1_000, { status: 'skipped' })));

        await timed(() =>
            Promise.all([
                calendarSyncGoogleJob.handler(context()),
                calendarSyncIcalJob.handler(context())
            ])
        );

        expect(mocks.google).toHaveBeenCalledTimes(20);
        expect(mocks.ical).toHaveBeenCalledTimes(60);
        expect(seen.most).toBe(8);
    });

    it('iCal goes by how overdue each one is, not by provider', async () => {
        const days: Record<string, string> = {
            AIRBNB: '2026-12-03',
            BOOKING: '2026-12-01',
            OTHER: '2026-12-02'
        };
        mocks.findActive.mockImplementation(async ({ provider }) =>
            activeOf(provider, 1, new Date(days[provider] ?? 0))
        );
        mocks.ical.mockResolvedValue({ status: 'ok', inserted: 1, removed: 0 });

        const { value } = await timed(() => calendarSyncIcalJob.handler(context()));

        expect(mocks.ical.mock.calls.map(([{ provider }]) => provider)).toEqual([
            'BOOKING',
            'OTHER',
            'AIRBNB'
        ]);
        expect(value.details).toEqual({
            ok: 3,
            errors: 0,
            skipped: 0,
            deferred: 0,
            inserted: 3,
            removed: 0,
            failures: []
        });
    });

    it.each([
        ['Google', calendarSyncGoogleJob, mocks.google],
        ['iCal', calendarSyncIcalJob, mocks.ical]
    ])('%s reports what it deferred, which is not an error', async (_name, job, sync) => {
        mocks.findActive.mockImplementation(async ({ provider }) =>
            activeOf(provider, provider === 'BOOKING' || provider === 'OTHER' ? 0 : 50)
        );
        sync.mockImplementation(() => inMs(30_000, { status: 'skipped' }));

        const { value, ms } = await timed(() => job.handler(context()));

        expect(ms).toBeLessThan(JOB_LIMIT_MS);
        // Eight rounds of four.
        expect(value).toMatchObject({
            success: true,
            errors: 0,
            details: { skipped: 32, deferred: 18, failures: [] }
        });
    });

    it('logs which connection failed and why, without the message of the failure', async () => {
        mocks.findActive.mockImplementation(async ({ provider }) =>
            provider === 'AIRBNB' ? activeOf(provider, 1) : []
        );
        mocks.ical.mockResolvedValue({
            ...FAILED,
            message: `cannot read ${CALENDAR_SECRETS.address}`
        });
        const ctx = context();

        const { value } = await timed(() => calendarSyncIcalJob.handler(ctx));

        expect(value.details?.failures).toEqual(['AIRBNB0: fetch_error']);
        expect(ctx.logger.warn).toHaveBeenCalled();
        expectNoCalendarSecret([value, vi.mocked(ctx.logger.warn).mock.calls]);
    });
});
