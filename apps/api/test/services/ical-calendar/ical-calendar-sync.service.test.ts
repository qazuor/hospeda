/**
 * iCal Feed Occupancy Sync Service Tests (HOS-162 Phase 3 — Layer C)
 *
 * Unit tests for `syncAccommodationIcalCalendar`, the declarative
 * full-window reconcile mirroring `google-calendar-sync.service.test.ts` but
 * for the simpler (no-token-refresh, no-pagination) iCal feed shape.
 *
 * Mocked collaborators:
 * - credential repository `getIcalCredential`
 * - parser `fetchAndParseIcsFeed`
 * - `@repo/db` models: `accommodationCalendarSyncModel.updateSyncState`,
 *   `accommodationOccupancyModel.replaceFutureSyncOccupancy`,
 *   `userModel.findById`, `accommodationModel.findById`
 * - `@repo/notifications` / notification-helper `sendNotification`
 *
 * The "sync never overwrites MANUAL / another provider" invariant is
 * enforced inside the model's source-scoped `replaceFutureSyncOccupancy`
 * (covered by the DB model's own tests), so it is not re-asserted here.
 *
 * Scenarios covered (AAA pattern):
 * 1. Skipped: no connection / inactive connection.
 * 2. Happy path: parsed rows → replaceFutureSyncOccupancy called with
 *    source=provider + OK sync state persisted; no host notification sent.
 * 3. Broken feed (fetch_error / parse_error) → ERROR sync state, host
 *    notification dispatched with the right type/recipient/provider, no
 *    occupancy write, typed error result.
 * 4. A notification failure never masks the sync's own error result.
 * 5. A `replaceFutureSyncOccupancy` DB failure → ERROR state with kind unknown.
 * 6. Provider parameterization: AIRBNB / BOOKING / OTHER all flow through
 *    identically with `source` set to the given provider.
 * 7. Fix A2 — the broken-feed notification only fires on the OK/PENDING →
 *    ERROR transition, never on a second consecutive failure (prior status
 *    already ERROR).
 *
 * @module test/services/ical-calendar/ical-calendar-sync.service
 */

import { OccupancySourceEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// Imported statically even though the mocks below must be in place first:
// `vi.hoisted()` and `vi.mock()` are lifted above every import by vitest's
// transform, so the mocked modules are registered before this one evaluates.
//
// It used to be a dynamic `await import()` inside `beforeEach`, which made the
// first test of the file pay the whole module graph inside a hook budget of
// 10s (hookTimeout is NOT covered by this project's testTimeout: 30000) — see
// the beforeEach below.
import { syncAccommodationIcalCalendar } from '../../../src/services/ical-calendar/ical-calendar-sync.service.js';
import type {
    IcalCredential,
    IcalProvider
} from '../../../src/services/ical-calendar/ical-credential.repository.js';
import { apiLogger } from '../../../src/utils/logger.js';

// ---------------------------------------------------------------------------
// Hoisted mocks
// ---------------------------------------------------------------------------

const {
    mockGetIcalCredential,
    mockFetchAndParseIcsFeed,
    mockUpdateSyncState,
    mockUnitFindById,
    mockReplaceFutureSyncOccupancy,
    mockSendNotification,
    mockUserFindById,
    mockAccommodationFindById
} = vi.hoisted(() => ({
    mockGetIcalCredential: vi.fn(),
    mockFetchAndParseIcsFeed: vi.fn(),
    mockUpdateSyncState: vi.fn().mockResolvedValue(null),
    mockUnitFindById: vi.fn(),
    mockReplaceFutureSyncOccupancy: vi.fn(),
    mockSendNotification: vi.fn().mockResolvedValue(undefined),
    mockUserFindById: vi.fn(),
    mockAccommodationFindById: vi.fn()
}));

vi.mock('../../../src/services/ical-calendar/ical-credential.repository.js', () => ({
    getIcalCredential: mockGetIcalCredential
}));

vi.mock('../../../src/services/ical-calendar/ical-parser.js', () => ({
    fetchAndParseIcsFeed: mockFetchAndParseIcsFeed
}));

const mockCompleteFeedDigest = vi.hoisted(() => vi.fn());
vi.mock('../../../src/services/calendar-sync/calendar-duplicate-check.js', () => ({
    completeFeedDigest: mockCompleteFeedDigest
}));
vi.mock('../../../src/services/calendar-sync/calendar-feed-digest.js', () => ({
    assertNotOwnExport: vi.fn(),
    buildIcalFeedDigest: ({ feedUrl }: { feedUrl: string }) => `digest:${feedUrl}`,
    buildGoogleFeedDigest: ({ calendarId }: { calendarId: string }) => `digest:${calendarId}`
}));

/** The transaction that both writes of a good sync share. */
const TX = vi.hoisted(() => ({ name: 'tx' }));
vi.mock('@repo/db', () => ({
    withTransaction: async (run: (tx: unknown) => Promise<unknown>) => run(TX),
    accommodationCalendarSyncModel: {
        updateSyncState: mockUpdateSyncState
    },
    accommodationOccupancyModel: {
        replaceFutureSyncOccupancy: mockReplaceFutureSyncOccupancy
    },
    userModel: { findById: mockUserFindById },
    accommodationModel: { findById: mockAccommodationFindById },
    accommodationUnitModel: { findById: mockUnitFindById }
}));

vi.mock('../../../src/utils/notification-helper.js', () => ({
    sendNotification: mockSendNotification
}));

vi.mock('../../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const ACCOMMODATION_ID = 'acc-1';

const HOST_USER = {
    id: 'host-1',
    email: 'host@example.com',
    displayName: 'Juan Pérez',
    firstName: 'Juan'
};

const ACCOMMODATION_ROW = {
    id: ACCOMMODATION_ID,
    name: 'Cabañas del Río',
    slug: 'cabanas-del-rio'
};

/**
 * Today's `YYYY-MM-DD` in the AR market zone, computed EXACTLY like
 * `getTodayInMarketTimezone` (`Intl.DateTimeFormat('en-CA', { timeZone:
 * 'America/Argentina/Buenos_Aires' })`).
 */
const todayFromDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires'
}).format(new Date());

