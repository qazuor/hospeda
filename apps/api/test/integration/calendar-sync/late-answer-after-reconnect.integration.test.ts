/**
 * Google answers an old credential after the host reconnected (HOS-4082).
 *
 * Reconnecting keeps the row id and replaces the credential, so what an attempt that started
 * before learns about the old one must not be written over the new one. The rows, the vault
 * and the sweep are real; only Google is fake.
 */
import {
    accommodationCalendarSync,
    accommodationCalendarSyncModel,
    accommodationOccupancyModel,
    type DrizzleClient,
    eq,
    getDb,
    type StoredCalendarConnection,
    sql
} from '@repo/db';
import { OccupancySourceEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { calendarSyncGoogleJob } from '../../../src/cron/jobs/calendar-sync-google.job';
import {
    getGoogleCredential,
    saveGoogleConnection
} from '../../../src/services/google-calendar/google-calendar-credential.repository';
import { syncAccommodationCalendar } from '../../../src/services/google-calendar/google-calendar-sync.service';
import { validateApiEnv } from '../../../src/utils/env';
import { encryptSecret } from '../../../src/utils/oauth-vault';
import { testDb } from '../../e2e/setup/test-database';
import { createOwner } from '../listing-publication/publication-routes.helpers';
import { ensureVaultKey, seedCommonListing } from './unit-calendars.helpers';

type Grant = 'old' | 'new';
type Endpoint = 'token' | 'events' | 'calendar';
const HOUR = 3_600_000;

let ownerId: string;
let accommodationId: string;
/** What the fake Google answers to a request made with the old credential, by endpoint. */
let oldAnswer: Record<Endpoint, () => Response>;
/** Endpoint where a request of the old credential waits, and the switches of that wait. */
let heldAt: Endpoint | undefined;
let reached: ReturnType<typeof gate>;
let release: ReturnType<typeof gate>;

function gate() {
    let resolve: () => void = () => undefined;
    const promise = new Promise<void>((open) => {
        resolve = open;
    });
    return { promise, resolve };
}

const invalidGrant = () => Response.json({ error: 'invalid_grant' }, { status: 400 });
const unavailable = () => new Response('', { status: 503 });
const refreshed = (extra: object = {}) =>
    Response.json({
        access_token: 'access-old-2',
        expires_in: 3600,
        token_type: 'Bearer',
        ...extra
    });

/** One future stay, named after the account it comes from. */
function eventsOf(grant: Grant): Response {
    const day = (offset: number) =>
        new Date(Date.now() + offset * 24 * HOUR).toISOString().slice(0, 10);
    return Response.json({
        items: [{ id: `stay-${grant}`, start: { date: day(2) }, end: { date: day(3) } }]
    });
}

async function google(url: string, init?: RequestInit): Promise<Response> {
    const isToken = url === 'https://oauth2.googleapis.com/token';
    if (!isToken && !url.startsWith('https://www.googleapis.com/calendar/v3/')) {
        throw new Error('Unexpected outbound request');
    }
    const secret = isToken
        ? String(init?.body)
        : (new Headers(init?.headers).get('authorization') ?? '');
    const grant: Grant = secret.includes('-old') ? 'old' : 'new';
    const endpoint: Endpoint = isToken ? 'token' : url.includes('/events') ? 'events' : 'calendar';
    if (grant === 'new') {
        if (endpoint === 'calendar') return Response.json({ id: 'main-new@example.test' });
        return endpoint === 'events'
            ? eventsOf('new')
            : Response.json({ access_token: 'access-new-2', expires_in: 3600, token_type: 'B' });
    }
    if (heldAt === endpoint) {
        reached.resolve();
        await release.promise;
    }
    return oldAnswer[endpoint]();
}

/** Connects through the service, as the callback of the host does. */
const connect = (grant: Grant, expiresInMs: number) =>
    saveGoogleConnection({
        accommodationId,
        unitId: null,
        externalCalendarId: 'primary',
        accessToken: `access-${grant}`,
        refreshToken: `refresh-${grant}`,
        tokenExpiresAt: new Date(Date.now() + expiresInMs),
        createdById: ownerId
    });

/** Reconnects with the new credential inside a transaction that the caller keeps open. */
async function reconnectWithin(tx: DrizzleClient): Promise<void> {
    const access = encryptSecret({ plaintext: 'access-new' });
    const refresh = encryptSecret({ plaintext: 'refresh-new' });
    await accommodationCalendarSyncModel.upsertConnection(
        {
            accommodationId,
            unitId: null,
            provider: OccupancySourceEnum.GOOGLE_CALENDAR,
            externalCalendarId: 'primary',
            accessTokenCiphertext: access.ciphertext,
            accessTokenIv: access.iv,
            accessTokenAuthTag: access.authTag,
            refreshTokenCiphertext: refresh.ciphertext,
            refreshTokenIv: refresh.iv,
            refreshTokenAuthTag: refresh.authTag,
            tokenExpiresAt: new Date(Date.now() + HOUR),
            createdById: ownerId
        },
        tx
    );
}

const readRow = async (): Promise<StoredCalendarConnection> => {
    const row = await accommodationCalendarSyncModel.findByAccommodationAndProvider({
        accommodationId,
        unitId: null,
        provider: OccupancySourceEnum.GOOGLE_CALENDAR
    });
    if (row === null) throw new Error('The connection is gone');
    return row as StoredCalendarConnection;
};

const importedEvents = async () =>
    (await accommodationOccupancyModel.findByAccommodation({ accommodationId })).map(
        ({ externalEventId }) => externalEventId
    );

const sync = () => syncAccommodationCalendar({ accommodationId, unitId: null });

async function sweep() {
    const { details } = await calendarSyncGoogleJob.handler({
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: new Date(),
        runId: 'run-hos-4082',
        correlationId: crypto.randomUUID(),
        dryRun: false
    });
    return {
        ok: details?.ok,
        errors: details?.errors,
        skipped: details?.skipped,
        needsReconnect: details?.needsReconnect
    };
}

const DISCARDED = { ok: 0, errors: 0, skipped: 1, needsReconnect: 0 };
const SYNCED = { ok: 1, errors: 0, skipped: 0, needsReconnect: 0 };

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
    oldAnswer = {
        token: refreshed,
        events: () => eventsOf('old'),
        calendar: () => Response.json({ id: 'main-old@example.test' })
    };
    heldAt = undefined;
    reached = gate();
    release = gate();
    vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) =>
        google(String(url), init)
    );
});

