/**
 * Connecting, syncing and disconnecting the calendar of ONE unit (HOS-4088), through the real app
 * and a real database. Only the owner's plan, the remote feed and Google are faked.
 */
import {
    accommodationCalendarSync,
    accommodationOccupancy,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    and,
    eq,
    findUnitCalendarConnections,
    getDb,
    inArray,
    sql,
    users
} from '@repo/db';
import { OccupancySourceEnum, PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { addDaysToDate } from '../../../src/services/calendar-export/ical-feed';
import { getTodayInMarketTimezone } from '../../../src/services/calendar-sync/date-range';
import { env, validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders, createOwner } from '../listing-publication/publication-routes.helpers';
import {
    allowSeveralUnits,
    ensureVaultKey,
    type SeededComplex,
    seedCommonListing,
    seedComplex
} from './unit-calendars.helpers';

const plan = vi.hoisted(() => ({ keys: [] as string[] }));
vi.mock('../../../src/utils/listing-access/ports', async (importActual) => {
    const actual = await importActual<typeof import('../../../src/utils/listing-access/ports')>();
    const { rehydrateEffectiveSet } = await import('@repo/verticals');
    const setOf = async ({ userId, vertical }: { userId: string; vertical: never }) =>
        rehydrateEffectiveSet({
            version: 1,
            userId,
            vertical,
            hasLiveNonTrialTitle: false,
            inheritsTouristVip: false,
            entries: plan.keys.map((key) => ({ key, value: 1, strategy: 'MAX' as const }))
        });
    const base = {
        type: 'BASE',
        reference: { kind: 'PLAN_VERSION', planVersionId: 'base' },
        scope: 'VERTICAL',
        target: null,
        since: new Date('2025-01-01'),
        until: 'NEVER_EXPIRES',
        charged: null,
        floor: null
    };
    return {
        ...actual,
        getListingAccessPorts: () => {
            const real = actual.getListingAccessPorts();
            return {
                ...real,
                effectiveSet: setOf,
                freshEffectiveSet: setOf,
                billing: {
                    ...real.billing,
                    coverage: async () => ({ covered: true, sources: [base] })
                }
            };
        }
    };
});

interface FeedAnswer {
    readonly ok: boolean;
    readonly status: number;
    readonly body?: string;
    readonly error?: string;
}
const feed = vi.hoisted(() => ({
    asked: [] as string[],
    answer: async (_url: string): Promise<unknown> => undefined
}));
vi.mock('@repo/utils/safe-fetch', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    safeExternalFetch: async ({ url }: { url: string }) => {
        feed.asked.push(url);
        return feed.answer(url);
    }
}));

const { AIRBNB, BOOKING, GOOGLE_CALENDAR, MANUAL } = OccupancySourceEnum;
const BASIC = ['edit_accommodation_info', 'can_use_calendar'];
const SECRET = 'synthetic-secret';
const FEED = `https://calendars.example.test/ical/1.ics?s=${SECRET}`;
const today = getTodayInMarketTimezone();
const inDays = (days: number) => addDaysToDate({ date: today, days });

let app: ReturnType<typeof initApp>;
let restoreIndexes: () => Promise<void>;
let ownerId: string;
let complex: SeededComplex;
let listings: string[];

/** A feed with one-night stays on some days counted from today. */
const calendarOf = (...days: number[]): FeedAnswer => ({
    ok: true,
    status: 200,
    body: [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//test//EN',
        ...days.flatMap((offset) => [
            'BEGIN:VEVENT',
            `UID:stay-${offset}`,
            `DTSTART;VALUE=DATE:${inDays(offset).replaceAll('-', '')}`,
            `DTEND;VALUE=DATE:${inDays(offset + 1).replaceAll('-', '')}`,
            'SUMMARY:Reserved',
            'END:VEVENT'
        ]),
        'END:VCALENDAR'
    ].join('\r\n')
});

