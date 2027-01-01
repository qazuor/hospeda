/**
 * Connecting a Google account to ONE unit (HOS-4098), through the real app and a real database:
 * the way out, the way back and the choice of the calendar. Only the owner's plan and Google are
 * faked; every account, token and address is synthetic.
 */
import {
    accommodationCalendarSync,
    accommodationOccupancy,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    and,
    eq,
    getDb,
    inArray,
    sql
} from '@repo/db';
import { OccupancySourceEnum, PermissionEnum } from '@repo/schemas';
import {
    type CalendarConnectionRevocationPort,
    disconnectCalendarConnection,
    getCalendarConnectionRevocationPort,
    setCalendarConnectionRevocationPort,
    UnitDeletionService
} from '@repo/service-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { calendarSyncGoogleJob } from '../../../src/cron/jobs/calendar-sync-google.job';
import { addDaysToDate } from '../../../src/services/calendar-export/ical-feed';
import { calendarConnectionRevocationAdapter } from '../../../src/services/calendar-sync/calendar-connection-revocation.adapter';
import { buildGoogleFeedDigest } from '../../../src/services/calendar-sync/calendar-feed-digest';
import { getTodayInMarketTimezone } from '../../../src/services/calendar-sync/date-range';
import { getGoogleCredential } from '../../../src/services/google-calendar/google-calendar-credential.repository';
import { saveIcalConnection } from '../../../src/services/ical-calendar/ical-credential.repository';
import { env, validateApiEnv } from '../../../src/utils/env';
import { apiLogger } from '../../../src/utils/logger';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders, createOwner } from '../listing-publication/publication-routes.helpers';
import {
    allowSeveralUnits,
    ensureVaultKey,
    type SeededComplex,
    seedCommonListing,
    seedComplex
} from './unit-calendars.helpers';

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
            entries: ['edit_accommodation_info', 'can_sync_external_calendar'].map((key) => ({
                key,
                value: 1,
                strategy: 'MAX' as const
            }))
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

const { GOOGLE_CALENDAR, MANUAL, OTHER } = OccupancySourceEnum;
const SHARED = 'shared@group.example.test';
const RETURN_TO = '/es/mi-cuenta/calendario/';
const BASE = '/api/v1/protected/accommodations';
const inDays = (days: number) => addDaysToDate({ date: getTodayInMarketTimezone(), days });
const mainOf = (account: string) => `${account}@example.test`;

/** The fake Google: the days each calendar has taken, what it was asked and what it refuses. */
const google = {
    days: new Map<string, readonly number[]>(),
    /** Days that the calendar marks as free ("Disponible"). */
    free: new Map<string, readonly number[]>(),
    /** The calendars whose events were read. */
    read: [] as string[],
    exchanged: [] as string[],
    revoked: [] as string[],
    refusesToRevoke: false,
    refusesToList: false
};

/** Each account sees its own main calendar and the shared one. The code names the account. */
function googleAnswer(url: string, init?: RequestInit): Response {
    const form = new URLSearchParams(String(init?.body ?? ''));
    if (url === 'https://oauth2.googleapis.com/revoke') {
        google.revoked.push(form.get('token') ?? '');
        return new Response('{}', { status: google.refusesToRevoke ? 503 : 200 });
    }
    if (url === 'https://oauth2.googleapis.com/token') {
        const account = (form.get('code') ?? '').replace('code-', '');
        google.exchanged.push(account);
        return Response.json({
            access_token: `access-${account}`,
            refresh_token: `refresh-${account}`,
            expires_in: 3600,
            token_type: 'Bearer'
        });
    }
    if (!url.startsWith('https://www.googleapis.com/calendar/v3/')) {
        throw new Error('Unexpected outbound request');
    }
    const token = new Headers(init?.headers).get('authorization') ?? '';
    const account = token.replace('Bearer access-', '');
    const main = { id: mainOf(account), summary: `Main of ${account}`, primary: true };
    if (url.includes('/events')) {
        const id = decodeURIComponent(url.split('/calendars/')[1]?.split('/events')[0] ?? '');
        google.read.push(id);
        const eventOn = (offset: number) => ({
            id: `event-${offset}`,
            start: { date: inDays(offset) },
            end: { date: inDays(offset + 1) }
        });
        return Response.json({
            items: [
                ...(google.days.get(id) ?? []).map(eventOn),
                ...(google.free.get(id) ?? []).map((offset) => ({
                    ...eventOn(offset),
                    transparency: 'transparent'
                }))
            ]
        });
    }
    if (url.includes('/calendarList/')) return Response.json(main);
    if (google.refusesToList) return new Response('{}', { status: 503 });
    return Response.json({ items: [main, { id: SHARED, summary: 'Shared' }] });
}