afterEach(() => {
    release.resolve();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('state changes after the provider responds (HOS-4082)', () => {
    const mark = 'HOS-663 REVOCATION_FAILED: still open';
    const disconnectAndMark = async () => {
        const { id } = await readRow();
        await accommodationCalendarSyncModel.deactivate({ connectionId: id });
        await accommodationCalendarSyncModel.markRevocationFailed({
            connectionId: id,
            errorMessage: mark
        });
    };
    /**
     * Starts a change once the days are written and before the outcome is. Both are one
     * transaction, so the change waits for it (HOS-4102).
     */
    const startAfterOccupancy = (work: () => Promise<unknown>) => {
        const original = accommodationOccupancyModel.replaceFutureSyncOccupancy.bind(
            accommodationOccupancyModel
        );
        const change: { done?: Promise<unknown> } = {};
        vi.spyOn(accommodationOccupancyModel, 'replaceFutureSyncOccupancy').mockImplementationOnce(
            async (...args) => {
                const result = await original(...args);
                change.done = work();
                await vi.waitFor(async () => {
                    const { rows } = await getDb().execute(
                        sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
                            WHERE datname = current_database() AND wait_event_type = 'Lock'`
                    );
                    expect(rows[0]?.waiting).toBe(1);
                });
                return result;
            }
        );
        return change;
    };

    it('preserves a revocation failure when a token failure arrives after disconnect', async () => {
        await connect('old', -HOUR);
        oldAnswer.token = unavailable;
        heldAt = 'token';
        const late = sync();
        await reached.promise;
        await disconnectAndMark();
        release.resolve();
        expect(await late).toMatchObject({ status: 'skipped' });
        expect(await readRow()).toMatchObject({ isActive: false, lastErrorMessage: mark });
    });

    it('preserves a revocation failure that arrives between the days and the success', async () => {
        await connect('old', HOUR);
        const change = startAfterOccupancy(disconnectAndMark);
        expect(await sync()).toMatchObject({ status: 'ok' });
        await change.done;
        expect(await readRow()).toMatchObject({ isActive: false, lastErrorMessage: mark });
    });

    it('a reconnect between the days and the success stays pending, and syncs next', async () => {
        await connect('old', HOUR);
        const change = startAfterOccupancy(() => connect('new', HOUR));
        expect(await sync()).toMatchObject({ status: 'ok' });
        await change.done;
        expect(await readRow()).toMatchObject({ lastSyncStatus: 'PENDING' });
        expect(await sweep()).toEqual(SYNCED);
        expect(await importedEvents()).toEqual(['stay-new']);
    });

    it('does not use a refreshed token that could not be saved', async () => {
        await connect('old', -HOUR);
        heldAt = 'token';
        const requests = vi.spyOn(globalThis, 'fetch');
        const late = sync();
        await reached.promise;
        await connect('new', HOUR);
        release.resolve();
        expect(await late).toMatchObject({ status: 'skipped' });
        expect(requests).toHaveBeenCalledTimes(1);
    });
});

describe('a failure of the old credential that arrives after a reconnect (HOS-4082)', () => {
    const failures = [
        ['invalid_grant', invalidGrant],
        ['a transient 503', unavailable]
    ] as const;

    it.each(failures)('%s is discarded once the new one synced', async (_name, answer) => {
        await connect('old', -HOUR);
        oldAnswer.token = answer;
        heldAt = 'token';
        const late = sweep();
        await reached.promise;
        await connect('new', HOUR);
        expect(await sync()).toMatchObject({ status: 'ok' });
        const synced = await readRow();

        release.resolve();

        expect(await late).toEqual(DISCARDED);
        expect(await readRow()).toEqual(synced);
        expect(await sweep()).toEqual(SYNCED);
    });

    it.each(
        failures
    )('%s waits for an uncommitted reconnect and is discarded', async (_name, answer) => {
        await connect('old', -HOUR);
        oldAnswer.token = answer;
        heldAt = 'token';
        const late = sweep();
        await reached.promise;

        // The reconnect holds the row in one database connection; the failure arrives in
        // another one and blocks on it. Reading first and writing later would not notice.
        await getDb().transaction(async (tx) => {
            await reconnectWithin(tx);
            const own = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
            const reconnecting = Number(own.rows[0]?.pid);
            release.resolve();
            await vi.waitFor(
                async () => {
                    const { rows } = await getDb().execute<{ pid: number }>(sql`
                        SELECT pid FROM pg_stat_activity
                        WHERE ${reconnecting}::int = ANY(pg_blocking_pids(pid))
                    `);
                    expect(rows).toHaveLength(1);
                    expect(Number(rows[0]?.pid)).not.toBe(reconnecting);
                },
                { timeout: 5000, interval: 25 }
            );
        });

        expect(await late).toEqual(DISCARDED);
        expect(await readRow()).toMatchObject({
            lastSyncStatus: 'PENDING',
            lastErrorMessage: null,
            lastSyncAt: null
        });
        expect(await sweep()).toEqual(SYNCED);
    });

    it('a new credential does not share the refresh of the old one', async () => {
        await connect('old', -HOUR);
        oldAnswer.token = invalidGrant;
        heldAt = 'token';
        const late = sync();
        await reached.promise;
        await connect('new', -HOUR);

        const fresh = sync();
        await vi.waitFor(async () => expect((await readRow()).lastSyncStatus).toBe('OK'), 5000);
        release.resolve();

        expect(await fresh).toMatchObject({ status: 'ok' });
        expect(await late).toMatchObject({ status: 'skipped' });
        expect(await readRow()).toMatchObject({ lastSyncStatus: 'OK', lastErrorMessage: null });
    });
});

describe('a success of the old credential that arrives after a reconnect (HOS-4082)', () => {
    it('its refreshed token does not replace the new one', async () => {
        await connect('old', -HOUR);
        heldAt = 'token';
        const late = sweep();
        await reached.promise;
        await connect('new', HOUR);
        const reconnected = await readRow();

        release.resolve();

        expect(await late).toEqual(DISCARDED);
        expect(await readRow()).toEqual(reconnected);
        expect(await getGoogleCredential({ accommodationId, unitId: null })).toMatchObject({
            accessToken: 'access-new'
        });
        expect(await importedEvents()).toEqual([]);
    });

    it('its events are not imported, though both accounts read "primary"', async () => {
        await connect('old', HOUR);
        heldAt = 'events';
        const late = sweep();
        await reached.promise;
        await connect('new', HOUR);
        const reconnected = await readRow();

        release.resolve();

        expect(await late).toEqual(DISCARDED);
        expect(await readRow()).toEqual(reconnected);
        expect(await importedEvents()).toEqual([]);
        expect(await sweep()).toEqual(SYNCED);
        expect(await importedEvents()).toEqual(['stay-new']);
    });

    it('the digest of its calendar is not stored for the new account', async () => {
        await connect('old', HOUR);
        await getDb()
            .update(accommodationCalendarSync)
            .set({ providerAccountDigest: 'known' })
            .where(eq(accommodationCalendarSync.accommodationId, accommodationId));
        heldAt = 'calendar';
        const late = sync();
        await reached.promise;
        expect(await readRow()).toMatchObject({ lastSyncStatus: 'OK' });
        await connect('new', HOUR);
        const reconnected = await readRow();

        release.resolve();
        await late;

        expect(await readRow()).toEqual(reconnected);
        expect(reconnected.feedDigest).toBeNull();
    });
});

describe('an attempt whose own refresh replaced the credential (HOS-4082)', () => {
    beforeEach(async () => {
        oldAnswer.token = () => refreshed({ refresh_token: 'refresh-old-2' });
        await connect('old', -HOUR);
    });

    it('still records its success and its digests', async () => {
        expect(await sweep()).toEqual(SYNCED);

        const row = await readRow();
        expect(row).toMatchObject({ lastSyncStatus: 'OK', lastErrorMessage: null });
        expect(row.feedDigest).not.toBeNull();
        expect(row.providerAccountDigest).not.toBeNull();
        expect(await importedEvents()).toEqual(['stay-old']);
        expect(await getGoogleCredential({ accommodationId, unitId: null })).toMatchObject({
            accessToken: 'access-old-2',
            refreshToken: 'refresh-old-2'
        });
    });

    it('still records its failure', async () => {
        oldAnswer.events = unavailable;

        expect(await sweep()).toMatchObject({ ok: 0, errors: 1 });
        expect(await readRow()).toMatchObject({ lastSyncStatus: 'ERROR' });
    });
});

it('a late success does not erase the mark of a disconnected calendar (HOS-4082)', async () => {
    await connect('old', HOUR);
    heldAt = 'events';
    const late = sweep();
    await reached.promise;
    const { id } = await readRow();
    await accommodationCalendarSyncModel.deactivate({ connectionId: id });
    await accommodationCalendarSyncModel.markRevocationFailed({
        connectionId: id,
        errorMessage: 'HOS-663 REVOCATION_FAILED: still open'
    });

    release.resolve();

    expect(await late).toEqual(DISCARDED);
    const [row] = await getDb()
        .select()
        .from(accommodationCalendarSync)
        .where(eq(accommodationCalendarSync.id, id));
    expect(row).toMatchObject({
        isActive: false,
        lastErrorMessage: 'HOS-663 REVOCATION_FAILED: still open'
    });
});
