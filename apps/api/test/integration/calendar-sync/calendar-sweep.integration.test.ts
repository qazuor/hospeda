/**
 * The iCal job over the calendars of several units (HOS-4102): who it syncs, in what order, and
 * the email of a calendar that breaks. The rows are real; only the feeds and the sending of the
 * email are fake.
 */
import {
    accommodationCalendarSync,
    accommodationCalendarSyncModel,
    accommodationOccupancy,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    eq,
    getDb,
    inArray
} from '@repo/db';
import { OccupancySourceEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { calendarSyncIcalJob } from '../../../src/cron/jobs/calendar-sync-ical.job';
import {
    type IcalProvider,
    saveIcalConnection
} from '../../../src/services/ical-calendar/ical-credential.repository';
import { env, validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { createOwner } from '../listing-publication/publication-routes.helpers';
import {
    allowSeveralUnits,
    ensureVaultKey,
    type SeededComplex,
    seedCommonListing,
    seedComplex
} from './unit-calendars.helpers';

const fakes = vi.hoisted(() => ({
    asked: [] as string[],
    broken: new Set<string>(),
    /** The only night of each feed, as `YYYY-MM-DD`. The rest are empty. */
    nights: new Map<string, string>(),
    whileAsking: async (_url: string): Promise<void> => undefined,
    send: vi.fn(async (_payload: Record<string, unknown>) => undefined)
}));
vi.mock('@repo/utils/safe-fetch', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    safeExternalFetch: async ({ url }: { url: string }) => {
        fakes.asked.push(url);
        await fakes.whileAsking(url);
        return fakes.broken.has(url)
            ? { ok: false, status: 0, error: 'unreachable', blocked: true }
            : { ok: true, status: 200, body: icsOf(fakes.nights.get(url)) };
    }
}));
vi.mock('../../../src/utils/notification-helper', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    sendNotification: fakes.send
}));

const { AIRBNB, BOOKING, OTHER } = OccupancySourceEnum;
const addressOf = (name: string) => `https://feed.example.test/${name}.ics?s=synthetic-secret`;

let restoreIndexes: () => Promise<void>;
let ownerId: string;
let complex: SeededComplex;
let listings: string[];

const inDays = (days: number) =>
    new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** A feed with one night, or none. Without a check-out, an all-day event lasts one day. */
const icsOf = (night: string | undefined): string =>
    [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//test//EN',
        ...(night === undefined
            ? []
            : [
                  'BEGIN:VEVENT',
                  `UID:${night}`,
                  `DTSTART;VALUE=DATE:${night.replaceAll('-', '')}`,
                  'SUMMARY:Reserved',
                  'END:VEVENT'
              ]),
        'END:VCALENDAR'
    ].join('\r\n');

/** The nights a unit has now. */
const nightsOf = async (unitId: string): Promise<string[]> =>
    (
        await getDb()
            .select({ date: accommodationOccupancy.date })
            .from(accommodationOccupancy)
            .where(eq(accommodationOccupancy.unitId, unitId))
    ).map(({ date }) => date);

/** Connects a feed named after whoever it belongs to. */
async function connect(
    name: string,
    unitId: string | null,
    { provider = AIRBNB, accommodationId = complex.accommodationId }: ConnectOptions = {}
): Promise<string> {
    await saveIcalConnection({
        accommodationId,
        unitId,
        provider,
        feedUrl: addressOf(name),
        createdById: ownerId
    });
    const row = await accommodationCalendarSyncModel.findByAccommodationAndProvider({
        accommodationId,
        unitId,
        provider
    });
    if (row === null) throw new Error('The connection was not saved');
    return row.id;
}
interface ConnectOptions {
    readonly provider?: IcalProvider;
    readonly accommodationId?: string;
}

const stateOf = async (connectionId: string) =>
    await accommodationCalendarSyncModel.findById(connectionId);

