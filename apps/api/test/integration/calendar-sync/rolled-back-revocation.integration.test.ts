/**
 * A rollback after Google closed the grant (HOS-4082).
 *
 * A revocation cannot be undone, so the connection comes back active with a credential Google
 * no longer accepts. The sweep must ask the host to reconnect and then leave Google alone.
 * Everything is real except Google, which answers as it does for a revoked grant.
 */
import { accommodationCalendarSync, accommodationCalendarSyncModel, eq, getDb } from '@repo/db';
import { CalendarSyncStatusEnum, OccupancySourceEnum } from '@repo/schemas';
import {
    cascadeCalendarConnectionsOnAccommodationDelete,
    getCalendarConnectionRevocationPort,
    REVOCATION_FAILURE_PREFIX,
    setCalendarConnectionRevocationPort
} from '@repo/service-core';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { calendarSyncGoogleJob } from '../../../src/cron/jobs/calendar-sync-google.job';
import { calendarConnectionRevocationAdapter } from '../../../src/services/calendar-sync/calendar-connection-revocation.adapter';
import { buildProviderAccountDigest } from '../../../src/services/calendar-sync/provider-account-digest';
import { saveGoogleConnection } from '../../../src/services/google-calendar/google-calendar-credential.repository';
import { validateApiEnv } from '../../../src/utils/env';
import { apiLogger } from '../../../src/utils/logger';
import { testDb } from '../../e2e/setup/test-database';
import { createOwner } from '../listing-publication/publication-routes.helpers';
import { ensureVaultKey, seedCommonListing } from './unit-calendars.helpers';

/** Requests that reached the fake Google, by endpoint. */
let asked: string[];
/** What Google answers instead of the usual, by endpoint, when a test sets it. */
let trouble: Partial<Record<'token' | 'calendar', () => Response>>;
/** Whether the first grant was revoked. */
let revoked: boolean;
let ownerId: string;
let accommodationId: string;
const previousPort = getCalendarConnectionRevocationPort();