const call = (
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    { body, listing = complex.accommodationId, as = ownerId }: CallOptions = {}
) =>
    app.request(`/api/v1/protected/accommodations/${listing}${path}`, {
        method,
        headers: actorHeaders({
            id: as,
            permissions: [
                PermissionEnum.ACCOMMODATION_UPDATE_OWN,
                PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE
            ]
        }),
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
interface CallOptions {
    readonly body?: unknown;
    readonly listing?: string;
    readonly as?: string;
}

const connect = (
    unitId: string,
    { feedUrl = FEED, provider = 'airbnb', ...options }: Record<string, string> = {}
) =>
    call('POST', `/units/${unitId}/calendar-sync/connect-ical`, {
        ...options,
        body: { provider, feedUrl }
    });
const disconnect = (unitId: string, query = '', provider = 'airbnb') =>
    call('DELETE', `/units/${unitId}/calendar-sync/${provider}${query}`);

/** Connects a feed that must be accepted. */
async function connected(unitId: string, options: Record<string, string> = {}): Promise<void> {
    const response = await connect(unitId, options);
    expect(response.status, await response.clone().text()).toBe(201);
}

/** What a unit has, as `SOURCE date`. */
const daysOf = async (unitId: string): Promise<string[]> =>
    (
        await getDb()
            .select({ source: accommodationOccupancy.source, date: accommodationOccupancy.date })
            .from(accommodationOccupancy)
            .where(eq(accommodationOccupancy.unitId, unitId))
    )
        .map(({ source, date }) => `${source} ${date}`)
        .sort();

const connectionOf = async (unitId: string, provider = AIRBNB) =>
    (
        await getDb()
            .select()
            .from(accommodationCalendarSync)
            .where(
                and(
                    eq(accommodationCalendarSync.unitId, unitId),
                    eq(accommodationCalendarSync.provider, provider)
                )
            )
    )[0];

/** Adds occupied days by hand of the test, of any source. */
const occupy = (unitId: string, source: OccupancySourceEnum, dates: readonly string[]) =>
    getDb()
        .insert(accommodationOccupancy)
        .values(
            dates.map((date) => ({
                accommodationId: complex.accommodationId,
                unitId,
                date,
                source,
                createdById: ownerId
            }))
        );

const refusalOf = async (response: Response) => {
    const { error } = await response.json();
    return { status: response.status, code: error.code, details: error.details };
};

beforeAll(async () => {
    ensureVaultKey();
    await testDb.setup();
    validateApiEnv();
    app = initApp();
    restoreIndexes = await allowSeveralUnits();
});

afterAll(async () => {
    await restoreIndexes();
    await testDb.teardown();
});

beforeEach(async () => {
    plan.keys = [...BASIC, 'can_sync_external_calendar'];
    feed.asked = [];
    feed.answer = async () => calendarOf(5, 6);
    vi.stubGlobal('fetch', async () => {
        throw new Error('Unexpected outbound request');
    });
    ownerId = (await createOwner()).id;
    complex = await seedComplex({ ownerId, name: 'El Palmar' });
    listings = [complex.accommodationId];
});

afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    const db = getDb();
    await db
        .delete(accommodationOccupancy)
        .where(inArray(accommodationOccupancy.accommodationId, listings));
    await db
        .delete(accommodationCalendarSync)
        .where(inArray(accommodationCalendarSync.accommodationId, listings));
    await db
        .delete(accommodationUnits)
        .where(inArray(accommodationUnits.accommodationId, listings));
    await db
        .delete(accommodationUnitGroups)
        .where(inArray(accommodationUnitGroups.accommodationId, listings));
    await db.delete(accommodations).where(inArray(accommodations.id, listings));
    await db.delete(users).where(eq(users.id, ownerId));
});