async function sweep() {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const result = await calendarSyncIcalJob.handler({
        logger: log,
        startedAt: new Date(),
        runId: 'run-hos-4102',
        correlationId: crypto.randomUUID(),
        dryRun: false
    });
    return { ...result, logged: JSON.stringify(Object.values(log).map((call) => call.mock.calls)) };
}

/** The emails once the background work of the sync settled. */
async function emails(expected: number): Promise<Record<string, unknown>[]> {
    await vi.waitFor(() => expect(fakes.send.mock.calls.length).toBeGreaterThanOrEqual(expected));
    await new Promise((resolve) => setTimeout(resolve, 50));
    return fakes.send.mock.calls.map(([payload]) => payload);
}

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
    await getDb().delete(accommodationCalendarSync);
    ownerId = (await createOwner()).id;
    complex = await seedComplex({ ownerId, name: 'El Palmar' });
    listings = [complex.accommodationId];
    fakes.asked = [];
    fakes.broken = new Set();
    fakes.nights = new Map();
    fakes.whileAsking = async () => undefined;
    fakes.send.mockClear();
});

afterEach(async () => {
    await getDb()
        .delete(accommodationCalendarSync)
        .where(inArray(accommodationCalendarSync.accommodationId, listings));
    await getDb()
        .delete(accommodationOccupancy)
        .where(inArray(accommodationOccupancy.accommodationId, listings));
});

describe('the email of a broken calendar (AC-7.11)', () => {
    it('names the listing and the unit, once, with a link to the calendar section', async () => {
        const coral = await connect('coral', complex.coral);
        fakes.broken.add(addressOf('coral'));

        const first = await sweep();
        const second = await sweep();

        expect(first).toMatchObject({ success: false, errors: 1 });
        expect(first.details?.failures).toEqual([`${coral}: fetch_error`]);
        expect(second).toMatchObject({ errors: 1 });
        const sent = await emails(1);
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({
            accommodationName: 'El Palmar',
            unitName: 'Coral',
            providerLabel: 'Airbnb',
            reconnectUrl: `${env.HOSPEDA_SITE_URL}/es/mi-cuenta/propiedades/${complex.accommodationId}/editar/calendario?unitId=${complex.coral}#calendar-sync`
        });
        expect(JSON.stringify(first)).not.toContain('feed.example.test');
    });

    it('two units that fail send one each, and a unit that heals warns again', async () => {
        await connect('coral', complex.coral);
        await connect('ceibo', complex.ceibo);
        fakes.broken = new Set([addressOf('coral'), addressOf('ceibo')]);

        await sweep();
        expect((await emails(2)).map(({ unitName }) => unitName).sort()).toEqual([
            'Ceibo',
            'Coral'
        ]);

        fakes.broken.delete(addressOf('coral'));
        await sweep();
        fakes.broken.add(addressOf('coral'));
        await sweep();
        const sent = await emails(3);
        expect(sent).toHaveLength(3);
        expect(sent[2]).toMatchObject({ unitName: 'Coral' });
    });

    it('a common listing gets exactly the email of before', async () => {
        const accommodationId = await seedCommonListing({ ownerId, name: 'Casa del Río' });
        listings.push(accommodationId);
        await connect('casa', null, { accommodationId, provider: BOOKING });
        fakes.broken.add(addressOf('casa'));

        await sweep();

        const [sent, ...rest] = await emails(1);
        expect(rest).toEqual([]);
        expect(sent).toEqual({
            type: 'accommodation_calendar_feed_broken',
            recipientEmail: expect.any(String),
            recipientName: expect.any(String),
            userId: ownerId,
            accommodationName: 'Casa del Río',
            providerLabel: 'Booking.com',
            reconnectUrl: `${env.HOSPEDA_SITE_URL}/es/mi-cuenta/propiedades/${accommodationId}/editar#calendar-sync`
        });
    });
});

