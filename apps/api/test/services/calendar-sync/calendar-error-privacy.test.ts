/**
 * HOS-4082: what the calendar code logs, stores or rethrows about a failed query carries no
 * value of that query. The errors are real `DrizzleQueryError`s, whose message holds them.
 */
import { OccupancySourceEnum, ServiceErrorCode } from '@repo/schemas';
import { extractPostgresErrorCause, ServiceError } from '@repo/service-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    CALENDAR_SECRETS,
    expectNoCalendarSecret,
    expectOnlyTheCode,
    failedCalendarQuery
} from '../../helpers/calendar-secrets';

const mocks = vi.hoisted(() => ({
    fillFeedDigest: vi.fn(),
    fillProviderAccountDigest: vi.fn(),
    replaceFutureSyncOccupancy: vi.fn(),
    updateSyncState: vi.fn(),
    updateExternalCalendarId: vi.fn(),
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
    accommodationCalendarSyncModel: {
        updateSyncState: mocks.updateSyncState,
        updateExternalCalendarId: mocks.updateExternalCalendarId
    },
    accommodationOccupancyModel: {
        replaceFutureSyncOccupancy: mocks.replaceFutureSyncOccupancy
    },
    getDb: () => ({}),
    lockCalendarFeedsOfOwner: async () => 'owner-1',
    shareListingForCalendarWrite: async () => true,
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
vi.mock('../../../src/services/calendar-sync/calendar-feed-digest.js', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    buildGoogleFeedDigest: () => DIGEST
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
const { listGoogleCalendars, selectGoogleCalendar } = await import(
    '../../../src/services/google-calendar/google-calendar-selection.service.js'
);
const { syncAccommodationIcalCalendar } = await import(
    '../../../src/services/ical-calendar/ical-calendar-sync.service.js'
);
const { hideQueryValues } = await import('../../../src/utils/hide-query-values.js');

const DIGEST = CALENDAR_SECRETS.fingerprint;
const { GOOGLE_CALENDAR, AIRBNB } = OccupancySourceEnum;
const listing = { accommodationId: 'acc-1', unitId: null };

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
        mocks.fillProviderAccountDigest.mockRejectedValue(failedCalendarQuery());
        mocks.replaceFutureSyncOccupancy.mockResolvedValue({ removed: 0, inserted: 0 });

        const result = await syncAccommodationCalendar(listing);

        expect(result.status).toBe('ok');
        expect(mocks.log.warn).toHaveBeenCalledTimes(1);
        expect(mocks.log.warn.mock.calls[0]?.[0]).toMatchObject({ connectionId: 'conn-1' });
        expectOnlyTheCode(mocks.log.warn.mock.calls);
    });

    it.each([
        ['Google', () => syncAccommodationCalendar(listing)],
        ['iCal', () => syncAccommodationIcalCalendar({ ...listing, provider: AIRBNB })]
    ])('%s: the occupancy write and the state write that follows it', async (_name, sync) => {
        mocks.replaceFutureSyncOccupancy.mockRejectedValue(failedCalendarQuery());
        mocks.updateSyncState.mockRejectedValue(failedCalendarQuery());

        const result = await sync();

        expect(result).toMatchObject({ status: 'error', kind: 'unknown' });
        expectOnlyTheCode(result);
        expectOnlyTheCode(mocks.updateSyncState.mock.calls);
        expectOnlyTheCode(mocks.log.error.mock.calls);
    });

    it('saving a refreshed token reports the code in the stored message', async () => {
        mocks.getGoogleCredentialByConnection.mockResolvedValue(credential({ expiresAt: null }));
        mocks.saveRefreshedGoogleTokens.mockRejectedValue(failedCalendarQuery());

        const result = await syncAccommodationCalendar(listing);

        expect(result).toMatchObject({ status: 'error', kind: 'transient' });
        expectOnlyTheCode(mocks.updateSyncState.mock.calls);
    });

    it.each([
        [
            'read',
            () => mocks.getGoogleCredentialByConnection.mockRejectedValue(failedCalendarQuery())
        ],
        [
            'check',
            () => mocks.findAccountRevocationContext.mockRejectedValue(failedCalendarQuery())
        ],
        [
            'delete',
            () => {
                mocks.findAccountRevocationContext.mockResolvedValue({
                    ownDigest: null,
                    siblingDigests: []
                });
                mocks.deleteConnectionByCredential.mockRejectedValue(failedCalendarQuery());
            }
        ]
    ])('revoking: the reason of a failed %s', async (_name, arrange) => {
        arrange();

        const result = await calendarConnectionRevocationAdapter.revoke({
            connectionId: 'conn-1',
            provider: GOOGLE_CALENDAR
        });

        expect(result).toMatchObject({ revoked: false });
        expectOnlyTheCode(result);
    });

    it('saving a connection rethrows the code but not the digest', async () => {
        mocks.findConnectedFeed.mockRejectedValue(failedCalendarQuery());

        const failure = await saveUnlessConnected({
            scope: { ...listing, provider: GOOGLE_CALENDAR },
            feedDigest: DIGEST,
            save: async () => undefined
        }).catch((error: unknown) => error as Error);

        expectOnlyTheCode([failure?.message, failure?.stack, failure?.cause]);
        expect(extractPostgresErrorCause(failure)?.code).toBe('40P01');
    });

    it('the message of the token read, when that query fails', async () => {
        mocks.getGoogleCredentialByConnection.mockRejectedValue(failedCalendarQuery());

        const result = await syncAccommodationCalendar(listing);

        expect(result).toMatchObject({ status: 'error', kind: 'unknown' });
        expectOnlyTheCode(result);
        expectOnlyTheCode(mocks.updateSyncState.mock.calls);
    });

    it('the message of the events read, whatever it throws', async () => {
        vi.stubGlobal('fetch', async () => {
            throw failedCalendarQuery();
        });

        const result = await syncAccommodationCalendar(listing);

        expect(result).toMatchObject({ status: 'error', kind: 'unknown' });
        expectOnlyTheCode(result);
        expectOnlyTheCode(mocks.updateSyncState.mock.calls);
    });

    it('completing the calendar digest logs the code', async () => {
        mocks.getGoogleCredential.mockResolvedValue(credential({ hasFeedDigest: false }));
        mocks.fillFeedDigest.mockRejectedValue(failedCalendarQuery());
        mocks.replaceFutureSyncOccupancy.mockResolvedValue({ removed: 0, inserted: 0 });

        expect((await syncAccommodationCalendar(listing)).status).toBe('ok');

        expectOnlyTheCode(mocks.log.warn.mock.calls);
    });

    it.each([
        ['listing the calendars', () => listGoogleCalendars({ accommodationId: 'acc-1' })],
        ['choosing a calendar', () => selectGoogleCalendar({ ...listing, calendarId: 'any' })]
    ])('%s answers the code', async (_name, run) => {
        mocks.getGoogleCredentialByConnection.mockRejectedValue(failedCalendarQuery());

        const result = await run();

        expect(result.status).toBe('upstream_error');
        expectOnlyTheCode(result);
    });

    it('looking for the other unit after a clash rethrows the code', async () => {
        const clash = Object.assign(new Error('clash'), {
            code: '23505',
            constraint: 'digest_uq'
        });
        mocks.findConnectedFeed
            .mockResolvedValueOnce(null)
            .mockRejectedValueOnce(failedCalendarQuery());

        const failure = await saveUnlessConnected({
            scope: { ...listing, provider: GOOGLE_CALENDAR },
            feedDigest: DIGEST,
            save: async () => {
                throw clash;
            }
        }).catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(Error);
        expectOnlyTheCode(failure);
    });
});