describe('connecting a feed to a unit', () => {
    it('AC-7.1: blocks only that unit', async () => {
        const response = await connect(complex.coral);

        expect(response.status).toBe(201);
        expect((await response.json()).data).toMatchObject({
            connected: true,
            status: { provider: AIRBNB, lastSyncStatus: 'OK', isActive: true }
        });
        expect(await daysOf(complex.coral)).toEqual([
            `${AIRBNB} ${inDays(5)}`,
            `${AIRBNB} ${inDays(6)}`
        ]);
        expect(await daysOf(complex.ceibo)).toEqual([]);
        expect(await connectionOf(complex.ceibo)).toBeUndefined();
    });

    it('AC-7.3: refuses the feed of another unit and names it with its listing', async () => {
        await connected(complex.coral);

        const response = await connect(complex.ceibo);

        expect(await refusalOf(response)).toEqual({
            status: 409,
            code: 'CALENDAR_ALREADY_CONNECTED',
            details: { unitName: 'Coral', listingName: 'El Palmar' }
        });
        expect(await connectionOf(complex.ceibo)).toBeUndefined();
        expect(await daysOf(complex.ceibo)).toEqual([]);
    });

    it('AC-7.3: refuses the feed of a unit of another listing of the owner', async () => {
        await connected(complex.coral);
        const other = await seedComplex({ ownerId });
        listings.push(other.accommodationId);

        const response = await connect(other.ceibo, { listing: other.accommodationId });

        expect(await refusalOf(response)).toEqual({
            status: 409,
            code: 'CALENDAR_ALREADY_CONNECTED',
            details: { unitName: 'Coral', listingName: 'El Palmar' }
        });
        expect(await connectionOf(other.ceibo)).toBeUndefined();
    });

    it('AC-7.3: refuses the same feed connected as another platform', async () => {
        await connected(complex.coral);

        const response = await connect(complex.ceibo, { provider: 'other' });

        expect(await refusalOf(response)).toMatchObject({
            status: 409,
            code: 'CALENDAR_ALREADY_CONNECTED',
            details: { unitName: 'Coral' }
        });
        expect(await connectionOf(complex.ceibo, OccupancySourceEnum.OTHER)).toBeUndefined();
        expect(await daysOf(complex.ceibo)).toEqual([]);
    });

    it('AC-7.5: refuses a calendar exported by Hospeda without requesting it', async () => {
        const host = new URL(env.HOSPEDA_API_URL).hostname;
        const response = await connect(complex.coral, {
            provider: 'other',
            feedUrl: `https://${host}/api/v1/public/calendar-exports/${SECRET}.ics`
        });

        const text = await response.clone().text();
        expect(await refusalOf(response)).toMatchObject({
            status: 422,
            code: 'CALENDAR_SELF_IMPORT'
        });
        expect(text).not.toContain(SECRET);
        expect(feed.asked).toEqual([]);
        expect(await connectionOf(complex.coral, OccupancySourceEnum.OTHER)).toBeUndefined();
    });

    it('AC-7.13: without the plan it answers 403 and blocking by hand still works', async () => {
        plan.keys = BASIC;

        for (const response of [
            await connect(complex.coral),
            await call('POST', `/units/${complex.coral}/calendar-sync`, {
                body: { provider: 'airbnb' }
            })
        ]) {
            expect(await refusalOf(response)).toMatchObject({
                status: 403,
                code: 'ENTITLEMENT_REQUIRED'
            });
        }
        const manual = await call('POST', '/units/occupancy/batch', {
            body: {
                unitIds: [complex.coral],
                from: inDays(2),
                to: inDays(3),
                action: 'block'
            }
        });

        expect(manual.status, await manual.clone().text()).toBe(200);
        expect(feed.asked).toEqual([]);
        expect(await daysOf(complex.coral)).toEqual([`${MANUAL} ${inDays(2)}`]);
    });

    it('keeps the connection when its first sync fails', async () => {
        const answers = [
            calendarOf(5),
            { ok: false, status: 0, error: `Invalid Location header: http://[x?s=${SECRET}` }
        ];
        feed.answer = async () => answers.shift();

        const response = await connect(complex.coral);
        const text = await response.text();

        expect(response.status).toBe(201);
        expect(JSON.parse(text).data).toMatchObject({
            connected: true,
            status: { lastSyncStatus: 'ERROR' }
        });
        expect(text).not.toContain(SECRET);
        expect(await connectionOf(complex.coral)).toMatchObject({ isActive: true });
    });

    it('saves nothing when the unit is deleted while its feed is being read', async () => {
        feed.answer = async () => {
            await getDb()
                .update(accommodationUnits)
                .set({ deletedAt: new Date() })
                .where(eq(accommodationUnits.id, complex.coral));
            return calendarOf(5);
        };

        expect((await connect(complex.coral)).status).toBe(404);
        expect(await connectionOf(complex.coral)).toBeUndefined();
    });
});

