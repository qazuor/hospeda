/**
 * HOS-4082: what the calendar code logs, stores or rethrows about a failed query carries no
 * value of that query. The errors are real `DrizzleQueryError`s, whose message holds them.
 */
import { OccupancySourceEnum, ServiceErrorCode } from '@repo/schemas';
import { extractPostgresErrorCause, ServiceError } from '@repo/service-core';
import { DrizzleQueryError } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    fillProviderAccountDigest: vi.fn(),
    replaceFutureSyncOccupancy: vi.fn(),
    updateSyncState: vi.fn(),
    findConnectedFeed: vi.fn(),
    findAccountRevocationContext: vi.fn(),
    deleteConnectionByCredential: vi.fn(),
    getGoogleCredential: vi.fn(),
    getGoogleCredentialByConnection: vi.fn(),
    getIcalCredential: vi.fn(),
    saveRefreshedGoogleTokens: vi.fn(),
    log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

vi.mock('@repo/db', () => ({
    ...mocks,
    CALENDAR_FEED_DIGEST_UNIQUE: 'digest_uq',
    accommodationCalendarSyncModel: { updateSyncState: mocks.updateSyncState },
    accommodationOccupancyModel: {
        replaceFutureSyncOccupancy: mocks.replaceFutureSyncOccupancy
    },
    getDb: () => ({}),
    lockCalendarFeedsOfOwner: async () => 'owner-1',
    sql: () => 'sql',
    withTransaction: async (run: (tx: unknown) => Promise<unknown>) =>
        run({ execute: async () => undefined })
}));
vi.mock('../../../src/utils/logger.js', () => ({ apiLogger: mocks.log }));
vi.mock(
    '../../../src/services/google-calendar/google-calendar-credential.repository.js',
    () => mocks
);
vi.mock('../../../src/services/ical-calendar/ical-credential.repository.js', () => mocks);
vi.mock('../../../src/services/ical-calendar/ical-parser.js', () => ({
    fetchAndParseIcsFeed: async () => ({ ok: true, rows: [] })
}));
vi.mock('../../../src/services/calendar-sync/provider-account-digest.js', () => ({
    buildProviderAccountDigest: () => DIGEST
}));

const { calendarConnectionRevocationAdapter } = await import(
    '../../../src/services/calendar-sync/calendar-connection-revocation.adapter.js'
);
const { saveUnlessConnected } = await import(
    '../../../src/services/calendar-sync/calendar-duplicate-check.js'
);
const { syncAccommodationCalendar } = await import(
    '../../../src/services/google-calendar/google-calendar-sync.service.js'
);
const { syncAccommodationIcalCalendar } = await import(
    '../../../src/services/ical-calendar/ical-calendar-sync.service.js'
);
const { hideQueryValues } = await import('../../../src/utils/hide-query-values.js');

const DIGEST = 'b2'.repeat(32);
const { GOOGLE_CALENDAR, AIRBNB } = OccupancySourceEnum;
const listing = { accommodationId: 'acc-1', unitId: null };

/** A failed query whose parameters hold the digest, as Drizzle throws it. */
const failedQuery = () =>
    new DrizzleQueryError(
        'update "accommodation_calendar_sync" set "provider_account_digest" = $1',
        [DIGEST],
        Object.assign(new Error('deadlock detected'), { code: '40P01', severity: 'ERROR' })
    );

const credential = (overrides: object = {}) => ({
    connectionId: 'conn-1',
    unitId: null,
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: new Date(Date.now() + 3_600_000),
    externalCalendarId: 'primary',
    isActive: true,
    hasFeedDigest: true,
    hasProviderAccountDigest: true,
    credentialMark: { accessTokenIv: 'iv', refreshTokenIv: 'iv' },
    createdById: 'host-1',
    ...overrides
});

/** Checks a text (or whatever was logged) for the code and against the digest. */
function expectSafe(value: unknown): void {
    const text = JSON.stringify(value);
    expect(text).toContain('40P01');
    expect(text).not.toContain(DIGEST);
}