let app: ReturnType<typeof initApp>;
let restoreIndexes: () => Promise<void>;
let ownerId: string;
let complex: SeededComplex;
let listings: string[];

beforeAll(async () => {
    ensureVaultKey();
    process.env.HOSPEDA_GOOGLE_CALENDAR_CLIENT_ID = 'synthetic-client';
    process.env.HOSPEDA_GOOGLE_CALENDAR_CLIENT_SECRET = 'synthetic-client-secret';
    process.env.HOSPEDA_GOOGLE_CALENDAR_REDIRECT_URI = `https://api.example.test${BASE}/calendar-sync/google/callback`;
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
    google.days = new Map([
        [mainOf('one'), [5]],
        [mainOf('two'), [6]],
        [SHARED, [7]]
    ]);
    google.free = new Map();
    google.read = [];
    google.exchanged = [];
    google.revoked = [];
    google.refusesToRevoke = false;
    google.refusesToList = false;
    vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) =>
        googleAnswer(String(url), init)
    );
    ownerId = (await createOwner()).id;
    complex = await seedComplex({ ownerId, name: 'El Palmar' });
    listings = [complex.accommodationId];
});

afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    const db = getDb();
    for (const table of [
        accommodationOccupancy,
        accommodationCalendarSync,
        accommodationUnits,
        accommodationUnitGroups
    ]) {
        await db.delete(table).where(inArray(table.accommodationId, listings));
    }
    await db.delete(accommodations).where(inArray(accommodations.id, listings));
});