describe("a unit or a listing that is not the owner's", () => {
    const every = (unitId: string, options: CallOptions = {}) =>
        Promise.all([
            call('POST', `/units/${unitId}/calendar-sync/connect-ical`, {
                ...options,
                body: { provider: 'airbnb', feedUrl: FEED }
            }),
            call('POST', `/units/${unitId}/calendar-sync`, {
                ...options,
                body: { provider: 'airbnb' }
            }),
            call('DELETE', `/units/${unitId}/calendar-sync/airbnb?purgeFuture=true`, options)
        ]);

    it('answers 404 for a unit of another listing, a deleted and a missing one', async () => {
        const other = await seedComplex({ ownerId });
        listings.push(other.accommodationId);
        await connected(other.coral, { listing: other.accommodationId });
        const before = [await connectionOf(other.coral), await daysOf(other.coral)];
        await getDb()
            .update(accommodationUnits)
            .set({ deletedAt: new Date() })
            .where(eq(accommodationUnits.id, complex.ceibo));
        feed.asked = [];

        for (const unitId of [other.coral, complex.ceibo, crypto.randomUUID()]) {
            for (const response of await every(unitId)) expect(response.status).toBe(404);
        }

        expect(feed.asked).toEqual([]);
        expect([await connectionOf(other.coral), await daysOf(other.coral)]).toEqual(before);
    });

    it('answers 404 to another account, also to read the state', async () => {
        const stranger = (await createOwner()).id;
        const answers = [
            ...(await every(complex.coral, { as: stranger })),
            await call('GET', '/units/calendar-sync/status', { as: stranger })
        ];
        await getDb().delete(users).where(eq(users.id, stranger));

        expect(answers.map(({ status }) => status)).toEqual([404, 404, 404, 404]);
    });

    it('a common listing has no units: 404 by unit and 422 for the state', async () => {
        const listing = await seedCommonListing({ ownerId });
        listings.push(listing);

        for (const response of await every(complex.coral, { listing })) {
            expect(response.status).toBe(404);
        }
        expect(
            await refusalOf(await call('GET', '/units/calendar-sync/status', { listing }))
        ).toMatchObject({ status: 422, code: 'FAMILY_HAS_NO_UNITS' });
    });
});

describe('syncing a unit by hand', () => {
    it('updates that unit and no other', async () => {
        await connected(complex.coral);
        await connected(complex.ceibo, { feedUrl: `${FEED}2` });
        feed.answer = async () => calendarOf(8);

        const response = await call('POST', `/units/${complex.coral}/calendar-sync`, {
            body: { provider: 'airbnb' }
        });

        expect((await response.json()).data).toEqual({ status: 'ok', removed: 2, inserted: 1 });
        expect(await daysOf(complex.coral)).toEqual([`${AIRBNB} ${inDays(8)}`]);
        expect(await daysOf(complex.ceibo)).toHaveLength(2);
    });

    it('uses Google when the body names no provider', async () => {
        await connected(complex.coral);

        const response = await call('POST', `/units/${complex.coral}/calendar-sync`, { body: {} });

        expect((await response.json()).data).toEqual({
            status: 'skipped',
            reason: 'no-connection'
        });
    });
});