describe('who the sweep syncs', () => {
    it('AC-7.15: imports the nights of a stored unit and of one out of service', async () => {
        const db = getDb();
        const stored = await connect('coral', complex.coral);
        const outOfService = await connect('ceibo', complex.ceibo);
        await db
            .update(accommodationUnits)
            .set({ status: 'STORED', storedAt: new Date() })
            .where(eq(accommodationUnits.id, complex.coral));
        await db
            .update(accommodationUnits)
            .set({ outOfService: true })
            .where(eq(accommodationUnits.id, complex.ceibo));

        fakes.nights.set(addressOf('coral'), inDays(10)).set(addressOf('ceibo'), inDays(20));

        expect(await sweep()).toMatchObject({ success: true, processed: 2 });

        expect((await stateOf(stored))?.lastSyncStatus).toBe('OK');
        expect((await stateOf(outOfService))?.lastSyncStatus).toBe('OK');
        expect(await nightsOf(complex.coral)).toEqual([inDays(10)]);
        expect(await nightsOf(complex.ceibo)).toEqual([inDays(20)]);

        // Published again, it is up to date and goes on.
        await db
            .update(accommodationUnits)
            .set({ status: 'PUBLISHED', storedAt: null })
            .where(eq(accommodationUnits.id, complex.coral));
        fakes.nights.set(addressOf('coral'), inDays(11));
        await sweep();
        expect(await nightsOf(complex.coral)).toEqual([inDays(11)]);
    });

    it('a deleted group or unit does not stop the others, nor a connection that goes', async () => {
        const db = getDb();
        const other = await seedComplex({ ownerId, name: 'Los Ceibos' });
        listings.push(other.accommodationId);
        await connect('coral', complex.coral);
        const gone = await connect('ceibo', complex.ceibo);
        const healthy = await connect('sano', other.coral, {
            accommodationId: other.accommodationId
        });
        const deletedAt = new Date();
        await db
            .update(accommodationUnits)
            .set({ deletedAt })
            .where(eq(accommodationUnits.id, complex.coral));
        await db
            .update(accommodationUnitGroups)
            .set({ deletedAt })
            .where(eq(accommodationUnitGroups.id, complex.unitGroupId));
        fakes.whileAsking = async (url) => {
            if (url !== addressOf('ceibo')) return;
            await accommodationCalendarSyncModel.deleteConnection({ connectionId: gone });
        };

        expect(await sweep()).toMatchObject({
            success: true,
            errors: 0,
            details: { ok: 1, skipped: 2, deferred: 0, failures: [] }
        });
        expect((await stateOf(healthy))?.lastSyncStatus).toBe('OK');
    });

    it('a deleted listing stays out', async () => {
        await connect('coral', complex.coral);
        await getDb()
            .update(accommodations)
            .set({ deletedAt: new Date() })
            .where(eq(accommodations.id, complex.accommodationId));

        expect(await sweep()).toMatchObject({ success: true, processed: 0 });
        expect(fakes.asked).toEqual([]);
    });

    it('the three providers, each list with the most overdue first', async () => {
        const at = (connectionId: string, lastSyncAt: Date | null) =>
            getDb()
                .update(accommodationCalendarSync)
                .set({ lastSyncAt })
                .where(eq(accommodationCalendarSync.id, connectionId));
        await at(await connect('a', complex.coral, { provider: AIRBNB }), new Date('2026-12-03'));
        await at(await connect('b', complex.coral, { provider: BOOKING }), new Date('2026-12-02'));
        await at(await connect('o', complex.coral, { provider: OTHER }), new Date('2026-12-01'));
        await at(await connect('never', complex.ceibo, { provider: OTHER }), null);

        const active = await accommodationCalendarSyncModel.findAllActiveByProvider({
            provider: OTHER
        });
        expect(active.map(({ unitId }) => unitId)).toEqual([complex.ceibo, complex.coral]);

        await sweep();
        expect([...fakes.asked].sort()).toEqual(['a', 'b', 'never', 'o'].map(addressOf));
    });
});