const call = (
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    {
        body,
        listing = complex.accommodationId,
        as = ownerId
    }: { readonly body?: unknown; readonly listing?: string; readonly as?: string } = {}
) =>
    app.request(`${BASE}/${listing}${path}`, {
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

const googleOf = (unitId: string) => `/units/${unitId}/calendar-sync/google`;

/** Leaves for Google. Returns the one-time state, as the browser keeps it. */
async function leave(path: string, listing = complex.accommodationId): Promise<string> {
    const response = await call('POST', path, { listing, body: { returnTo: RETURN_TO } });
    expect(response.status, await response.clone().text()).toBe(201);
    const { authorizeUrl } = (await response.json()).data;
    const state = new URL(authorizeUrl).searchParams.get('state') ?? '';
    expect(response.headers.get('set-cookie')).toContain(state);
    return state;
}
const leaveFor = (unitId: string) => leave(`${googleOf(unitId)}/connect`);

/** Comes back from Google having granted the permission with an account. */
const comeBack = async (state: string, account: string, headers: Record<string, string> = {}) =>
    app.request(`${BASE}/calendar-sync/google/callback?code=code-${account}&state=${state}`, {
        headers: { 'user-agent': 'vitest', cookie: `gcal_oauth_state=${state}`, ...headers }
    });

/** What the web receives, in its address. */
const landing = (response: Response) => {
    expect(response.status).toBe(302);
    return Object.fromEntries(new URL(response.headers.get('location') ?? '').searchParams);
};
const landingOf = (unitId: string, calendarSync: string) => ({
    calendarSync,
    accommodationId: complex.accommodationId,
    unitId
});

/** Connects an account to a unit. */
async function connected(unitId: string, account: string): Promise<void> {
    const response = await comeBack(await leaveFor(unitId), account);
    expect(landing(response)).toEqual(landingOf(unitId, 'connected'));
}
const choose = (unitId: string, calendarId: string, eventScope?: 'ALL' | 'BUSY_ONLY') =>
    call('PUT', `${googleOf(unitId)}/calendar`, { body: { calendarId, eventScope } });

/** Connects by its iCal address the main calendar of an account. */
const connectAddressOf = (unitId: string, account: string) =>
    saveIcalConnection({
        accommodationId: complex.accommodationId,
        unitId,
        provider: OTHER,
        feedUrl: `https://calendar.google.com/calendar/ical/${encodeURIComponent(mainOf(account))}/private-synthetic/basic.ics`,
        createdById: ownerId
    });

const connectionOf = async (unitId: string) =>
    (
        await getDb()
            .select()
            .from(accommodationCalendarSync)
            .where(
                and(
                    eq(accommodationCalendarSync.unitId, unitId),
                    eq(accommodationCalendarSync.provider, GOOGLE_CALENDAR)
                )
            )
    )[0];

/** What a unit has taken, as `SOURCE date`. */
const daysOf = async (unitId: string): Promise<string[]> =>
    (
        await getDb()
            .select({ source: accommodationOccupancy.source, date: accommodationOccupancy.date })
            .from(accommodationOccupancy)
            .where(eq(accommodationOccupancy.unitId, unitId))
    )
        .map(({ source, date }) => `${source} ${date}`)
        .sort();
const fromGoogle = (...offsets: number[]) =>
    offsets.map((offset) => `${GOOGLE_CALENDAR} ${inDays(offset)}`);

/** Writes a taken night of Coral directly. */
const takeInCoral = (source: OccupancySourceEnum, offset: number) =>
    getDb()
        .insert(accommodationOccupancy)
        .values({
            accommodationId: complex.accommodationId,
            unitId: complex.coral,
            date: inDays(offset),
            source,
            createdById: ownerId
        });

const deleteCoral = async () => {
    const { error } = await new UnitDeletionService({}).deleteUnit({
        accommodationId: complex.accommodationId,
        unitId: complex.coral,
        actor: { id: ownerId, roles: [], permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN] }
    });
    if (error) throw error;
};
const giveListingTo = (newOwnerId: string) =>
    getDb()
        .update(accommodations)
        .set({ ownerId: newOwnerId })
        .where(eq(accommodations.id, complex.accommodationId));

const refusalOf = async (response: Response) => {
    const { error } = await response.json();
    return { status: response.status, code: error.code, details: error.details };
};

describe('connecting Google to a unit', () => {
    it('AC-7.1: the dates of its calendar block only that unit', async () => {
        await connected(complex.coral, 'one');

        expect(await connectionOf(complex.coral)).toMatchObject({
            isActive: true,
            lastSyncStatus: 'OK',
            createdById: ownerId,
            externalCalendarId: mainOf('one'),
            feedDigest: buildGoogleFeedDigest({ calendarId: mainOf('one') })
        });
        expect(await daysOf(complex.coral)).toEqual(fromGoogle(5));
        expect(await daysOf(complex.ceibo)).toEqual([]);
        expect(await connectionOf(complex.ceibo)).toBeUndefined();
        expect(google.revoked).toEqual([]);
    });

    it('the state never says which unit it is, and works once', async () => {
        const state = await leaveFor(complex.coral);
        expect(state).toMatch(/^[0-9a-f]{64}$/);
        expect(landing(await comeBack(state, 'one')).calendarSync).toBe('connected');

        const again = await comeBack(state, 'two');

        expect(again.status).toBe(400);
        expect(google.exchanged).toEqual(['one']);
        expect((await connectionOf(complex.coral))?.externalCalendarId).toBe(mainOf('one'));
    });

    it('refuses the session of somebody else before asking Google anything', async () => {
        const stranger = (await createOwner()).id;

        const response = await comeBack(
            await leaveFor(complex.coral),
            'one',
            actorHeaders({ id: stranger, permissions: [] })
        );

        expect(landing(response)).toEqual(landingOf(complex.coral, 'error'));
        expect(google.exchanged).toEqual([]);
        expect(await connectionOf(complex.coral)).toBeUndefined();
    });

    it('lists the calendars of the account of that unit and says which one it uses', async () => {
        await connected(complex.coral, 'one');
        await connected(complex.ceibo, 'two');

        const response = await call('GET', `${googleOf(complex.ceibo)}/calendars`);

        expect((await response.json()).data).toMatchObject({
            calendars: [{ id: mainOf('two'), primary: true }, { id: SHARED }],
            selectedCalendarId: mainOf('two')
        });
    });
});

describe('coming back to something else', () => {
    it('AC-7.9: a unit deleted meanwhile gets no connection, and the permission is revoked', async () => {
        const state = await leaveFor(complex.coral);
        await deleteCoral();

        const response = await comeBack(state, 'one');

        expect(landing(response)).toEqual(landingOf(complex.coral, 'unit-gone'));
        expect(await connectionOf(complex.coral)).toBeUndefined();
        expect(google.revoked).toEqual(['refresh-one']);
    });

    it('a listing that changed hands gets no connection either', async () => {
        const state = await leaveFor(complex.coral);
        await giveListingTo((await createOwner()).id);

        const response = await comeBack(state, 'one');

        expect(landing(response)).toEqual(landingOf(complex.coral, 'unit-gone'));
        expect(await connectionOf(complex.coral)).toBeUndefined();
        expect(google.revoked).toEqual(['refresh-one']);
    });

    it('AC-7.3: knows the calendar that another unit reads by its iCal address', async () => {
        await connectAddressOf(complex.coral, 'two');

        const response = await comeBack(await leaveFor(complex.ceibo), 'two');

        expect(landing(response)).toEqual(landingOf(complex.ceibo, 'choose-calendar'));
        expect(google.revoked).toEqual([]);
    });

    it('AC-7.3: and refuses the address of a calendar that another unit connected', async () => {
        await connected(complex.coral, 'one');

        await expect(connectAddressOf(complex.ceibo, 'one')).rejects.toMatchObject({
            code: 'CALENDAR_ALREADY_CONNECTED',
            details: { unitName: 'Coral', listingName: 'El Palmar' }
        });
    });

    it('a refused reconnection leaves the connection, its account and its nights as they were', async () => {
        await connected(complex.coral, 'one');
        const before = await connectionOf(complex.coral);
        await connectAddressOf(complex.ceibo, 'two');

        const response = await comeBack(await leaveFor(complex.coral), 'two');

        expect(landing(response)).toEqual(landingOf(complex.coral, 'duplicate'));
        expect(await connectionOf(complex.coral)).toEqual(before);
        expect(await daysOf(complex.coral)).toEqual(fromGoogle(5));
        expect(google.revoked).toEqual(['refresh-two']);
    });

    it('never revokes the account of a connection that stays in a listing of another owner', async () => {
        await connected(complex.coral, 'one');
        const state = await leaveFor(complex.coral);
        await giveListingTo((await createOwner()).id);

        const response = await comeBack(state, 'one');

        expect(landing(response)).toEqual(landingOf(complex.coral, 'unit-gone'));
        expect(google.revoked).toEqual([]);
    });

    it('does not revoke while the account of another connection of the owner is not known', async () => {
        await connected(complex.ceibo, 'two');
        await getDb()
            .update(accommodationCalendarSync)
            .set({ providerAccountDigest: null })
            .where(eq(accommodationCalendarSync.unitId, complex.ceibo));
        const state = await leaveFor(complex.coral);
        await deleteCoral();

        await comeBack(state, 'one');

        expect(google.revoked).toEqual([]);
    });

    it('a failed revocation changes nothing for the owner, and no secret gets out', async () => {
        const written: unknown[] = [];
        for (const level of ['debug', 'info', 'warn', 'error'] as const) {
            vi.spyOn(apiLogger, level).mockImplementation((...args: unknown[]) => {
                written.push(args);
            });
        }
        google.refusesToRevoke = true;
        const state = await leaveFor(complex.coral);
        await deleteCoral();

        const response = await comeBack(state, 'one');

        expect(landing(response)).toEqual(landingOf(complex.coral, 'unit-gone'));
        expect(google.revoked).toEqual(['refresh-one']);
        const everything = JSON.stringify([written, response.headers.get('location')]);
        expect(everything).toContain('could not close the grant');
        for (const secret of [
            'refresh-one',
            'access-one',
            'code-one',
            mainOf('one'),
            SHARED,
            'Main of'
        ]) {
            expect(everything).not.toContain(secret);
        }
    });

    it('saves and revokes nothing when Google does not say which account it is', async () => {
        google.refusesToList = true;

        const response = await comeBack(await leaveFor(complex.coral), 'one');

        expect(landing(response)).toEqual(landingOf(complex.coral, 'error'));
        expect(await connectionOf(complex.coral)).toBeUndefined();
        expect(google.revoked).toEqual([]);
    });
});

describe('one account with a calendar per unit', () => {
    let previousPort: CalendarConnectionRevocationPort | undefined;
    beforeEach(() => {
        previousPort = getCalendarConnectionRevocationPort();
        setCalendarConnectionRevocationPort(calendarConnectionRevocationAdapter);
    });
    afterEach(() => setCalendarConnectionRevocationPort(previousPort));

    /** Coral reads the main calendar of the account, so Ceibo is connected without one. */
    async function connectBothWithOneAccount(): Promise<void> {
        await connected(complex.coral, 'one');
        const response = await comeBack(await leaveFor(complex.ceibo), 'one');
        expect(landing(response)).toEqual(landingOf(complex.ceibo, 'choose-calendar'));
    }
    const statusOf = async (unitId: string) => {
        const response = await call('GET', '/units/calendar-sync/status');
        const { units } = (await response.json()).data;
        return units.find((unit: { unitId: string }) => unit.unitId === unitId).connections;
    };

    it('the second unit chooses another calendar and syncs; the repeated one answers 409', async () => {
        await connectBothWithOneAccount();
        const pending = await connectionOf(complex.ceibo);
        expect(pending).toMatchObject({
            isActive: true,
            externalCalendarId: null,
            feedDigest: null,
            lastSyncStatus: 'PENDING',
            lastSyncAt: null
        });
        expect(pending?.providerAccountDigest).toBe(
            (await connectionOf(complex.coral))?.providerAccountDigest
        );
        expect(await daysOf(complex.ceibo)).toEqual([]);
        expect(google.revoked).toEqual([]);
        expect(await statusOf(complex.ceibo)).toMatchObject([
            { connected: true, lastSyncStatus: 'PENDING', needsCalendarSelection: true }
        ]);
        expect((await statusOf(complex.coral))[0]).not.toHaveProperty('needsCalendarSelection');

        const listed = await call('GET', `${googleOf(complex.ceibo)}/calendars`);
        expect((await listed.json()).data).toMatchObject({
            calendars: [{ id: mainOf('one') }, { id: SHARED }],
            selectedCalendarId: null
        });
        const repeated = await choose(complex.ceibo, mainOf('one'));
        expect(await refusalOf(repeated)).toEqual({
            status: 409,
            code: 'CALENDAR_ALREADY_CONNECTED',
            details: { unitName: 'Coral', listingName: 'El Palmar' }
        });
        expect(await connectionOf(complex.ceibo)).toEqual(pending);

        const chosen = await choose(complex.ceibo, SHARED);

        expect((await chosen.json()).data.sync.status).toBe('ok');
        expect(await daysOf(complex.ceibo)).toEqual(fromGoogle(7));
        expect(await daysOf(complex.coral)).toEqual(fromGoogle(5));
        expect((await statusOf(complex.ceibo))[0]).not.toHaveProperty('needsCalendarSelection');
    });

    it('the cron and syncing by hand skip it, without an error nor reading the main calendar', async () => {
        await connectBothWithOneAccount();
        const pending = await connectionOf(complex.ceibo);
        const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };

        const swept = await calendarSyncGoogleJob.handler({
            runId: 'run-1',
            correlationId: 'correlation-1',
            logger,
            startedAt: new Date(),
            dryRun: false
        });
        const byHand = await call('POST', `/units/${complex.ceibo}/calendar-sync`, {
            body: { provider: 'google' }
        });

        expect(swept).toMatchObject({ success: true, errors: 0 });
        expect(swept.details).toMatchObject({ ok: 1, skipped: 1, needsReconnect: 0 });
        expect((await byHand.json()).data).toEqual({
            status: 'skipped',
            reason: 'no-calendar-id'
        });
        expect(await connectionOf(complex.ceibo)).toEqual(pending);
        expect(await daysOf(complex.ceibo)).toEqual([]);
    });

    it('disconnecting it leaves the account open for the other unit, and closes it with the last', async () => {
        await connectBothWithOneAccount();

        for (const [unitId, revoked] of [
            [complex.ceibo, []],
            [complex.coral, ['refresh-one']]
        ] as const) {
            const response = await app.request(
                `${BASE}/${complex.accommodationId}/units/${unitId}/calendar-sync/google`,
                {
                    method: 'DELETE',
                    headers: actorHeaders({
                        id: ownerId,
                        permissions: [
                            PermissionEnum.ACCOMMODATION_UPDATE_OWN,
                            PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE
                        ]
                    })
                }
            );
            expect((await response.json()).data).toEqual({ disconnected: true });
            expect(google.revoked).toEqual(revoked);
        }
        // Closed on our side only, so its row is gone.
        expect(await statusOf(complex.ceibo)).toEqual([]);
    });

    it('keeps the account open while the other unit is deleted', async () => {
        google.days.set(mainOf('one'), []);
        await connectBothWithOneAccount();

        await deleteCoral();

        expect(google.revoked).toEqual([]);
        expect((await choose(complex.ceibo, mainOf('one'))).status).toBe(200);
    });

    it('leaving again without having chosen does not lock the owner out', async () => {
        await connectBothWithOneAccount();

        const again = await comeBack(await leaveFor(complex.ceibo), 'one');
        expect(landing(again)).toEqual(landingOf(complex.ceibo, 'choose-calendar'));

        await connected(complex.ceibo, 'two');
        expect(await daysOf(complex.ceibo)).toEqual(fromGoogle(6));
    });

    it('a unit deleted meanwhile gets nothing, not even a connection without a calendar', async () => {
        await connected(complex.ceibo, 'one');
        const state = await leaveFor(complex.coral);
        await deleteCoral();

        expect(landing(await comeBack(state, 'one'))).toEqual(
            landingOf(complex.coral, 'unit-gone')
        );
        expect(await connectionOf(complex.coral)).toBeUndefined();
        expect(google.revoked).toEqual([]);
    });

    it('a unit that already reads its calendar by its iCal address is connected without one', async () => {
        await connectAddressOf(complex.coral, 'one');

        const response = await comeBack(await leaveFor(complex.coral), 'one');

        expect(landing(response)).toEqual(landingOf(complex.coral, 'choose-calendar'));
        expect((await connectionOf(complex.coral))?.externalCalendarId).toBeNull();
    });
});