describe('disconnecting a unit', () => {
    const past = [inDays(-2), inDays(-1)];

    /** Coral and Ceibo with Airbnb, Coral also with Booking, past days and blocks by hand. */
    async function seedDays(): Promise<void> {
        feed.answer = async () => calendarOf(0, 5);
        await connected(complex.coral);
        await connected(complex.ceibo, { feedUrl: `${FEED}2` });
        await connected(complex.coral, { feedUrl: `${FEED}3`, provider: 'booking' });
        await occupy(complex.coral, AIRBNB, past);
        await occupy(complex.coral, MANUAL, [inDays(-1), inDays(5), inDays(9)]);
    }

    it('AC-7.6: purgeFuture=true deletes only the future of that unit and provider', async () => {
        await seedDays();
        const [coral, ceibo] = [await daysOf(complex.coral), await daysOf(complex.ceibo)];

        const response = await disconnect(complex.coral, '?purgeFuture=true');

        expect((await response.json()).data).toEqual({ disconnected: true });
        const purged = [`${AIRBNB} ${inDays(0)}`, `${AIRBNB} ${inDays(5)}`];
        expect(coral).toEqual(expect.arrayContaining(purged));
        expect(await daysOf(complex.coral)).toEqual(coral.filter((day) => !purged.includes(day)));
        expect(await daysOf(complex.ceibo)).toEqual(ceibo);
        expect(await connectionOf(complex.coral)).toMatchObject({ isActive: false });
        expect(await connectionOf(complex.coral, BOOKING)).toMatchObject({ isActive: true });
        expect(await connectionOf(complex.ceibo)).toMatchObject({ isActive: true });
    });

    it.each(['', '?purgeFuture=false'])('AC-7.6: "%s" deletes nothing', async (query) => {
        await seedDays();
        const before = await daysOf(complex.coral);
        // An owner who lost the plan can still leave.
        plan.keys = BASIC;

        const response = await disconnect(complex.coral, query);

        expect((await response.json()).data).toEqual({ disconnected: true });
        expect(await daysOf(complex.coral)).toEqual(before);
        expect(await connectionOf(complex.coral)).toMatchObject({ isActive: false });
    });

    it('counts the future from today in Argentina, not in UTC', async () => {
        await connected(complex.coral);
        await getDb()
            .delete(accommodationOccupancy)
            .where(eq(accommodationOccupancy.unitId, complex.coral));
        await occupy(complex.coral, AIRBNB, ['2027-03-08', '2027-03-09', '2027-03-10']);
        // 22:30 of the 9th in Argentina.
        vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-10T01:30:00Z') });

        const response = await disconnect(complex.coral, '?purgeFuture=true');

        expect(response.status).toBe(200);
        expect(await daysOf(complex.coral)).toEqual([`${AIRBNB} 2027-03-08`]);
    });

    it('answers disconnected: false when the unit has no such calendar', async () => {
        const response = await disconnect(complex.coral, '?purgeFuture=true');

        expect((await response.json()).data).toEqual({ disconnected: false });
    });
});