/** Google for one account: once revoked, its access and refresh tokens are refused. */
function googleAnswer(url: string, init?: RequestInit): Response {
    if (url === 'https://oauth2.googleapis.com/revoke') {
        revoked = true;
        return new Response('{}');
    }
    if (url === 'https://oauth2.googleapis.com/token') {
        asked.push('token');
        if (trouble.token) return trouble.token();
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    if (!url.startsWith('https://www.googleapis.com/calendar/v3/')) {
        throw new Error('Unexpected outbound request');
    }
    asked.push('calendar');
    if (trouble.calendar) return trouble.calendar();
    const isOldGrant = new Headers(init?.headers).get('authorization') === 'Bearer access-old';
    return revoked && isOldGrant
        ? Response.json({ error: { code: 401 } }, { status: 401 })
        : Response.json({ id: 'main@example.test', items: [] });
}

const connect = (grant: 'old' | 'new') =>
    saveGoogleConnection({
        accommodationId,
        unitId: null,
        externalCalendarId: 'main@example.test',
        accessToken: `access-${grant}`,
        refreshToken: `refresh-${grant}`,
        tokenExpiresAt: new Date(Date.now() + 3_600_000),
        createdById: ownerId
    });

/** Changes the connection row without going through the services. */
const patchRow = (values: Partial<typeof accommodationCalendarSync.$inferInsert>) =>
    getDb()
        .update(accommodationCalendarSync)
        .set(values)
        .where(eq(accommodationCalendarSync.accommodationId, accommodationId));

const readRow = () =>
    accommodationCalendarSyncModel.findByAccommodationAndProvider({
        accommodationId,
        unitId: null,
        provider: OccupancySourceEnum.GOOGLE_CALENDAR
    });

/** Runs the six-hourly job and returns its counts with what it asked Google. */
async function sweep() {
    asked = [];
    const { success, details } = await calendarSyncGoogleJob.handler({
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: new Date(),
        runId: 'run-hos-4082',
        correlationId: crypto.randomUUID(),
        dryRun: false
    });
    return { success, needsReconnect: details?.needsReconnect, ok: details?.ok, asked };
}

beforeAll(async () => {
    ensureVaultKey();
    await testDb.setup();
    validateApiEnv();
    setCalendarConnectionRevocationPort(calendarConnectionRevocationAdapter);
});

afterAll(async () => {
    setCalendarConnectionRevocationPort(previousPort);
    await testDb.teardown();
});

beforeEach(async () => {
    await getDb().delete(accommodationCalendarSync);
    ownerId = (await createOwner()).id;
    accommodationId = await seedCommonListing({ ownerId });
    asked = [];
    trouble = {};
    revoked = false;
    vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) =>
        googleAnswer(String(url), init)
    );
    await connect('old');
    await patchRow({
        providerAccountDigest: buildProviderAccountDigest({
            primaryCalendarId: 'main@example.test'
        })
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

it('asks the host to reconnect, stops asking Google, and syncs again after reconnecting', async () => {
    await expect(
        getDb().transaction(async (tx) => {
            const result = await cascadeCalendarConnectionsOnAccommodationDelete({
                accommodationId,
                tx,
                logger: apiLogger
            });
            expect(result.revoked).toBe(1);
            throw new Error('rolled back');
        })
    ).rejects.toThrow('rolled back');
    expect(await readRow()).toMatchObject({ isActive: true, lastSyncStatus: 'PENDING' });

    // The access token still looks valid here, so the calendar API is who refuses it.
    expect(await sweep()).toEqual({
        success: true,
        needsReconnect: 1,
        ok: 0,
        asked: ['calendar']
    });
    expect(await readRow()).toMatchObject({
        isActive: true,
        lastSyncStatus: CalendarSyncStatusEnum.ERROR
    });

    // Once it expires, the refresh gets the invalid grant.
    await patchRow({ tokenExpiresAt: new Date(Date.now() - 1000) });
    expect(await sweep()).toMatchObject({ success: true, needsReconnect: 1, asked: ['token'] });
    expect(await readRow()).toMatchObject({
        lastSyncStatus: CalendarSyncStatusEnum.ERROR,
        lastErrorMessage: expect.stringContaining('invalid_grant')
    });

    // From here on the credential is known to be dead: no more requests.
    expect(await sweep()).toMatchObject({ success: true, needsReconnect: 1, asked: [] });

    await connect('new');
    expect(await sweep()).toMatchObject({ success: true, needsReconnect: 0, ok: 1 });
    expect(await readRow()).toMatchObject({ lastSyncStatus: CalendarSyncStatusEnum.OK });
});

const quota = () =>
    Response.json({ error: { code: 429, status: 'RESOURCE_EXHAUSTED' } }, { status: 429 });
const offline = () => {
    throw new TypeError('fetch failed');
};

it.each<[string, 'token' | 'calendar', () => Response]>([
    ['the network fails', 'token', offline],
    ['the network fails', 'calendar', offline],
    ['Google is down (503)', 'token', () => new Response('', { status: 503 })],
    ['Google is down (503)', 'calendar', () => new Response('', { status: 503 })],
    ['the quota is spent (429)', 'token', quota],
    ['the quota is spent (429)', 'calendar', quota],
    ['Google forbids it (403)', 'token', () => new Response('', { status: 403 })],
    ['Google forbids it (403)', 'calendar', () => new Response('', { status: 403 })],
    [
        'our client is misconfigured',
        'token',
        () => Response.json({ error: 'invalid_client' }, { status: 401 })
    ],
    ['the 400 says nothing', 'token', () => new Response('', { status: 400 })]
])('keeps retrying when %s at the %s endpoint', async (_name, endpoint, answer) => {
    if (endpoint === 'token') await patchRow({ tokenExpiresAt: new Date(Date.now() - 1000) });
    trouble = { [endpoint]: answer };

    await sweep();
    expect(await readRow()).toMatchObject({ lastSyncStatus: CalendarSyncStatusEnum.ERROR });

    expect((await sweep()).asked).toContain(endpoint);

    trouble = {
        token: () => Response.json({ access_token: 'access-2', expires_in: 3600, token_type: 'B' })
    };
    expect(await sweep()).toMatchObject({ success: true, ok: 1 });
    expect(await readRow()).toMatchObject({
        lastSyncStatus: CalendarSyncStatusEnum.OK,
        lastErrorMessage: null
    });
});

it('does not take the mark of a failed revocation for a rejected grant', async () => {
    const row = await readRow();
    if (!row) throw new Error('The connection was not stored');
    await accommodationCalendarSyncModel.deactivate({ connectionId: row.id });
    await accommodationCalendarSyncModel.markRevocationFailed({
        connectionId: row.id,
        errorMessage: `${REVOCATION_FAILURE_PREFIX}: Google rejected the refresh token (invalid_grant)`
    });
    await patchRow({ isActive: true });

    expect(await sweep()).toMatchObject({ ok: 1, needsReconnect: 0 });
});