describe('what Google answers is not repeated (HOS-4082)', () => {
    /** Google quoting every value back, as an error body may. */
    const quoting = (status: number, code: string) =>
        Response.json(
            { error: code, error_description: Object.values(CALENDAR_SECRETS).join(' ') },
            { status }
        );

    it.each([
        ['a rejected refresh', 400, 'invalid_grant'],
        ['an outage of the refresh', 503, 'backend_error']
    ])('%s', async (_name, status, code) => {
        mocks.getGoogleCredentialByConnection.mockResolvedValue(
            credential({ expiresAt: null, refreshToken: CALENDAR_SECRETS.token })
        );
        vi.stubGlobal('fetch', async () => quoting(status, code));

        const result = await syncAccommodationCalendar(listing);

        expect(result.status).toBe('error');
        expectNoCalendarSecret([result, mocks.updateSyncState.mock.calls, mocks.log]);
    });

    it('a refused calendar read', async () => {
        vi.stubGlobal('fetch', async () => quoting(403, 'forbidden'));

        const result = await syncAccommodationCalendar(listing);

        expect(result).toMatchObject({ status: 'error', kind: 'terminal' });
        expectNoCalendarSecret([result, mocks.updateSyncState.mock.calls, mocks.log]);
    });

    it('a refused revocation, and a request that fails before any answer', async () => {
        mocks.getGoogleCredentialByConnection.mockResolvedValue(
            credential({ refreshToken: CALENDAR_SECRETS.token })
        );
        mocks.findAccountRevocationContext.mockResolvedValue({
            ownDigest: DIGEST,
            siblingDigests: []
        });
        const revoke = () =>
            calendarConnectionRevocationAdapter.revoke({
                connectionId: 'conn-1',
                provider: GOOGLE_CALENDAR
            });

        vi.stubGlobal('fetch', async () => quoting(500, 'backend_error'));
        const refused = await revoke();
        vi.stubGlobal('fetch', async () => {
            throw failedCalendarQuery();
        });
        const failed = await revoke();

        expect(refused).toMatchObject({
            reason: 'google revocation failed (google responded 500)'
        });
        expectNoCalendarSecret(refused);
        expectOnlyTheCode(failed);
    });
});

describe('hideQueryValues', () => {
    it('finds the failed query under the errors that wrap it', () => {
        const wrapped = new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            `An unexpected error occurred: ${failedCalendarQuery().message}`,
            failedCalendarQuery()
        );

        const hidden = hideQueryValues({ error: wrapped });

        expectOnlyTheCode([hidden.message, hidden.stack, hidden.cause]);
    });

    it('returns any other error as it is', () => {
        const error = new Error('Google OAuth token request failed with status 503');

        expect(hideQueryValues({ error })).toBe(error);
        expect(hideQueryValues({ error: 'plain text' }).message).toBe('plain text');
    });
});
