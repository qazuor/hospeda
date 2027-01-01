/**
 * Two syncs of one connection that overlap (HOS-4102).
 *
 * A run that began before and ends after another one must not hide what that one recorded, be it
 * an error or a success, nor warn the owner. The rows and the locks are real; only the providers
 * and the sending of the email are fake.
 */
import {
    accommodationCalendarSync,
    accommodationCalendarSyncModel,
    accommodationOccupancy,
    accommodationOccupancyModel,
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

type Answer = 'works' | 'fails';
const fakes = vi.hoisted(() => ({
    answer: async (): Promise<'works' | 'fails'> => 'works',
    send: vi.fn(async (_payload: unknown) => undefined)
}));
vi.mock('@repo/utils/safe-fetch', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    safeExternalFetch: async () =>
        (await fakes.answer()) === 'works'
            ? { ok: true, status: 200, body: 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR' }
            : { ok: false, status: 0, error: 'unreachable', blocked: true }
}));
vi.mock('../../../src/utils/notification-helper', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    sendNotification: fakes.send
}));

const { AIRBNB } = OccupancySourceEnum;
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

const pause = () => new Promise((resolve) => setTimeout(resolve, 5));

/** Checks how many emails went out. They are sent in the background, hence the wait. */
async function expectEmails(count: number): Promise<void> {
    await vi.waitFor(() => expect(fakes.send.mock.calls.length).toBeGreaterThanOrEqual(count));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fakes.send).toHaveBeenCalledTimes(count);
}

/** Starts a sync and waits until it asks the provider. */
async function startRun(sync: () => Promise<{ readonly status: string }>) {
    const request = heldRequest();
    requests.push(request);
    const result = sync();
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
        return (await fakes.answer()) === 'works'
            ? Response.json({ items: [] })
            : new Response('', { status: 503 });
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
            ['success', 'works', 'fails', 'ERROR'],
            ['failure', 'fails', 'works', 'OK']
        ] as const)('a late %s does not hide the new run', async (_late, old, fresh, status) => {
            await provider.connect();
            const late = await startRun(provider.sync);
            await change();
            const current = await startRun(provider.sync);
            await current.finish(fresh);
            const recorded = await readRow();
            expect(recorded.lastSyncStatus).toBe(status);

            expect(await late.finish(old)).toBe('skipped');

            expect(await readRow()).toEqual(recorded);
            await expectEmails(provider === ical && fresh === 'fails' ? 1 : 0);
        });

        it('a change between the days and the outcome leaves it pending', async () => {
            await provider.connect();
            const original = accommodationOccupancyModel.replaceFutureSyncOccupancy.bind(
                accommodationOccupancyModel
            );
            vi.spyOn(
                accommodationOccupancyModel,
                'replaceFutureSyncOccupancy'
            ).mockImplementationOnce(async (...args) => {
                const written = await original(...args);
                await change();
                return written;
            });

            expect(await (await startRun(provider.sync)).finish('works')).toBe('skipped');

            expect(await readRow()).toMatchObject({ lastSyncStatus: 'PENDING', lastSyncAt: null });
        });
    });

    describe.each(Object.entries(PROVIDERS))('%s, without any change', (_name, provider) => {
        it.each([
            ['success', 'works', 'fails', 'ERROR'],
            ['failure', 'fails', 'works', 'OK']
        ] as const)('a %s of the first run that ends last says nothing', async (...row) => {
            const [, first, second, status] = row;
            await provider.connect();
            const late = await startRun(provider.sync);
            const current = await startRun(provider.sync);
            await current.finish(second);
            const recorded = await readRow();
            expect(recorded.lastSyncStatus).toBe(status);

            expect(await late.finish(first)).toBe('skipped');

            expect(await readRow()).toEqual(recorded);
            await expectEmails(provider === ical && second === 'fails' ? 1 : 0);
        });

        it('the second run is recorded when the first one ended before it', async () => {
            await provider.connect();
            const first = await startRun(provider.sync);
            const second = await startRun(provider.sync);

            expect(await first.finish('works')).toBe('ok');
            expect(await second.finish('fails')).toBe('error');

            expect((await readRow()).lastSyncStatus).toBe('ERROR');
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
            await vi.waitFor(async () => {
                const { rows } = await getDb().execute(
                    sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
                        WHERE datname = current_database() AND wait_event_type = 'Lock'`
                );
                expect(rows[0]?.waiting).toBe(2);
            });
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
