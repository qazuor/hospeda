/**
 * The host disconnects a calendar while its sync is running (HOS-4082).
 *
 * A disconnect only turns the connection off and keeps its credential. Days imported after it
 * would block the listing forever: no later sync updates or frees them. The rows, the vault
 * and the locks are real; only the two providers are fake.
 */
import {
    accommodationCalendarSync,
    accommodationCalendarSyncModel,
    accommodationOccupancyModel,
    eq,
    getDb,
    sql
} from '@repo/db';
import { OccupancySourceEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { saveGoogleConnection } from '../../../src/services/google-calendar/google-calendar-credential.repository';
import { syncAccommodationCalendar } from '../../../src/services/google-calendar/google-calendar-sync.service';
import { syncAccommodationIcalCalendar } from '../../../src/services/ical-calendar/ical-calendar-sync.service';
import { saveIcalConnection } from '../../../src/services/ical-calendar/ical-credential.repository';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { createOwner } from '../listing-publication/publication-routes.helpers';
import { ensureVaultKey, seedCommonListing } from './unit-calendars.helpers';

const feed = vi.hoisted(() => ({ read: async (): Promise<string> => '' }));
vi.mock('@repo/utils/safe-fetch', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    safeExternalFetch: async () => ({
        ok: true,
        status: 200,
        finalUrl: 'https://feed.example.test/a.ics',
        body: await feed.read()
    })
}));

const { GOOGLE_CALENDAR, AIRBNB } = OccupancySourceEnum;

let ownerId: string;
let accommodationId: string;
/** The stays both providers answer with; the first one starts in ten days, one night each. */
let stays: string[];
/** Runs while the provider is being asked, once the sync already read its credential. */
let whileAsking: () => Promise<void>;

const day = (offset: number) =>
    new Date(Date.now() + (10 + offset) * 86_400_000).toISOString().slice(0, 10);

const google = async (url: string): Promise<Response> => {
    if (!url.startsWith('https://www.googleapis.com/calendar/v3/')) {
        throw new Error('Unexpected outbound request');
    }
    if (!url.includes('/events')) return Response.json({ id: 'main@example.test' });
    await whileAsking();
    return Response.json({
        items: stays.map((id, index) => ({
            id,
            start: { date: day(index) },
            end: { date: day(index + 1) }
        }))
    });
};

const ics = async (): Promise<string> => {
    await whileAsking();
    const compact = (offset: number) => day(offset).replaceAll('-', '');
    return [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//test//EN',
        ...stays.flatMap((uid, index) => [
            'BEGIN:VEVENT',
            `UID:${uid}`,
            `DTSTART;VALUE=DATE:${compact(index)}`,
            `DTEND;VALUE=DATE:${compact(index + 1)}`,
            'SUMMARY:Reserved',
            'END:VEVENT'
        ]),
        'END:VCALENDAR'
    ].join('\r\n');
};

const connectGoogle = () =>
    saveGoogleConnection({
        accommodationId,
        unitId: null,
        externalCalendarId: 'primary',
        accessToken: 'access',
        refreshToken: 'refresh',
        tokenExpiresAt: new Date(Date.now() + 3_600_000),
        createdById: ownerId
    });

const connectIcal = () =>
    saveIcalConnection({
        accommodationId,
        unitId: null,
        provider: AIRBNB,
        feedUrl: 'https://feed.example.test/a.ics',
        createdById: ownerId
    });

const readRow = async () => {
    const [row] = await getDb()
        .select()
        .from(accommodationCalendarSync)
        .where(eq(accommodationCalendarSync.accommodationId, accommodationId));
    if (row === undefined) throw new Error('The connection is gone');
    return row;
};

const importedEvents = async () =>
    (await accommodationOccupancyModel.findByAccommodation({ accommodationId }))
        .map(({ externalEventId }) => externalEventId)
        .sort();

beforeAll(async () => {
    ensureVaultKey();
    await testDb.setup();
    validateApiEnv();
});

afterAll(async () => {
    await testDb.teardown();
});

beforeEach(async () => {
    await getDb().delete(accommodationCalendarSync);
    ownerId = (await createOwner()).id;
    accommodationId = await seedCommonListing({ ownerId });
    stays = ['before'];
    whileAsking = async () => undefined;
    feed.read = ics;
    vi.stubGlobal('fetch', async (url: string | URL) => google(String(url)));
});

afterEach(() => {
    vi.unstubAllGlobals();
});

const providers = [
    [
        GOOGLE_CALENDAR,
        connectGoogle,
        () => syncAccommodationCalendar({ accommodationId, unitId: null })
    ],
    [
        AIRBNB,
        connectIcal,
        () => syncAccommodationIcalCalendar({ accommodationId, unitId: null, provider: AIRBNB })
    ]
] as const;

it.each(
    providers
)('%s: a sync that finishes after the disconnect imports nothing', async (_provider, connect, sync) => {
    await connect();
    expect(await sync()).toMatchObject({ status: 'ok' });
    const { id } = await readRow();

    stays = ['before', 'after'];
    whileAsking = async () => {
        await accommodationCalendarSyncModel.deactivate({ connectionId: id });
    };

    expect(await sync()).toMatchObject({ status: 'skipped' });
    expect(await importedEvents()).toEqual(['before']);
    expect(await readRow()).toMatchObject({ isActive: false });
});

it.each(
    providers
)('%s: a sync that waits for an uncommitted disconnect imports nothing', async (_provider, connect, sync) => {
    await connect();
    expect(await sync()).toMatchObject({ status: 'ok' });
    const { id } = await readRow();
    stays = ['before', 'after'];

    // The disconnect holds the row in one database connection; the sync reaches its write in
    // another one and has to wait for it.
    let late: ReturnType<typeof sync> | undefined;
    await getDb().transaction(async (tx) => {
        await accommodationCalendarSyncModel.deactivate({ connectionId: id }, tx);
        const own = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
        const disconnecting = Number(own.rows[0]?.pid);
        late = sync();
        await vi.waitFor(
            async () => {
                const { rows } = await getDb().execute<{ pid: number }>(sql`
                    SELECT pid FROM pg_stat_activity
                    WHERE ${disconnecting}::int = ANY(pg_blocking_pids(pid))
                `);
                expect(rows).toHaveLength(1);
                expect(Number(rows[0]?.pid)).not.toBe(disconnecting);
            },
            { timeout: 5000, interval: 25 }
        );
    });
    const disconnected = await readRow();

    expect(await late).toMatchObject({ status: 'skipped' });
    expect(await importedEvents()).toEqual(['before']);
    expect(disconnected.isActive).toBe(false);
    expect(await readRow()).toEqual(disconnected);
});
