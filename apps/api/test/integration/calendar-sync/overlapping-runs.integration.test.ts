/**
 * Two syncs of one connection that overlap (HOS-4102).
 *
 * A run that began before and ends after another one must not hide what that one recorded, be it
 * an error or a success, nor warn the owner, nor leave its nights under the outcome of the other.
 * The rows and the locks are real; only the providers and the sending of the email are fake.
 */
import {
    accommodationCalendarSync,
    accommodationCalendarSyncModel,
    accommodationOccupancy,
    eq,
    getDb,
    sql
} from '@repo/db';
import { CalendarEventScopeEnum, OccupancySourceEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveGoogleConnection } from '../../../src/services/google-calendar/google-calendar-credential.repository';
import { syncAccommodationCalendar } from '../../../src/services/google-calendar/google-calendar-sync.service';
import { syncAccommodationIcalCalendar } from '../../../src/services/ical-calendar/ical-calendar-sync.service';
import { saveIcalConnection } from '../../../src/services/ical-calendar/ical-credential.repository';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { createOwner } from '../listing-publication/publication-routes.helpers';
import {
    allowSeveralUnits,
    ensureVaultKey,
    seedCommonListing,
    seedComplex
} from './unit-calendars.helpers';

/** What a provider answers: a version of the calendar, with its own night, or a failure. */
type Answer = 'old' | 'new' | 'fails';
const fakes = vi.hoisted(() => ({
    answer: async (): Promise<'old' | 'new' | 'fails'> => 'old',
    send: vi.fn(async (_payload: unknown) => undefined)
}));
vi.mock('@repo/utils/safe-fetch', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    safeExternalFetch: async () => {
        const version = await fakes.answer();
        return version === 'fails'
            ? { ok: false, status: 0, error: 'unreachable', blocked: true }
            : { ok: true, status: 200, body: icsOf(version) };
    }
}));
vi.mock('../../../src/utils/notification-helper', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    sendNotification: fakes.send
}));

const { AIRBNB } = OccupancySourceEnum;

const inDays = (days: number) =>
    new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
/** The only night each version of the calendar has, and its check-out. */
const NIGHTS = {
    old: { start: inDays(10), end: inDays(11) },
    new: { start: inDays(20), end: inDays(21) }
} as const;

const icsOf = (version: 'old' | 'new'): string =>
    [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//test//EN',
        'BEGIN:VEVENT',
        `UID:${version}`,
        `DTSTART;VALUE=DATE:${NIGHTS[version].start.replaceAll('-', '')}`,
        `DTEND;VALUE=DATE:${NIGHTS[version].end.replaceAll('-', '')}`,
        'SUMMARY:Reserved',
        'END:VEVENT',
        'END:VCALENDAR'
    ].join('\r\n');
let restoreIndexes: () => Promise<void>;
let ownerId: string;
let scope: { accommodationId: string; unitId: string | null };

/** What the provider does with each request, in the order they arrive. */
let requests: ReturnType<typeof heldRequest>[];

/** A request that waits until the test answers it. */
function heldRequest() {
    let arrive: () => void = () => undefined;
    let answer: (value: Answer) => void = () => undefined;
    const arrived = new Promise<void>((resolve) => {
        arrive = resolve;
    });
    const answered = new Promise<Answer>((resolve) => {
        answer = resolve;
    });
    return { arrive, arrived, answer, answered };
}

const readRow = async () => {
    const [row] = await getDb()
        .select()
        .from(accommodationCalendarSync)
        .where(eq(accommodationCalendarSync.accommodationId, scope.accommodationId));
    if (row === undefined) throw new Error('The connection is gone');
    return row;
};

/** The nights the calendar of the scope has now. */
const readNights = async (): Promise<string[]> =>
    (
        await getDb()
            .select({ date: accommodationOccupancy.date })
            .from(accommodationOccupancy)
            .where(eq(accommodationOccupancy.accommodationId, scope.accommodationId))
    ).map(({ date }) => date);