describe('the unit is deleted, or the listing changes hands, at the same time', () => {
    /** Waits until exactly this many connections of the database are blocked on a lock. */
    async function waitForWaiters(count: number): Promise<void> {
        await expect
            .poll(
                async () => {
                    const { rows } = await getDb().execute<{ n: number }>(
                        sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                            WHERE datname = current_database() AND wait_event_type = 'Lock'`
                    );
                    return rows[0]?.n;
                },
                { timeout: 10_000 }
            )
            .toBe(count);
    }

    /** Queues both on the listing, in this order, and lets them go. */
    async function inOrder<A, B>(
        first: () => Promise<A>,
        second: () => Promise<B>
    ): Promise<[A, B]> {
        let running: Promise<[A, B]> | undefined;
        await getDb().transaction(async (tx) => {
            await tx
                .select({ id: accommodations.id })
                .from(accommodations)
                .where(eq(accommodations.id, complex.accommodationId))
                .for('update');
            const one = first();
            one.catch(() => undefined);
            await waitForWaiters(1);
            running = Promise.all([one, second()]);
            running.catch(() => undefined);
            await waitForWaiters(2);
        });
        if (!running) throw new Error('Nothing ran');
        return running;
    }

    it('AC-7.9: the return finishes first, and the deletion turns the connection off', async () => {
        const state = await leaveFor(complex.coral);

        const [response] = await inOrder(() => comeBack(state, 'one'), deleteCoral);

        expect(landing(response).calendarSync).toBe('connected');
        expect(await connectionOf(complex.coral)).toMatchObject({
            isActive: false,
            remoteDeletionPendingAt: expect.any(Date)
        });
    });

    it('AC-7.9: the deletion finishes first, and the return saves nothing', async () => {
        const state = await leaveFor(complex.coral);

        const [, response] = await inOrder(deleteCoral, () => comeBack(state, 'one'));

        expect(landing(response)).toEqual(landingOf(complex.coral, 'unit-gone'));
        expect(await connectionOf(complex.coral)).toBeUndefined();
        expect(google.revoked).toEqual(['refresh-one']);
    });

    it('a change of owner not committed yet makes the return wait, and it saves nothing', async () => {
        const newOwner = (await createOwner()).id;
        const state = await leaveFor(complex.coral);

        let returning: Promise<Response> | undefined;
        await getDb().transaction(async (tx) => {
            await tx
                .update(accommodations)
                .set({ ownerId: newOwner })
                .where(eq(accommodations.id, complex.accommodationId));
            returning = comeBack(state, 'one');
            await waitForWaiters(1);
        });
        if (!returning) throw new Error('Nothing ran');

        expect(landing(await returning)).toEqual(landingOf(complex.coral, 'unit-gone'));
        expect(await connectionOf(complex.coral)).toBeUndefined();
    });
});

describe('choosing the calendar', () => {
    it('AC-7.16: a shared calendar another account connected answers 409 and keeps the previous one', async () => {
        await connected(complex.coral, 'one');
        await connected(complex.ceibo, 'two');
        expect((await choose(complex.coral, SHARED)).status).toBe(200);
        const before = await connectionOf(complex.ceibo);

        const response = await choose(complex.ceibo, SHARED);

        expect(await refusalOf(response)).toEqual({
            status: 409,
            code: 'CALENDAR_ALREADY_CONNECTED',
            details: { unitName: 'Coral', listingName: 'El Palmar' }
        });
        expect(await connectionOf(complex.ceibo)).toEqual(before);
        expect(await daysOf(complex.ceibo)).toEqual(fromGoogle(6));
    });

    it('which events block nights is of one connection: unit, other unit and listing (HOS-4604)', async () => {
        const listing = await seedCommonListing({ ownerId, name: 'La Casita' });
        listings.push(listing);
        for (const account of ['one', 'two', 'three']) google.free.set(mainOf(account), [8]);
        await connected(complex.coral, 'one');
        await connected(complex.ceibo, 'two');
        const back = await comeBack(await leave('/calendar-sync/connect-google', listing), 'three');
        expect(landing(back).calendarSync).toBe('connected');
        const listingRow = async () =>
            (
                await getDb()
                    .select()
                    .from(accommodationCalendarSync)
                    .where(eq(accommodationCalendarSync.accommodationId, listing))
            )[0];
        const scopeOf = async (unitId: string) => {
            const { units } = (await (await call('GET', '/units/calendar-sync/status')).json())
                .data;
            return units.find((unit: { unitId: string }) => unit.unitId === unitId).connections[0];
        };
        const before = [await connectionOf(complex.ceibo), await listingRow()];
        expect(await daysOf(complex.coral)).toEqual(fromGoogle(5, 8));
        google.read = [];

        // A unit: only its connection changes, and only its calendar is read again.
        expect((await choose(complex.coral, mainOf('one'), 'BUSY_ONLY')).status).toBe(200);

        expect(google.read).toEqual([mainOf('one')]);
        expect(await daysOf(complex.coral)).toEqual(fromGoogle(5));
        expect(await daysOf(complex.ceibo)).toEqual(fromGoogle(6, 8));
        expect([await connectionOf(complex.ceibo), await listingRow()]).toEqual(before);
        expect(await scopeOf(complex.coral)).toMatchObject({
            eventScope: 'BUSY_ONLY',
            requiresReconnect: false
        });
        expect(await scopeOf(complex.ceibo)).toMatchObject({ eventScope: 'ALL' });

        // The listing: the same, the other way round.
        const units = [await connectionOf(complex.coral), await connectionOf(complex.ceibo)];
        google.read = [];
        const chosen = await call('PUT', '/calendar-sync/google/calendar', {
            listing,
            body: { calendarId: mainOf('three'), eventScope: 'BUSY_ONLY' }
        });

        expect(chosen.status).toBe(200);
        expect(google.read).toEqual([mainOf('three')]);
        expect((await listingRow())?.eventScope).toBe('BUSY_ONLY');
        expect([await connectionOf(complex.coral), await connectionOf(complex.ceibo)]).toEqual(
            units
        );

        // Choosing again without saying it keeps the stored one.
        expect((await choose(complex.coral, SHARED)).status).toBe(200);
        expect((await connectionOf(complex.coral))?.eventScope).toBe('BUSY_ONLY');
    });

    it('replaces the nights of that unit, never the ones of another nor the ones by hand', async () => {
        await connected(complex.coral, 'one');
        await connected(complex.ceibo, 'two');
        await takeInCoral(MANUAL, 9);

        const response = await choose(complex.coral, SHARED);

        expect((await response.json()).data).toMatchObject({
            calendarId: SHARED,
            sync: { status: 'ok' }
        });
        expect(await daysOf(complex.coral)).toEqual([...fromGoogle(7), `${MANUAL} ${inDays(9)}`]);
        expect(await daysOf(complex.ceibo)).toEqual(fromGoogle(6));
    });

    it('does not write the calendar of one account over the connection of another', async () => {
        await connected(complex.coral, 'one');
        // The owner reconnects with another account while the list of the first one is read.
        let reconnected = false;
        vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
            const answer = googleAnswer(String(url), init);
            if (!reconnected && String(url).includes('calendarList?')) {
                reconnected = true;
                await connected(complex.coral, 'two');
            }
            return answer;
        });

        const response = await choose(complex.coral, mainOf('one'));

        expect(reconnected).toBe(true);
        expect(response.status).toBe(404);
        const scope = { accommodationId: complex.accommodationId, unitId: complex.coral };
        expect(await getGoogleCredential(scope)).toMatchObject({
            externalCalendarId: mainOf('two'),
            refreshToken: 'refresh-two'
        });
        expect(await daysOf(complex.coral)).toEqual(fromGoogle(6));
    });

    it('answers 404 without a connection and 400 for a calendar of another account', async () => {
        expect((await choose(complex.coral, SHARED)).status).toBe(404);
        expect((await call('GET', `${googleOf(complex.coral)}/calendars`)).status).toBe(404);
        await connected(complex.coral, 'one');
        expect((await choose(complex.coral, mainOf('two'))).status).toBe(400);
    });
});

describe('reconnecting', () => {
    it('with the same account keeps the chosen calendar and its nights', async () => {
        await connected(complex.coral, 'one');
        await choose(complex.coral, SHARED);
        await takeInCoral(GOOGLE_CALENDAR, -1);

        await connected(complex.coral, 'one');

        expect((await connectionOf(complex.coral))?.externalCalendarId).toBe(SHARED);
        // The sync only replaces from today on: a past night survives because nothing was purged.
        expect(await daysOf(complex.coral)).toEqual(fromGoogle(-1, 7).sort());
    });

    it('with another account takes away every night of the calendar it no longer reads', async () => {
        await connected(complex.coral, 'one');
        await takeInCoral(GOOGLE_CALENDAR, -1);

        await connected(complex.coral, 'two');

        expect((await connectionOf(complex.coral))?.externalCalendarId).toBe(mainOf('two'));
        expect(await daysOf(complex.coral)).toEqual(fromGoogle(6));
    });

    it('a disconnected unit whose calendar feeds another one by now starts with the main one', async () => {
        await connected(complex.coral, 'one');
        await choose(complex.coral, SHARED);
        await disconnectCalendarConnection({
            accommodationId: complex.accommodationId,
            unitId: complex.coral,
            provider: GOOGLE_CALENDAR,
            logger: apiLogger
        });
        await connected(complex.ceibo, 'two');
        expect((await choose(complex.ceibo, SHARED)).status).toBe(200);

        await connected(complex.coral, 'one');

        expect((await connectionOf(complex.coral))?.externalCalendarId).toBe(mainOf('one'));
    });
});

describe('who may ask', () => {
    it.each([
        ['POST', '/connect', {}],
        ['GET', '/calendars', undefined],
        ['PUT', '/calendar', { calendarId: SHARED }]
    ] as const)('%s %s: 404 for a listing, or a unit, of somebody else', async (method, path, body) => {
        const stranger = (await createOwner()).id;
        const other = await seedComplex({ ownerId });
        listings.push(other.accommodationId);

        const asStranger = await call(method, `${googleOf(complex.coral)}${path}`, {
            body,
            as: stranger
        });
        const ofAnotherListing = await call(method, `${googleOf(other.coral)}${path}`, { body });

        expect([asStranger.status, ofAnotherListing.status]).toEqual([404, 404]);
        expect(asStranger.headers.get('set-cookie') ?? '').not.toContain('gcal_oauth_state');
    });
});

describe('the routes that do not name a unit', () => {
    it.each([
        ['POST', '/calendar-sync/connect-google', {}],
        ['GET', '/calendar-sync/google/calendars', undefined],
        ['PUT', '/calendar-sync/google/calendar', { calendarId: SHARED }]
    ] as const)('%s %s answers 422 UNIT_REQUIRED in a complex', async (method, path, body) => {
        const response = await call(method, path, { body });

        expect(await refusalOf(response)).toMatchObject({ status: 422, code: 'UNIT_REQUIRED' });
    });

    it('a common listing connects, lands and chooses as it always did', async () => {
        const listing = await seedCommonListing({ ownerId });
        listings.push(listing);

        const response = await comeBack(
            await leave('/calendar-sync/connect-google', listing),
            'one'
        );

        expect(response.headers.get('location')).toBe(
            `${new URL(env.HOSPEDA_SITE_URL ?? '').origin}${RETURN_TO}?calendarSync=connected&accommodationId=${listing}`
        );
        const scope = { accommodationId: listing, unitId: null };
        expect((await getGoogleCredential(scope))?.externalCalendarId).toBe('primary');
        const chosen = await call('PUT', '/calendar-sync/google/calendar', {
            listing,
            body: { calendarId: SHARED }
        });
        expect(chosen.status).toBe(200);
        expect((await getGoogleCredential(scope))?.externalCalendarId).toBe(SHARED);
    });
});