beforeEach(() => {
    vi.resetAllMocks();
    mocks.getGoogleCredential.mockImplementation(async () => credential());
    mocks.getGoogleCredentialByConnection.mockImplementation(async () => credential());
    mocks.getIcalCredential.mockResolvedValue(credential({ feedUrl: 'https://feed.test/a.ics' }));
    vi.stubGlobal('fetch', async (url: string | URL) =>
        String(url).includes('/token')
            ? Response.json({ access_token: 'new', expires_in: 3600, token_type: 'Bearer' })
            : Response.json({ id: 'main@example.test', items: [] })
    );
});

describe('a failed calendar query leaks no value (HOS-4082)', () => {
    it('completing the account digest logs the connection and the code', async () => {
        mocks.getGoogleCredential.mockResolvedValue(
            credential({ hasProviderAccountDigest: false })
        );
        mocks.fillProviderAccountDigest.mockRejectedValue(failedQuery());
        mocks.replaceFutureSyncOccupancy.mockResolvedValue({ removed: 0, inserted: 0 });

        const result = await syncAccommodationCalendar(listing);

        expect(result.status).toBe('ok');
        expect(mocks.log.warn).toHaveBeenCalledTimes(1);
        expect(mocks.log.warn.mock.calls[0]?.[0]).toMatchObject({ connectionId: 'conn-1' });
        expectSafe(mocks.log.warn.mock.calls);
    });

    it.each([
        ['Google', () => syncAccommodationCalendar(listing)],
        ['iCal', () => syncAccommodationIcalCalendar({ ...listing, provider: AIRBNB })]
    ])('%s: the occupancy write and the state write that follows it', async (_name, sync) => {
        mocks.replaceFutureSyncOccupancy.mockRejectedValue(failedQuery());
        mocks.updateSyncState.mockRejectedValue(failedQuery());

        const result = await sync();

        expect(result).toMatchObject({ status: 'error', kind: 'unknown' });
        expectSafe(result);
        expectSafe(mocks.updateSyncState.mock.calls);
        expectSafe(mocks.log.error.mock.calls);
    });

    it('saving a refreshed token reports the code in the stored message', async () => {
        mocks.getGoogleCredentialByConnection.mockResolvedValue(credential({ expiresAt: null }));
        mocks.saveRefreshedGoogleTokens.mockRejectedValue(failedQuery());

        const result = await syncAccommodationCalendar(listing);

        expect(result).toMatchObject({ status: 'error', kind: 'transient' });
        expectSafe(mocks.updateSyncState.mock.calls);
    });

    it.each([
        ['read', () => mocks.getGoogleCredentialByConnection.mockRejectedValue(failedQuery())],
        ['check', () => mocks.findAccountRevocationContext.mockRejectedValue(failedQuery())],
        [
            'delete',
            () => {
                mocks.findAccountRevocationContext.mockResolvedValue({
                    ownDigest: null,
                    siblingDigests: []
                });
                mocks.deleteConnectionByCredential.mockRejectedValue(failedQuery());
            }
        ]
    ])('revoking: the reason of a failed %s', async (_name, arrange) => {
        arrange();

        const result = await calendarConnectionRevocationAdapter.revoke({
            connectionId: 'conn-1',
            provider: GOOGLE_CALENDAR
        });

        expect(result).toMatchObject({ revoked: false });
        expectSafe(result);
    });

    it('saving a connection rethrows the code but not the digest', async () => {
        mocks.findConnectedFeed.mockRejectedValue(failedQuery());

        const failure = await saveUnlessConnected({
            scope: { ...listing, provider: GOOGLE_CALENDAR },
            feedDigest: DIGEST,
            save: async () => undefined
        }).catch((error: unknown) => error as Error);

        expectSafe([failure?.message, failure?.stack, failure?.cause]);
        expect(extractPostgresErrorCause(failure)?.code).toBe('40P01');
    });
});

describe('hideQueryValues', () => {
    it('finds the failed query under the errors that wrap it', () => {
        const wrapped = new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            `An unexpected error occurred: ${failedQuery().message}`,
            failedQuery()
        );

        const hidden = hideQueryValues({ error: wrapped });

        expectSafe([hidden.message, hidden.stack, hidden.cause]);
    });

    it('returns any other error as it is', () => {
        const error = new Error('Google OAuth token request failed with status 503');

        expect(hideQueryValues({ error })).toBe(error);
        expect(hideQueryValues({ error: 'plain text' }).message).toBe('plain text');
    });
});