/** Waits until that many queries wait for a lock. */
const untilWaiting = (count: number) =>
    vi.waitFor(async () => {
        const { rows } = await getDb().execute(
            sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock'`
        );
        expect(rows[0]?.waiting).toBe(count);
    });

/** Runs something once, after a sync wrote its nights and before it records its outcome. */
function betweenTheWrites(act: () => Promise<unknown>): void {
    const record = accommodationCalendarSyncModel.updateSyncState.bind(
        accommodationCalendarSyncModel
    );
    vi.spyOn(accommodationCalendarSyncModel, 'updateSyncState').mockImplementationOnce(
        async (...args) => {
            await act();
            return record(...args);
        }
    );
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 5));

/** Checks how many emails went out. They are sent in the background, hence the wait. */
async function expectEmails(count: number): Promise<void> {
    await vi.waitFor(() => expect(fakes.send.mock.calls.length).toBeGreaterThanOrEqual(count));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fakes.send).toHaveBeenCalledTimes(count);
}

/** Starts a sync, at an exact millisecond if given, and waits until it asks the provider. */
async function startRun(sync: () => Promise<{ readonly status: string }>, at?: Date) {
    const request = heldRequest();
    requests.push(request);
    // A run reads the clock before anything else, so only its first step is frozen.
    if (at !== undefined) vi.useFakeTimers({ toFake: ['Date'], now: at });
    const result = sync();
    vi.useRealTimers();
    await request.arrived;
    // The start of a run is stored to the millisecond.
    await pause();
    return {
        finish: async (answer: Answer) => {
            request.answer(answer);
            return (await result).status;
        }
    };
}

const PLACES = ['a common listing', 'a unit'] as const;

const google = {
    connect: () =>
        saveGoogleConnection({
            ...scope,
            externalCalendarId: 'primary',
            accessToken: 'access',
            refreshToken: 'refresh',
            tokenExpiresAt: new Date(Date.now() + 3_600_000),
            createdById: ownerId
        }),
    sync: () => syncAccommodationCalendar(scope)
};
const ical = {
    connect: (address = 'a') =>
        saveIcalConnection({
            ...scope,
            provider: AIRBNB,
            feedUrl: `https://feed.example.test/${address}.ics`,
            createdById: ownerId
        }),
    sync: () => syncAccommodationIcalCalendar({ ...scope, provider: AIRBNB })
};
const PROVIDERS = { google, ical } as const;

/** What the owner can change while a run reads, besides disconnecting. */
const CHANGES = {
    'the Google calendar': {
        provider: google,
        change: async () =>
            accommodationCalendarSyncModel.updateExternalCalendarId({
                connectionId: (await readRow()).id,
                externalCalendarId: 'another@example.test'
            })
    },
    'which Google events count': {
        provider: google,
        change: async () =>
            accommodationCalendarSyncModel.updateExternalCalendarId({
                connectionId: (await readRow()).id,
                externalCalendarId: 'primary',
                eventScope: CalendarEventScopeEnum.BUSY_ONLY
            })
    },
    'the iCal address': { provider: ical, change: () => ical.connect('b') }
} as const;

beforeAll(async () => {
    ensureVaultKey();
    await testDb.setup();
    validateApiEnv();
    restoreIndexes = await allowSeveralUnits();
});

afterAll(async () => {
    await restoreIndexes();
    await testDb.teardown();
});