const buildCredential = (overrides?: Partial<IcalCredential>): IcalCredential => ({
    connectionId: 'conn-1',
    unitId: null,
    feedUrl: 'https://www.airbnb.com/calendar/ical/12345.ics?s=abc',
    isActive: true,
    hasFeedDigest: true,
    credentialMark: { accessTokenIv: 'iv', refreshTokenIv: null },
    createdById: 'host-1',
    ...overrides
});

describe('ical-calendar-sync.service', () => {
    // No `await import()` here on purpose. The module was re-imported before
    // every one of the 16 tests, and with no `vi.resetModules()` in this file
    // calls 2..16 only hit the ES module cache — the re-import bought nothing
    // and the FIRST call paid the entire graph (~9.4s of import time locally).
    //
    // vitest's hookTimeout defaults to 10000ms and this project only raises
    // testTimeout (to 30000), so that cost sat 500ms under a budget it did not
    // share with the tests. On a loaded CI runner it crossed the line and the
    // first test of the file failed with "Hook timed out in 10000ms" — an
    // assertion-free failure that looks like a bug in the code under test.
    // Real occurrence: PR #2817, shard 2/5, file duration 10514ms.
    beforeEach(() => {
        vi.clearAllMocks();
        // Default: connection was previously OK — a fresh failure is a
        // genuine OK/PENDING → ERROR transition, so tests that don't care
        // about Fix A2 specifically still see the notification fire.
        mockUpdateSyncState.mockResolvedValue({ id: 'conn-1', previousSyncStatus: 'OK' });
        mockReplaceFutureSyncOccupancy.mockResolvedValue({ removed: 0, inserted: 0 });
        mockSendNotification.mockResolvedValue(undefined);
        mockUserFindById.mockResolvedValue(HOST_USER);
        mockAccommodationFindById.mockResolvedValue(ACCOMMODATION_ROW);
    });

    describe('skips', () => {
        it('discards a stale feed failure without notifying the host', async () => {
            mockGetIcalCredential.mockResolvedValue(buildCredential());
            mockFetchAndParseIcsFeed.mockResolvedValue({
                ok: false,
                kind: 'fetch_error',
                message: 'failed'
            });
            mockUpdateSyncState.mockResolvedValue(null);

            expect(
                await syncAccommodationIcalCalendar({
                    accommodationId: ACCOMMODATION_ID,
                    unitId: null,
                    provider: OccupancySourceEnum.AIRBNB
                })
            ).toEqual({ status: 'skipped', reason: 'credential-changed' });
            expect(mockUpdateSyncState).toHaveBeenCalledWith(
                expect.objectContaining({ credentialMark: buildCredential().credentialMark })
            );
            expect(mockUserFindById).not.toHaveBeenCalled();
        });

        it('discards a stale success before completing the feed digest', async () => {
            mockGetIcalCredential.mockResolvedValue(buildCredential({ hasFeedDigest: false }));
            mockFetchAndParseIcsFeed.mockResolvedValue({ ok: true, rows: [] });
            mockUpdateSyncState.mockResolvedValue(null);

            expect(
                await syncAccommodationIcalCalendar({
                    accommodationId: ACCOMMODATION_ID,
                    unitId: null,
                    provider: OccupancySourceEnum.AIRBNB
                })
            ).toEqual({ status: 'skipped', reason: 'credential-changed' });
            expect(mockUpdateSyncState).toHaveBeenCalledWith(
                expect.objectContaining({ credentialMark: buildCredential().credentialMark }),
                TX
            );
            expect(mockCompleteFeedDigest).not.toHaveBeenCalled();
        });
        it('should skip when no connection exists', async () => {
            mockGetIcalCredential.mockResolvedValue(null);

            const result = await syncAccommodationIcalCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.AIRBNB
            });

            expect(result).toEqual({ status: 'skipped', reason: 'no-connection' });
            expect(mockFetchAndParseIcsFeed).not.toHaveBeenCalled();
        });

        it('should skip an inactive connection', async () => {
            mockGetIcalCredential.mockResolvedValue(buildCredential({ isActive: false }));

            const result = await syncAccommodationIcalCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.AIRBNB
            });

            expect(result).toEqual({ status: 'skipped', reason: 'inactive' });
            expect(mockFetchAndParseIcsFeed).not.toHaveBeenCalled();
        });
    });

    describe('happy path', () => {
        it('should replace future rows with the parsed set and persist OK', async () => {
            // Arrange
            mockGetIcalCredential.mockResolvedValue(buildCredential());
            mockFetchAndParseIcsFeed.mockResolvedValue({
                ok: true,
                rows: [
                    { date: todayFromDate, externalEventId: 'evt-1@airbnb.com', title: 'Reserved' },
                    { date: '2026-08-01', externalEventId: 'evt-2@airbnb.com', title: null }
                ]
            });
            mockReplaceFutureSyncOccupancy.mockResolvedValue({ removed: 1, inserted: 2 });

            // Act
            const result = await syncAccommodationIcalCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.AIRBNB
            });

            // Assert
            expect(mockFetchAndParseIcsFeed).toHaveBeenCalledWith({
                feedUrl: 'https://www.airbnb.com/calendar/ical/12345.ics?s=abc',
                // HOS-3115: imports from the 1st of the month, with today as the
                // in-progress anchor; deletion still starts at today.
                fromDate: `${todayFromDate.slice(0, 7)}-01`,
                today: todayFromDate
            });
            expect(mockReplaceFutureSyncOccupancy).toHaveBeenCalledWith(
                {
                    accommodationId: ACCOMMODATION_ID,
                    unitId: null,
                    source: 'AIRBNB',
                    fromDate: todayFromDate,
                    // The service maps the parser's `title` onto the model's `eventTitle` (HOS-175).
                    rows: [
                        {
                            date: todayFromDate,
                            externalEventId: 'evt-1@airbnb.com',
                            eventTitle: 'Reserved'
                        },
                        {
                            date: '2026-08-01',
                            externalEventId: 'evt-2@airbnb.com',
                            eventTitle: null
                        }
                    ],
                    createdById: 'host-1',
                    credentialMark: { accessTokenIv: 'iv', refreshTokenIv: null },
                    runStartedAt: expect.any(Date)
                },
                TX
            );
            expect(mockUpdateSyncState).toHaveBeenCalledWith(
                expect.objectContaining({
                    connectionId: 'conn-1',
                    lastSyncStatus: 'OK',
                    lastErrorMessage: null
                }),
                TX
            );
            expect(result).toEqual({ status: 'ok', removed: 1, inserted: 2 });
            expect(mockSendNotification).not.toHaveBeenCalled();
        });

        it.each<IcalProvider>([
            OccupancySourceEnum.AIRBNB,
            OccupancySourceEnum.BOOKING,
            OccupancySourceEnum.OTHER
        ])('should reconcile with source=%s for each provider', async (provider) => {
            mockGetIcalCredential.mockResolvedValue(buildCredential());
            mockFetchAndParseIcsFeed.mockResolvedValue({ ok: true, rows: [] });

            await syncAccommodationIcalCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider
            });

            expect(mockReplaceFutureSyncOccupancy).toHaveBeenCalledWith(
                expect.objectContaining({ source: provider }),
                TX
            );
            expect(mockGetIcalCredential).toHaveBeenCalledWith({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider
            });
        });
    });

    describe('broken feed', () => {
        it('should record ERROR and notify the host on a fetch_error, without writing occupancy', async () => {
            // Arrange
            mockGetIcalCredential.mockResolvedValue(buildCredential());
            mockFetchAndParseIcsFeed.mockResolvedValue({
                ok: false,
                kind: 'fetch_error',
                message: 'timed out after 8000ms'
            });

            // Act
            const result = await syncAccommodationIcalCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.AIRBNB
            });

            // Assert
            expect(result).toEqual({
                status: 'error',
                kind: 'fetch_error',
                message: 'timed out after 8000ms'
            });
            expect(mockUpdateSyncState).toHaveBeenCalledWith(
                expect.objectContaining({
                    connectionId: 'conn-1',
                    lastSyncStatus: 'ERROR',
                    lastErrorMessage: 'timed out after 8000ms'
                })
            );
            expect(mockReplaceFutureSyncOccupancy).not.toHaveBeenCalled();
            // Fire-and-forget notification was attempted — flush the microtask queue.
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
            expect(mockUserFindById).toHaveBeenCalledWith('host-1');
            expect(mockSendNotification).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'accommodation_calendar_feed_broken',
                    recipientEmail: HOST_USER.email,
                    userId: 'host-1',
                    accommodationName: ACCOMMODATION_ROW.name,
                    providerLabel: 'Airbnb',
                    reconnectUrl: expect.stringContaining(
                        `/mi-cuenta/propiedades/${ACCOMMODATION_ID}/editar#calendar-sync`
                    )
                })
            );
            // Raw technical failure detail must never reach the host payload.
            expect(mockSendNotification).not.toHaveBeenCalledWith(
                expect.objectContaining({
                    kind: expect.anything()
                })
            );
        });

        it('should not notify the host when the host has no email on file', async () => {
            // Arrange
            mockGetIcalCredential.mockResolvedValue(buildCredential());
            mockFetchAndParseIcsFeed.mockResolvedValue({
                ok: false,
                kind: 'fetch_error',
                message: 'timed out after 8000ms'
            });
            mockUserFindById.mockResolvedValue(null);

            // Act
            await syncAccommodationIcalCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.AIRBNB
            });
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();

            // Assert
            expect(mockSendNotification).not.toHaveBeenCalled();
        });

        it('should record ERROR on a parse_error result', async () => {
            mockGetIcalCredential.mockResolvedValue(buildCredential());
            mockFetchAndParseIcsFeed.mockResolvedValue({
                ok: false,
                kind: 'parse_error',
                message: 'Invalid ICS syntax'
            });

            const result = await syncAccommodationIcalCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.BOOKING
            });

            expect(result).toMatchObject({ status: 'error', kind: 'parse_error' });
        });

        it('should record ERROR when the feed is non-calendar garbage (parse_error)', async () => {
            mockGetIcalCredential.mockResolvedValue(buildCredential());
            mockFetchAndParseIcsFeed.mockResolvedValue({
                ok: false,
                kind: 'parse_error',
                message: 'The feed does not look like a valid iCalendar (.ics) document'
            });

            const result = await syncAccommodationIcalCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.OTHER
            });

            expect(result).toMatchObject({ status: 'error', kind: 'parse_error' });
        });

        it('should still return the ERROR result even when the host notification itself fails', async () => {
            // Arrange
            mockGetIcalCredential.mockResolvedValue(buildCredential());
            mockFetchAndParseIcsFeed.mockResolvedValue({
                ok: false,
                kind: 'fetch_error',
                message: 'DNS resolution failed'
            });
            mockSendNotification.mockRejectedValue(new Error('cannot send to host@example.com'));

            // Act
            const result = await syncAccommodationIcalCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.AIRBNB
            });

            // The log says what failed, never to whom (HOS-4102).
            await vi.waitFor(() => expect(apiLogger.warn).toHaveBeenCalled());
            expect(vi.mocked(apiLogger.warn).mock.calls[0]?.[0]).toMatchObject({ error: 'Error' });
            expect(JSON.stringify(vi.mocked(apiLogger.warn).mock.calls)).not.toContain('@');

            // Assert — the sync's own error result is unaffected.
            expect(result).toEqual({
                status: 'error',
                kind: 'fetch_error',
                message: 'DNS resolution failed'
            });
        });
    });

    describe('broken-feed notification transition (Fix A2)', () => {
        it('should notify on the first failure (prior status OK)', async () => {
            // Arrange
            mockGetIcalCredential.mockResolvedValue(buildCredential());
            mockUpdateSyncState.mockResolvedValue({ id: 'conn-1', previousSyncStatus: 'OK' });
            mockFetchAndParseIcsFeed.mockResolvedValue({
                ok: false,
                kind: 'fetch_error',
                message: 'timed out'
            });

            // Act
            await syncAccommodationIcalCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.AIRBNB
            });
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();

            // Assert
            expect(mockSendNotification).toHaveBeenCalledTimes(1);
        });

        it('should notify on the first failure (prior status PENDING — freshly connected)', async () => {
            // Arrange
            mockGetIcalCredential.mockResolvedValue(buildCredential());
            mockUpdateSyncState.mockResolvedValue({ id: 'conn-1', previousSyncStatus: 'PENDING' });
            mockFetchAndParseIcsFeed.mockResolvedValue({
                ok: false,
                kind: 'fetch_error',
                message: 'timed out'
            });

            // Act
            await syncAccommodationIcalCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.AIRBNB
            });
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();

            // Assert
            expect(mockSendNotification).toHaveBeenCalledTimes(1);
        });

        it('should NOT notify on a second consecutive failure (prior status already ERROR)', async () => {
            // Arrange — the connection is already in ERROR from a previous
            // cron pass; this run fails again on the still-broken feed.
            mockGetIcalCredential.mockResolvedValue(buildCredential());
            mockUpdateSyncState.mockResolvedValue({ id: 'conn-1', previousSyncStatus: 'ERROR' });
            mockFetchAndParseIcsFeed.mockResolvedValue({
                ok: false,
                kind: 'fetch_error',
                message: 'still unreachable'
            });

            // Act
            const result = await syncAccommodationIcalCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.AIRBNB
            });
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();

            // Assert — the failure is still recorded (status stays accurate)...
            expect(result).toEqual({
                status: 'error',
                kind: 'fetch_error',
                message: 'still unreachable'
            });
            expect(mockUpdateSyncState).toHaveBeenCalledWith(
                expect.objectContaining({ lastSyncStatus: 'ERROR' })
            );
            // ...but the host is not re-emailed for an already-known-broken feed.
            expect(mockSendNotification).not.toHaveBeenCalled();
        });

        it('says nothing when the failure could not be recorded (HOS-4102)', async () => {
            mockGetIcalCredential.mockResolvedValue(buildCredential());
            mockUpdateSyncState.mockRejectedValue(new Error('no connection'));
            mockFetchAndParseIcsFeed.mockResolvedValue({
                ok: false,
                kind: 'parse_error',
                message: 'bad ics'
            });

            const result = await syncAccommodationIcalCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.BOOKING
            });

            expect(result.status).toBe('error');
            expect(mockUserFindById).not.toHaveBeenCalled();
        });
    });

    describe('inside a sweep (HOS-4102)', () => {
        it('records a feed that never answers once the caller gives up', async () => {
            mockGetIcalCredential.mockResolvedValue(buildCredential());
            mockFetchAndParseIcsFeed.mockReturnValue(new Promise(() => undefined));
            const limit = new AbortController();

            const running = syncAccommodationIcalCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.AIRBNB,
                signal: limit.signal
            });
            await vi.waitFor(() => expect(mockFetchAndParseIcsFeed).toHaveBeenCalled());
            limit.abort();

            expect(await running).toMatchObject({ status: 'error', kind: 'fetch_error' });
            expect(mockUpdateSyncState).toHaveBeenCalledWith(
                expect.objectContaining({ lastSyncStatus: 'ERROR' })
            );
        });
    });

    describe('reconcile DB failure', () => {
        it('works on the connection of the unit it was asked for (HOS-4084)', async () => {
            mockGetIcalCredential.mockResolvedValue(
                buildCredential({ connectionId: 'conn-ceibo', unitId: 'unit-ceibo' })
            );
            mockFetchAndParseIcsFeed.mockResolvedValue({ ok: true, rows: [] });

            await syncAccommodationIcalCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: 'unit-ceibo',
                provider: OccupancySourceEnum.AIRBNB
            });

            expect(mockGetIcalCredential.mock.calls).toEqual([
                [{ accommodationId: ACCOMMODATION_ID, unitId: 'unit-ceibo', provider: 'AIRBNB' }]
            ]);
            expect(mockReplaceFutureSyncOccupancy.mock.calls[0]?.[0].unitId).toBe('unit-ceibo');
            expect(mockUpdateSyncState.mock.calls[0]?.[0].connectionId).toBe('conn-ceibo');
        });

        it('skips without touching the sync state when the unit was deleted (HOS-4087)', async () => {
            mockGetIcalCredential.mockResolvedValue(buildCredential());
            mockFetchAndParseIcsFeed.mockResolvedValue({ ok: true, rows: [] });
            mockReplaceFutureSyncOccupancy.mockResolvedValue({
                removed: 0,
                inserted: 0,
                aborted: true,
                unitDeleted: true
            });

            const result = await syncAccommodationIcalCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.AIRBNB
            });

            expect(result).toEqual({ status: 'skipped', reason: 'unit-deleted' });
            expect(mockUpdateSyncState).not.toHaveBeenCalled();
        });

        it('completes the digest of an old connection only after a good sync (HOS-4085)', async () => {
            const input = {
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.AIRBNB as const
            };
            mockGetIcalCredential.mockResolvedValue(buildCredential({ hasFeedDigest: false }));
            mockFetchAndParseIcsFeed.mockResolvedValue({
                ok: false,
                kind: 'fetch_error',
                message: 'timeout'
            });
            await syncAccommodationIcalCalendar(input);
            expect(mockCompleteFeedDigest).not.toHaveBeenCalled();

            mockFetchAndParseIcsFeed.mockResolvedValue({ ok: true, rows: [] });
            mockReplaceFutureSyncOccupancy.mockResolvedValue({ removed: 0, inserted: 0 });
            const result = await syncAccommodationIcalCalendar(input);

            expect(result.status).toBe('ok');
            const call = mockCompleteFeedDigest.mock.calls[0]?.[0];
            expect(call).toMatchObject({ connectionId: 'conn-1', externalCalendarId: null });
            expect(call.resolveDigest()).toMatch(/^digest:http/);
        });

        it('should record ERROR (kind unknown) when replaceFutureSyncOccupancy throws', async () => {
            mockGetIcalCredential.mockResolvedValue(buildCredential());
            mockFetchAndParseIcsFeed.mockResolvedValue({ ok: true, rows: [] });
            mockReplaceFutureSyncOccupancy.mockRejectedValue(new Error('connection reset'));

            const result = await syncAccommodationIcalCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.AIRBNB
            });

            expect(result).toEqual({
                status: 'error',
                kind: 'unknown',
                message: 'connection reset'
            });
            expect(mockUpdateSyncState).toHaveBeenCalledWith(
                expect.objectContaining({ lastSyncStatus: 'ERROR' })
            );
        });
    });
});