describe('a sync and a disconnect with purge at the same time', () => {
    /** The statement of the only backend that waits for another one, once there is one. */
    const waitForBlockedBy = async (holder: number): Promise<{ pid: number; query: string }> => {
        let blocked: { pid: number; query: string }[] = [];
        await vi.waitFor(
            async () => {
                blocked = (
                    await getDb().execute<{ pid: number; query: string }>(sql`
                        SELECT pid, query FROM pg_stat_activity
                        WHERE ${holder}::int = ANY(pg_blocking_pids(pid))
                    `)
                ).rows;
                expect(blocked).toHaveLength(1);
            },
            { timeout: 8000, interval: 25 }
        );
        const [only] = blocked;
        if (!only) throw new Error('Nobody waits');
        return only;
    };
    const backendOf = async (tx: Pick<ReturnType<typeof getDb>, 'execute'>): Promise<number> =>
        Number(
            (await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`)).rows[0]?.pid
        );

    it('the sync writes first: the disconnect waits for the unit and deletes its days', async () => {
        await connected(complex.coral);
        const { accommodationOccupancyModel } = await import('@repo/db');
        const row = await connectionOf(complex.coral);
        if (!row) throw new Error('Not connected');

        let answer: ReturnType<typeof disconnect> | undefined;
        await getDb().transaction(async (tx) => {
            const holder = await backendOf(tx);
            // The write of a sync that already read the credential, not committed yet.
            const written = await accommodationOccupancyModel.replaceFutureSyncOccupancy(
                {
                    accommodationId: complex.accommodationId,
                    unitId: complex.coral,
                    source: AIRBNB,
                    fromDate: today,
                    rows: [{ date: inDays(20), externalEventId: 'late' }],
                    createdById: ownerId,
                    credentialMark: {
                        accessTokenIv: row.accessTokenIv,
                        refreshTokenIv: row.refreshTokenIv
                    }
                },
                tx
            );
            expect(written).toEqual({ removed: 2, inserted: 1 });
            answer = Promise.resolve(disconnect(complex.coral, '?purgeFuture=true'));
            expect((await waitForBlockedBy(holder)).query).toContain('from "accommodation_unit"');
        });

        expect((await (await answer)?.json())?.data).toEqual({ disconnected: true });
        expect(await daysOf(complex.coral)).toEqual([]);
        expect(await connectionOf(complex.coral)).toMatchObject({ isActive: false });
    });

    it('the disconnect goes first: the running sync waits and inserts nothing', async () => {
        await connected(complex.coral);
        let feedRead: () => void = () => undefined;
        const release = new Promise<void>((resolve) => {
            feedRead = resolve;
        });
        let asking: () => void = () => undefined;
        const started = new Promise<void>((resolve) => {
            asking = resolve;
        });
        feed.answer = async () => {
            asking();
            await release;
            return calendarOf(5, 20);
        };
        // The sync has read its credential and waits for the feed.
        const sync = Promise.resolve(
            call('POST', `/units/${complex.coral}/calendar-sync`, { body: { provider: 'airbnb' } })
        );
        await started;

        let answer: ReturnType<typeof disconnect> | undefined;
        await getDb().transaction(async (tx) => {
            // Holding one day stops the disconnect after it took its locks, before it commits.
            const holder = await backendOf(tx);
            await tx
                .select({ id: accommodationOccupancy.id })
                .from(accommodationOccupancy)
                .where(eq(accommodationOccupancy.unitId, complex.coral))
                .for('update');
            answer = Promise.resolve(disconnect(complex.coral, '?purgeFuture=true'));
            const disconnecting = await waitForBlockedBy(holder);
            feedRead();
            await waitForBlockedBy(disconnecting.pid);
        });

        expect((await (await answer)?.json())?.data).toEqual({ disconnected: true });
        expect((await (await sync).json()).data).toEqual({
            status: 'skipped',
            reason: 'credential-changed'
        });
        expect(await daysOf(complex.coral)).toEqual([]);
    });
});

describe('the state of every unit', () => {
    it('lists all of them, also after losing the plan, without a secret nor a request', async () => {
        await connected(complex.coral);
        await connected(complex.ceibo, { feedUrl: `${FEED}2` });
        await disconnect(complex.ceibo);
        await getDb().insert(accommodationCalendarSync).values({
            accommodationId: complex.accommodationId,
            unitId: complex.coral,
            provider: GOOGLE_CALENDAR,
            externalCalendarId: 'juana@example.test',
            accessTokenCiphertext: 'google-ciphertext',
            accessTokenIv: 'google-iv',
            accessTokenAuthTag: 'google-tag',
            createdById: ownerId
        });
        const [third] = await getDb()
            .insert(accommodationUnits)
            .values({
                accommodationId: complex.accommodationId,
                unitGroupId: complex.unitGroupId,
                name: 'Aromo',
                sortOrder: 9
            })
            .returning({ id: accommodationUnits.id });
        feed.asked = [];
        plan.keys = [];

        const response = await call('GET', '/units/calendar-sync/status');
        const text = await response.text();

        expect(response.status, text).toBe(200);
        const { units } = JSON.parse(text).data;
        const stateOf = (id: string) =>
            units.find(({ unitId }: { unitId: string }) => unitId === id)?.connections;
        const health = { lastSyncAt: expect.any(String), lastErrorMessage: null };
        expect(units).toHaveLength(3);
        expect(stateOf(complex.coral)).toHaveLength(2);
        expect(stateOf(complex.coral)).toEqual(
            expect.arrayContaining([
                { ...health, provider: AIRBNB, connected: true, lastSyncStatus: 'OK' },
                {
                    provider: GOOGLE_CALENDAR,
                    connected: true,
                    lastSyncAt: null,
                    lastSyncStatus: 'PENDING',
                    lastErrorMessage: null,
                    eventScope: 'ALL',
                    requiresReconnect: false
                }
            ])
        );
        expect(stateOf(complex.ceibo)).toEqual([
            { ...health, provider: AIRBNB, connected: false, lastSyncStatus: 'OK' }
        ]);
        expect(stateOf(third?.id ?? '')).toEqual([]);
        expect(feed.asked).toEqual([]);

        const row = await connectionOf(complex.coral);
        for (const secret of [
            SECRET,
            'calendars.example.test',
            'google-ciphertext',
            'juana@example.test',
            row?.accessTokenCiphertext,
            row?.accessTokenIv,
            row?.accessTokenAuthTag,
            row?.feedDigest
        ]) {
            expect(secret).toBeTruthy();
            expect(text).not.toContain(secret);
        }
    });

    it('stores and answers no address of a feed that broke', async () => {
        await connected(complex.coral);
        for (const error of [`Invalid URL: ${FEED}`, `Invalid Location header: //x?s=${SECRET}`]) {
            feed.answer = async () => ({ ok: false, status: 0, error });

            const sync = await call('POST', `/units/${complex.coral}/calendar-sync`, {
                body: { provider: 'airbnb' }
            });
            const state = await call('GET', '/units/calendar-sync/status');

            const texts = [await sync.text(), await state.text()];
            expect(texts[0]).toContain('"status":"error"');
            expect(texts[1]).toContain('[redacted-url]');
            expect(texts.join()).not.toContain(SECRET);
        }
    });

    it('reads every unit with one query', async () => {
        const db = getDb();
        const select = vi.spyOn(db, 'select');

        const units = await findUnitCalendarConnections({
            db,
            accommodationId: complex.accommodationId
        });

        expect(units).toHaveLength(2);
        expect(select).toHaveBeenCalledTimes(1);
    });
});