beforeEach(async () => {
    ownerId = (await createOwner()).id;
    requests = [];
    fakes.send.mockClear();
    fakes.answer = async () => {
        const request = requests.shift();
        if (request === undefined) throw new Error('A request nobody expected');
        request.arrive();
        return request.answered;
    };
    vi.stubGlobal('fetch', async (url: string | URL) => {
        if (!String(url).startsWith('https://www.googleapis.com/calendar/v3/')) {
            throw new Error('Unexpected outbound request');
        }
        if (!String(url).includes('/events')) return Response.json({ id: 'main@example.test' });
        const version = await fakes.answer();
        if (version === 'fails') return new Response('', { status: 503 });
        const { start, end } = NIGHTS[version];
        return Response.json({
            items: [{ id: version, start: { date: start }, end: { date: end } }]
        });
    });
});

afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    const { accommodationId } = scope;
    await getDb()
        .delete(accommodationCalendarSync)
        .where(eq(accommodationCalendarSync.accommodationId, accommodationId));
    await getDb()
        .delete(accommodationOccupancy)
        .where(eq(accommodationOccupancy.accommodationId, accommodationId));
});

describe.each(PLACES)('overlapping runs of %s (HOS-4102)', (place) => {
    beforeEach(async () => {
        if (place === 'a unit') {
            const { accommodationId, ceibo } = await seedComplex({ ownerId });
            scope = { accommodationId, unitId: ceibo };
        } else {
            scope = { accommodationId: await seedCommonListing({ ownerId }), unitId: null };
        }
    });

    describe.each(Object.entries(CHANGES))('after changing %s', (_name, { provider, change }) => {
        it.each([
            ['success', 'old', 'fails', 'ERROR', []],
            ['failure', 'fails', 'new', 'OK', [NIGHTS.new.start]],
            ['success', 'old', 'new', 'OK', [NIGHTS.new.start]]
        ] as const)('a late %s (%s) does not hide the new run (%s)', async (...row) => {
            const [, old, fresh, status, nights] = row;
            await provider.connect();
            const late = await startRun(provider.sync);
            await change();
            const current = await startRun(provider.sync);
            await current.finish(fresh);
            const recorded = await readRow();
            expect(recorded.lastSyncStatus).toBe(status);

            expect(await late.finish(old)).toBe('skipped');

            expect(await readRow()).toEqual(recorded);
            expect(await readNights()).toEqual(nights);
            await expectEmails(provider === ical && fresh === 'fails' ? 1 : 0);
        });

        it('a change between the nights and the outcome waits for both', async () => {
            await provider.connect();
            let changed: Promise<unknown> | undefined;
            betweenTheWrites(async () => {
                changed = change();
                await untilWaiting(1);
            });

            expect(await (await startRun(provider.sync)).finish('old')).toBe('ok');
            await changed;

            expect(await readRow()).toMatchObject({
                lastSyncStatus: 'PENDING',
                lastSyncAt: expect.any(Date)
            });
            // And what the connection keeps does not hold back its first sync.
            expect(await (await startRun(provider.sync)).finish('new')).toBe('ok');
            expect(await readNights()).toEqual([NIGHTS.new.start]);
        });
    });

    describe.each(Object.entries(PROVIDERS))('%s, without any change', (_name, provider) => {
        it.each([
            ['success', 'old', 'fails', 'ERROR', []],
            ['failure', 'fails', 'new', 'OK', [NIGHTS.new.start]],
            ['success', 'old', 'new', 'OK', [NIGHTS.new.start]]
        ] as const)('a %s (%s) of the first run that ends last says nothing (%s)', async (...row) => {
            const [, first, second, status, nights] = row;
            await provider.connect();
            const late = await startRun(provider.sync);
            const current = await startRun(provider.sync);
            await current.finish(second);
            const recorded = await readRow();
            expect(recorded.lastSyncStatus).toBe(status);

            expect(await late.finish(first)).toBe('skipped');

            expect(await readRow()).toEqual(recorded);
            expect(await readNights()).toEqual(nights);
            await expectEmails(provider === ical && second === 'fails' ? 1 : 0);
        });

        it('the second run is recorded when the first one ended before it', async () => {
            await provider.connect();
            const first = await startRun(provider.sync);
            const second = await startRun(provider.sync);

            expect(await first.finish('old')).toBe('ok');
            expect(await second.finish('fails')).toBe('error');

            expect((await readRow()).lastSyncStatus).toBe('ERROR');
        });

        it('the first run cannot write its nights before the outcome of the second', async () => {
            await provider.connect();
            const late = await startRun(provider.sync);
            const current = await startRun(provider.sync);
            let lateResult: Promise<string> | undefined;
            betweenTheWrites(async () => {
                lateResult = late.finish('old');
                // It must wait for the second run. If it does not, it ends here.
                await Promise.race([lateResult, untilWaiting(1)]);
            });

            expect(await current.finish('new')).toBe('ok');
            expect(await lateResult).toBe('skipped');

            expect(await readNights()).toEqual([NIGHTS.new.start]);
            expect((await readRow()).lastSyncStatus).toBe('OK');
        });

        it.each([
            ['new', 'fails', 'ok', 'OK', NIGHTS.new.start],
            ['fails', 'new', 'error', 'ERROR', NIGHTS.old.start]
        ] as const)('of two that began at once, the first to save wins (%s, %s)', async (...row) => {
            const [first, second, result, status, night] = row;
            await provider.connect();
            await (await startRun(provider.sync)).finish('old');
            const at = new Date();
            const winner = await startRun(provider.sync, at);
            const loser = await startRun(provider.sync, at);

            expect(await winner.finish(first)).toBe(result);
            const recorded = await readRow();
            expect(recorded).toMatchObject({ lastSyncStatus: status, lastSyncAt: at });
            expect(await loser.finish(second)).toBe('skipped');

            expect(await readRow()).toEqual(recorded);
            expect(await readNights()).toEqual([night]);
            await expectEmails(provider === ical && first === 'fails' ? 1 : 0);
        });

        it.each([
            ['fails', 'error', 'ERROR'],
            ['is refused', 'skipped', 'OK']
        ])('the nights stay as they were if recording the outcome %s', async (...row) => {
            const [how, result, status] = row;
            await provider.connect();
            await (await startRun(provider.sync)).finish('old');
            const run = await startRun(provider.sync);
            const record = vi.spyOn(accommodationCalendarSyncModel, 'updateSyncState');
            if (how === 'fails') record.mockRejectedValueOnce(new Error('connection reset'));
            else record.mockResolvedValueOnce(null);

            expect(await run.finish('new')).toBe(result);

            expect(await readNights()).toEqual([NIGHTS.old.start]);
            expect((await readRow()).lastSyncStatus).toBe(status);
        });
    });

    it('two runs that fail at once send one email', async () => {
        await ical.connect();
        const runs = [await startRun(ical.sync), await startRun(ical.sync)];

        // Both failures arrive at the row while it is held, so both saw it before either wrote.
        const { id } = await readRow();
        let finished: Promise<string[]> | undefined;
        await getDb().transaction(async (tx) => {
            await tx
                .select({ id: accommodationCalendarSync.id })
                .from(accommodationCalendarSync)
                .where(eq(accommodationCalendarSync.id, id))
                .for('update');
            finished = Promise.all(runs.map((run) => run.finish('fails')));
            await untilWaiting(2);
        });
        // The one that began first may be told it is late; neither is lost.
        expect(await finished).toContain('error');

        await expectEmails(1);
    });

    it('a failure of a connection closed or deleted meanwhile is skipped', async () => {
        await ical.connect();
        const closed = await startRun(ical.sync);
        const { id } = await readRow();
        await accommodationCalendarSyncModel.deactivate({ connectionId: id });
        expect(await closed.finish('fails')).toBe('skipped');

        await ical.connect();
        const deleted = await startRun(ical.sync);
        await accommodationCalendarSyncModel.deleteConnection({ connectionId: id });
        expect(await deleted.finish('fails')).toBe('skipped');
        await expectEmails(0);
    });
});