describe('the routes that do not name a unit', () => {
    const OLD = [
        ['POST', '/calendar-sync/connect-ical', { provider: 'airbnb', feedUrl: FEED }],
        ['POST', '/calendar-sync/sync', { provider: 'airbnb' }],
        ['GET', '/calendar-sync/status', undefined],
        ['DELETE', '/calendar-sync/airbnb', undefined]
    ] as const;

    it.each(OLD)('%s %s answers 422 UNIT_REQUIRED in a complex', async (method, path, body) => {
        await connected(complex.coral);
        feed.asked = [];

        const response = await call(method, path, { body });

        expect(await refusalOf(response)).toMatchObject({ status: 422, code: 'UNIT_REQUIRED' });
        expect(feed.asked).toEqual([]);
        expect(await connectionOf(complex.coral)).toMatchObject({ isActive: true });
    });

    it('still work in a common listing, whose dates stay after disconnecting', async () => {
        const listing = await seedCommonListing({ ownerId });
        listings.push(listing);

        const statuses: number[] = [];
        for (const [method, path, body] of OLD) {
            statuses.push((await call(method, path, { body, listing })).status);
        }

        expect(statuses).toEqual([201, 201, 200, 200]);
        const rows = await getDb()
            .select()
            .from(accommodationOccupancy)
            .where(eq(accommodationOccupancy.accommodationId, listing));
        expect(rows.map(({ unitId, date }) => [unitId, date]).sort()).toEqual([
            [null, inDays(5)],
            [null, inDays(6)]
        ]);
    });
});
