/**
 * Google Calendar Occupancy Sync Service Tests (HOS-157 Phase 2 — Layer 3)
 *
 * Unit tests for `syncAccommodationCalendar`, the DECLARATIVE full-window
 * reconcile: fetch all live events from start-of-today forward, compute the
 * desired blocked-date set (one row per date, first event wins provenance), and
 * atomically replace future `GOOGLE_CALENDAR` occupancy rows.
 *
 * Mocked collaborators:
 * - credential repository `getGoogleCredential`
 * - token service `getValidGoogleToken`
 * - REST client `listEvents` (error classes kept REAL via importOriginal so the
 *   service's `instanceof` checks work)
 * - `@repo/db` models: `accommodationCalendarSyncModel.updateSyncState` and the
 *   single `accommodationOccupancyModel.replaceFutureSyncOccupancy` primitive.
 *
 * The "sync never overwrites MANUAL" invariant is enforced inside the model's
 * source-scoped `replaceFutureSyncOccupancy` (covered by the DB model's own
 * tests), so it is not re-asserted here.
 *
 * Scenarios covered (AAA pattern):
 * 1. Skipped: no connection / inactive / no calendar id.
 * 2. Token terminal + transient failure → error result + ERROR sync state.
 * 3. Happy path: all-day event → half-open desired rows + OK state (no syncToken).
 * 4. OVERLAP double-booking regression: two overlapping events → one row per
 *    date, shared date attributed to the first event.
 * 5. Cancelled events excluded from the desired set.
 * 6. Same-day timed event (< 1 day) contributes no rows.
 * 7. Multi-day timed event derives dates from dateTime prefixes.
 * 8. Pagination accumulates across pages into one desired set.
 * 9. listEvents 503 → error kind 'api'; 401 → error kind 'terminal'; both ERROR.
 *
 * @module test/services/google-calendar/google-calendar-sync.service
 */

import { CalendarEventScopeEnum } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleCalendarApiError } from '../../../src/services/google-calendar/google-calendar-client.js';
import type { GoogleCredential } from '../../../src/services/google-calendar/google-calendar-credential.repository.js';
import { syncAccommodationCalendar } from '../../../src/services/google-calendar/google-calendar-sync.service.js';
import { GoogleTokenRefreshError } from '../../../src/services/google-calendar/google-token.errors.js';

// ---------------------------------------------------------------------------
// Hoisted mocks
// ---------------------------------------------------------------------------

const {
    mockGetGoogleCredential,
    mockGetValidGoogleToken,
    mockListEvents,
    mockUpdateSyncState,
    mockReplaceFutureSyncOccupancy
} = vi.hoisted(() => ({
    mockGetGoogleCredential: vi.fn(),
    mockGetValidGoogleToken: vi.fn(),
    mockListEvents: vi.fn(),
    mockUpdateSyncState: vi.fn(),
    mockReplaceFutureSyncOccupancy: vi.fn()
}));

vi.mock('../../../src/services/google-calendar/google-calendar-credential.repository.js', () => ({
    getGoogleCredential: mockGetGoogleCredential
}));

vi.mock('../../../src/services/google-calendar/google-token.service.js', () => ({
    getValidGoogleAccess: async (params: { connectionId: string }) => ({
        accessToken: await mockGetValidGoogleToken(params),
        credentialMark: { accessTokenIv: 'iv', refreshTokenIv: 'iv' }
    })
}));

vi.mock(
    '../../../src/services/google-calendar/google-calendar-client.js',
    async (importOriginal) => {
        const actual =
            await importOriginal<
                typeof import('../../../src/services/google-calendar/google-calendar-client.js')
            >();
        return {
            ...actual,
            listEvents: mockListEvents,
            getCalendarListEntry: mockGetCalendarListEntry
        };
    }
);

const mockCompleteFeedDigest = vi.hoisted(() => vi.fn());
const mockGetCalendarListEntry = vi.hoisted(() => vi.fn());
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
    accommodationCalendarSyncModel: { updateSyncState: mockUpdateSyncState },
    accommodationOccupancyModel: {
        replaceFutureSyncOccupancy: mockReplaceFutureSyncOccupancy
    }
}));

vi.mock('../../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const ACCOMMODATION_ID = 'acc-1';

/**
 * The instant every test in this file runs at.
 *
 * Frozen, and deliberately mid-afternoon in Argentina (12:00 AR), because this
 * suite used to read the wall clock TWICE: once here at module load, and once
 * inside the service on every call. A run that straddled midnight AR computed
 * two different "today"s and six tests failed on an off-by-one date — which is
 * exactly what happened on 2026-08-05, on a PR that touched none of this. The
 * shard started at 23:50 AR and asserted at 00:07 AR.
 *
 * Deriving from `Date.now()` was never the problem; capturing it once while the
 * subject under test kept reading the clock was.
 */
const FROZEN_NOW = new Date('2026-03-15T15:00:00.000Z');

/**
 * Today's `YYYY-MM-DD` in the AR market zone, computed EXACTLY like the
 * service's `fromDate` (`Intl.DateTimeFormat('en-CA', { timeZone:
 * 'America/Argentina/Buenos_Aires' })`). A plain UTC computation would be
 * off-by-one during 00:00-03:00 UTC, since AR is a fixed UTC-3 offset.
 *
 * Derived from {@link FROZEN_NOW}, so it can no longer disagree with what the
 * service sees.
 */
const todayFromDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires'
}).format(FROZEN_NOW);

/** Adds (or subtracts, via a negative `days`) whole days to a `YYYY-MM-DD` string using UTC date math. */
const addDaysUtc = (date: string, days: number): string => {
    const ms = Date.parse(`${date}T00:00:00Z`) + days * 24 * 60 * 60 * 1000;
    return new Date(ms).toISOString().slice(0, 10);
};

const buildCredential = (overrides?: Partial<GoogleCredential>): GoogleCredential => ({
    connectionId: 'conn-1',
    unitId: null,
    accessToken: 'cached',
    refreshToken: 'refresh',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    externalCalendarId: 'primary',
    eventScope: CalendarEventScopeEnum.ALL,
    syncToken: null,
    isActive: true,
    hasFeedDigest: true,
    hasProviderAccountDigest: true,
    credentialMark: { accessTokenIv: 'iv', refreshTokenIv: 'iv' },
    createdById: 'host-1',
    ...overrides
});

describe('google-calendar-sync.service', () => {
    beforeEach(() => {
        // Only `Date` is faked. The service and its mocked collaborators still
        // need real `setTimeout`/`queueMicrotask` to resolve their promises —
        // faking those would hang every async test in this file.
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(FROZEN_NOW);

        vi.clearAllMocks();
        mockUpdateSyncState.mockResolvedValue({ id: 'conn-1' });
        mockReplaceFutureSyncOccupancy.mockResolvedValue({ removed: 0, inserted: 0 });
        mockGetValidGoogleToken.mockResolvedValue('access-token');
    });

    afterEach(() => {
        // Leaving `Date` faked would leak a frozen clock into whatever file the
        // worker picks up next.
        vi.useRealTimers();
    });

    describe('skips', () => {
        it('should skip when no connection exists', async () => {
            mockGetGoogleCredential.mockResolvedValue(null);
            const result = await syncAccommodationCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null
            });
            expect(result).toEqual({ status: 'skipped', reason: 'no-connection' });
            expect(mockListEvents).not.toHaveBeenCalled();
        });

        it('should skip an inactive connection', async () => {
            mockGetGoogleCredential.mockResolvedValue(buildCredential({ isActive: false }));
            const result = await syncAccommodationCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null
            });
            expect(result).toEqual({ status: 'skipped', reason: 'inactive' });
        });

        it('should skip a connection with no calendar id', async () => {
            mockGetGoogleCredential.mockResolvedValue(
                buildCredential({ externalCalendarId: null })
            );
            const result = await syncAccommodationCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null
            });
            expect(result).toEqual({ status: 'skipped', reason: 'no-calendar-id' });
            expect(mockReplaceFutureSyncOccupancy).not.toHaveBeenCalled();
        });
    });

    describe('token failures', () => {
        it('should record ERROR and return a terminal error when the token refresh is terminal', async () => {
            // Arrange
            mockGetGoogleCredential.mockResolvedValue(buildCredential());
            mockGetValidGoogleToken.mockRejectedValue(
                new GoogleTokenRefreshError('reconnect required', 'terminal')
            );

            // Act
            const result = await syncAccommodationCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null
            });

            // Assert
            expect(result).toMatchObject({ status: 'error', kind: 'terminal' });
            expect(mockUpdateSyncState).toHaveBeenCalledWith(
                expect.objectContaining({
                    connectionId: 'conn-1',
                    lastSyncStatus: 'ERROR',
                    lastErrorMessage: 'reconnect required'
                })
            );
            expect(mockListEvents).not.toHaveBeenCalled();
        });

        it('should record ERROR with kind transient on a transient token failure', async () => {
            mockGetGoogleCredential.mockResolvedValue(buildCredential());
            mockGetValidGoogleToken.mockRejectedValue(
                new GoogleTokenRefreshError('network blip', 'transient')
            );
            const result = await syncAccommodationCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null
            });
            expect(result).toMatchObject({ status: 'error', kind: 'transient' });
        });
    });

    describe('declarative reconcile', () => {
        it('should replace future rows with the half-open desired set and persist OK (no syncToken)', async () => {
            // Arrange — one all-day event today→(today+2) (checkout day free).
            mockGetGoogleCredential.mockResolvedValue(buildCredential());
            mockListEvents.mockResolvedValue({
                items: [
                    {
                        id: 'ev',
                        status: 'confirmed',
                        summary: 'Familia García',
                        start: { date: todayFromDate },
                        end: { date: addDaysUtc(todayFromDate, 2) }
                    }
                ]
            });
            mockReplaceFutureSyncOccupancy.mockResolvedValue({ removed: 3, inserted: 2 });

            // Act
            const result = await syncAccommodationCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null
            });

            // Assert — desired rows are today + (today+1), attributed to `ev`.
            expect(mockReplaceFutureSyncOccupancy).toHaveBeenCalledWith(
                {
                    accommodationId: ACCOMMODATION_ID,
                    unitId: null,
                    source: 'GOOGLE_CALENDAR',
                    fromDate: todayFromDate,
                    rows: [
                        {
                            date: todayFromDate,
                            externalEventId: 'ev',
                            eventTitle: 'Familia García'
                        },
                        {
                            date: addDaysUtc(todayFromDate, 1),
                            externalEventId: 'ev',
                            eventTitle: 'Familia García'
                        }
                    ],
                    createdById: 'host-1',
                    onlyIfCalendarId: 'primary',
                    credentialMark: { accessTokenIv: 'iv', refreshTokenIv: 'iv' },
                    onlyIfEventScope: 'ALL',
                    runStartedAt: expect.any(Date)
                },
                TX
            );
            // Google normalizes timed events to the AR market zone.
            expect(mockListEvents.mock.calls[0]?.[0]).toMatchObject({
                timeZone: 'America/Argentina/Buenos_Aires',
                timeMin: expect.any(String)
            });
            // OK sync state with NO syncToken key.
            const stateArg = mockUpdateSyncState.mock.calls.at(-1)?.[0];
            expect(stateArg).toMatchObject({
                lastSyncStatus: 'OK',
                lastErrorMessage: null
            });
            expect(stateArg).not.toHaveProperty('syncToken');
            // Result maps removed/inserted to datesRemoved/datesUpserted.
            expect(result).toMatchObject({
                status: 'ok',
                fullSync: true,
                eventsProcessed: 1,
                datesUpserted: 2,
                datesRemoved: 3
            });
        });

        it('should collapse overlapping events to one row per date (double-booking regression)', async () => {
            // Arrange — ev-A covers today..(today+2), ev-B covers (today+1)..(today+3)
            // (shared date: today+1).
            mockGetGoogleCredential.mockResolvedValue(buildCredential());
            mockListEvents.mockResolvedValue({
                items: [
                    {
                        id: 'ev-A',
                        status: 'confirmed',
                        start: { date: todayFromDate },
                        end: { date: addDaysUtc(todayFromDate, 2) }
                    },
                    {
                        id: 'ev-B',
                        status: 'confirmed',
                        start: { date: addDaysUtc(todayFromDate, 1) },
                        end: { date: addDaysUtc(todayFromDate, 3) }
                    }
                ]
            });
            mockReplaceFutureSyncOccupancy.mockResolvedValue({ removed: 0, inserted: 3 });

            // Act
            await syncAccommodationCalendar({ accommodationId: ACCOMMODATION_ID, unitId: null });

            // Assert — exactly one row per date; the shared date wins ev-A (first).
            const callArg = mockReplaceFutureSyncOccupancy.mock.calls[0]?.[0];
            expect(callArg.rows).toEqual([
                { date: todayFromDate, externalEventId: 'ev-A', eventTitle: null },
                { date: addDaysUtc(todayFromDate, 1), externalEventId: 'ev-A', eventTitle: null },
                { date: addDaysUtc(todayFromDate, 2), externalEventId: 'ev-B', eventTitle: null }
            ]);
            // No duplicate dates.
            const dates = callArg.rows.map((r: { date: string }) => r.date);
            expect(new Set(dates).size).toBe(dates.length);
        });

        it('should exclude cancelled events from the desired set', async () => {
            mockGetGoogleCredential.mockResolvedValue(buildCredential());
            mockListEvents.mockResolvedValue({
                items: [
                    { id: 'ev-gone', status: 'cancelled' },
                    {
                        id: 'ev-live',
                        status: 'confirmed',
                        start: { date: todayFromDate },
                        end: { date: addDaysUtc(todayFromDate, 1) }
                    }
                ]
            });

            await syncAccommodationCalendar({ accommodationId: ACCOMMODATION_ID, unitId: null });

            const callArg = mockReplaceFutureSyncOccupancy.mock.calls[0]?.[0];
            expect(callArg.rows).toEqual([
                { date: todayFromDate, externalEventId: 'ev-live', eventTitle: null }
            ]);
        });

        it('should contribute no rows for a same-day timed event (< 1 day → empty range)', async () => {
            mockGetGoogleCredential.mockResolvedValue(buildCredential());
            mockListEvents.mockResolvedValue({
                items: [
                    {
                        id: 'ev-short',
                        status: 'confirmed',
                        start: { dateTime: '2026-07-10T14:00:00-03:00' },
                        end: { dateTime: '2026-07-10T16:00:00-03:00' }
                    }
                ]
            });

            await syncAccommodationCalendar({ accommodationId: ACCOMMODATION_ID, unitId: null });

            expect(mockReplaceFutureSyncOccupancy).toHaveBeenCalledWith(
                expect.objectContaining({ rows: [] }),
                TX
            );
        });

        it('should derive dates from dateTime prefixes for a multi-day timed event', async () => {
            mockGetGoogleCredential.mockResolvedValue(buildCredential());
            mockListEvents.mockResolvedValue({
                items: [
                    {
                        id: 'ev-timed',
                        status: 'confirmed',
                        start: { dateTime: `${todayFromDate}T22:00:00-03:00` },
                        end: { dateTime: `${addDaysUtc(todayFromDate, 2)}T09:00:00-03:00` }
                    }
                ]
            });

            await syncAccommodationCalendar({ accommodationId: ACCOMMODATION_ID, unitId: null });

            const callArg = mockReplaceFutureSyncOccupancy.mock.calls[0]?.[0];
            expect(callArg.rows).toEqual([
                { date: todayFromDate, externalEventId: 'ev-timed', eventTitle: null },
                {
                    date: addDaysUtc(todayFromDate, 1),
                    externalEventId: 'ev-timed',
                    eventTitle: null
                }
            ]);
        });

        describe('past days (HOS-3115)', () => {
            // 16 Dec 2026, 12:00 in Buenos Aires.
            beforeEach(() => {
                vi.useFakeTimers({ toFake: ['Date'] });
                vi.setSystemTime(new Date('2026-12-16T15:00:00Z'));
            });
            afterEach(() => {
                vi.useRealTimers();
            });

            it('imports the past days of a stay that began on the 14th when synced on the 16th', async () => {
                // Arrange: Google returns the in-progress stay whole (timeMin filters by END).
                mockGetGoogleCredential.mockResolvedValue(buildCredential());
                mockListEvents.mockResolvedValue({
                    items: [
                        {
                            id: 'ev-gisela',
                            status: 'confirmed',
                            start: { date: '2026-12-14' },
                            end: { date: '2026-12-18' }
                        }
                    ]
                });

                // Act
                await syncAccommodationCalendar({
                    accommodationId: ACCOMMODATION_ID,
                    unitId: null
                });

                // Assert: the 14th and 15th are present, not clamped to today.
                const callArg = mockReplaceFutureSyncOccupancy.mock.calls[0]?.[0];
                expect(callArg.rows.map((r: { date: string }) => r.date)).toEqual([
                    '2026-12-14',
                    '2026-12-15',
                    '2026-12-16',
                    '2026-12-17'
                ]);
                // Deletion is still bounded to today: past rows are never removed.
                expect(callArg.fromDate).toBe('2026-12-16');
            });

            it('asks Google from the first of the month', async () => {
                mockGetGoogleCredential.mockResolvedValue(buildCredential());
                mockListEvents.mockResolvedValue({ items: [] });
                await syncAccommodationCalendar({
                    accommodationId: ACCOMMODATION_ID,
                    unitId: null
                });
                expect(mockListEvents.mock.calls[0]?.[0].timeMin).toBe(
                    new Date('2026-12-01T00:00:00-03:00').toISOString()
                );
            });

            it('imports a stay of this month that already ended, but not days before the month of one that ended before it', async () => {
                mockGetGoogleCredential.mockResolvedValue(buildCredential());
                mockListEvents.mockResolvedValue({
                    items: [
                        {
                            id: 'ev-done',
                            status: 'confirmed',
                            start: { date: '2026-12-05' },
                            end: { date: '2026-12-07' }
                        },
                        {
                            // Ended on 2 Dec: its November days are before the month start.
                            id: 'ev-straddle',
                            status: 'confirmed',
                            start: { date: '2026-11-29' },
                            end: { date: '2026-12-02' }
                        }
                    ]
                });
                await syncAccommodationCalendar({
                    accommodationId: ACCOMMODATION_ID,
                    unitId: null
                });
                const dates = mockReplaceFutureSyncOccupancy.mock.calls[0]?.[0].rows.map(
                    (r: { date: string }) => r.date
                );
                expect(dates).toEqual(['2026-12-05', '2026-12-06', '2026-12-01']);
            });

            it('never deletes a past row when the feed no longer has it: only future rows are replaced', async () => {
                // The feed is now empty. The service must still ask the model to
                // replace from TODAY only, which is what keeps past rows alive.
                mockGetGoogleCredential.mockResolvedValue(buildCredential());
                mockListEvents.mockResolvedValue({ items: [] });
                await syncAccommodationCalendar({
                    accommodationId: ACCOMMODATION_ID,
                    unitId: null
                });
                const callArg = mockReplaceFutureSyncOccupancy.mock.calls[0]?.[0];
                expect(callArg.fromDate).toBe('2026-12-16');
                expect(callArg.rows).toEqual([]);
            });
        });
    });

    describe('calendar changed mid-sync (HOS-3112)', () => {
        it('writes only if the connection still reads the calendar it fetched from', async () => {
            mockGetGoogleCredential.mockResolvedValue(
                buildCredential({ externalCalendarId: 'reservas@group.calendar.google.com' })
            );
            mockListEvents.mockResolvedValue({ items: [] });

            await syncAccommodationCalendar({ accommodationId: ACCOMMODATION_ID, unitId: null });

            expect(mockReplaceFutureSyncOccupancy.mock.calls[0]?.[0].onlyIfCalendarId).toBe(
                'reservas@group.calendar.google.com'
            );
        });

        it('reports skipped and records no OK when the guard aborts the write', async () => {
            // The host switched calendars while this run was fetching the old one.
            mockGetGoogleCredential.mockResolvedValue(buildCredential());
            mockListEvents.mockResolvedValue({ items: [] });
            mockReplaceFutureSyncOccupancy.mockResolvedValue({
                removed: 0,
                inserted: 0,
                aborted: true
            });

            const result = await syncAccommodationCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null
            });

            expect(result).toEqual({ status: 'skipped', reason: 'calendar-changed' });
            expect(mockUpdateSyncState).not.toHaveBeenCalled();
        });

        it('says the unit was deleted when that is why nothing was written (HOS-4087)', async () => {
            mockGetGoogleCredential.mockResolvedValue(buildCredential());
            mockListEvents.mockResolvedValue({ items: [] });
            mockReplaceFutureSyncOccupancy.mockResolvedValue({
                removed: 0,
                inserted: 0,
                aborted: true,
                unitDeleted: true
            });

            const result = await syncAccommodationCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null
            });

            expect(result).toEqual({ status: 'skipped', reason: 'unit-deleted' });
            expect(mockUpdateSyncState).not.toHaveBeenCalled();
        });
    });

    it('works on the connection of the unit it was asked for (HOS-4084)', async () => {
        mockGetGoogleCredential.mockResolvedValue(
            buildCredential({ connectionId: 'conn-ceibo', unitId: 'unit-ceibo' })
        );
        mockListEvents.mockResolvedValue({ items: [] });

        await syncAccommodationCalendar({
            accommodationId: ACCOMMODATION_ID,
            unitId: 'unit-ceibo'
        });

        expect(mockGetGoogleCredential).toHaveBeenCalledTimes(1);
        expect(mockGetGoogleCredential).toHaveBeenCalledWith({
            accommodationId: ACCOMMODATION_ID,
            unitId: 'unit-ceibo'
        });
        expect(mockGetValidGoogleToken).toHaveBeenCalledWith({ connectionId: 'conn-ceibo' });
        expect(mockReplaceFutureSyncOccupancy.mock.calls[0]?.[0].unitId).toBe('unit-ceibo');
        expect(mockUpdateSyncState.mock.calls[0]?.[0].connectionId).toBe('conn-ceibo');
    });

    describe('event scope, calendar name and error kind (HOS-4604)', () => {
        const freeEvent = {
            id: 'free',
            status: 'confirmed',
            transparency: 'transparent',
            start: { date: todayFromDate },
            end: { date: addDaysUtc(todayFromDate, 1) }
        };

        it.each([
            [CalendarEventScopeEnum.ALL, 1],
            [CalendarEventScopeEnum.BUSY_ONLY, 0]
        ])('filters with the scope of the connection (%s)', async (eventScope, rows) => {
            mockGetGoogleCredential.mockResolvedValue(buildCredential({ eventScope }));
            mockListEvents.mockResolvedValue({ items: [freeEvent] });

            await syncAccommodationCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null
            });

            const callArg = mockReplaceFutureSyncOccupancy.mock.calls[0]?.[0];
            expect(callArg.rows).toHaveLength(rows);
            expect(callArg.onlyIfEventScope).toBe(eventScope);
        });

        it('asks for every page with the limit of the sweep (HOS-4102)', async () => {
            mockGetGoogleCredential.mockResolvedValue(buildCredential());
            mockListEvents
                .mockResolvedValueOnce({ items: [], nextPageToken: 'page-2' })
                .mockResolvedValueOnce({ items: [] });
            const { signal } = new AbortController();

            await syncAccommodationCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                signal
            });

            expect(mockListEvents.mock.calls.map(([input]) => input.signal)).toEqual([
                signal,
                signal
            ]);
        });

        it('stores the calendar name and clears the error kind on success', async () => {
            mockGetGoogleCredential.mockResolvedValue(buildCredential());
            mockListEvents.mockResolvedValue({ items: [], summary: 'Reservas' });

            await syncAccommodationCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null
            });

            expect(mockUpdateSyncState).toHaveBeenCalledWith(
                expect.objectContaining({
                    fallbackCalendarName: 'Reservas',
                    lastErrorKind: null
                }),
                TX
            );
        });

        it.each([
            ['rateLimitExceeded', 'transient'],
            ['userRateLimitExceeded', 'transient'],
            ['quotaExceeded', 'transient'],
            ['forbidden', 'terminal'],
            ['insufficientPermissions', 'terminal'],
            ['accessNotConfigured', 'api']
        ])('classifies a 403 with reason %s as %s', async (reason, kind) => {
            mockGetGoogleCredential.mockResolvedValue(buildCredential());
            mockListEvents.mockRejectedValue(
                new GoogleCalendarApiError('events.list failed with status 403', 403, {
                    error: { errors: [{ reason }] }
                })
            );

            const result = await syncAccommodationCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null
            });

            expect(result).toMatchObject({ status: 'error', kind });
            expect(mockUpdateSyncState).toHaveBeenCalledWith(
                expect.objectContaining({ lastErrorKind: kind })
            );
        });
    });

    describe('403 caused by our configuration (HOS-4604)', () => {
        it.each([
            ['SERVICE_DISABLED', 'api'],
            ['BILLING_DISABLED', 'api'],
            ['CONSUMER_SUSPENDED', 'api'],
            ['ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'terminal']
        ])('classifies an error detail %s as %s', async (reason, kind) => {
            mockGetGoogleCredential.mockResolvedValue(buildCredential());
            mockListEvents.mockRejectedValue(
                new GoogleCalendarApiError('events.list failed with status 403', 403, {
                    error: { status: 'PERMISSION_DENIED', details: [{ reason }] }
                })
            );

            const result = await syncAccommodationCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null
            });

            expect(result).toMatchObject({ status: 'error', kind });
        });
    });

    describe('pagination + errors', () => {
        it('should accumulate events across pages into one desired set', async () => {
            mockGetGoogleCredential.mockResolvedValue(buildCredential());
            mockListEvents
                .mockResolvedValueOnce({
                    items: [
                        {
                            id: 'ev-1',
                            status: 'confirmed',
                            start: { date: todayFromDate },
                            end: { date: addDaysUtc(todayFromDate, 1) }
                        }
                    ],
                    nextPageToken: 'page-2'
                })
                .mockResolvedValueOnce({
                    items: [
                        {
                            id: 'ev-2',
                            status: 'confirmed',
                            start: { date: addDaysUtc(todayFromDate, 5) },
                            end: { date: addDaysUtc(todayFromDate, 6) }
                        }
                    ]
                });
            mockReplaceFutureSyncOccupancy.mockResolvedValue({ removed: 0, inserted: 2 });

            const result = await syncAccommodationCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null
            });

            expect(mockListEvents).toHaveBeenCalledTimes(2);
            expect(mockListEvents.mock.calls[1]?.[0].pageToken).toBe('page-2');
            const callArg = mockReplaceFutureSyncOccupancy.mock.calls[0]?.[0];
            expect(callArg.rows).toEqual([
                { date: todayFromDate, externalEventId: 'ev-1', eventTitle: null },
                { date: addDaysUtc(todayFromDate, 5), externalEventId: 'ev-2', eventTitle: null }
            ]);
            expect(result).toMatchObject({ status: 'ok', eventsProcessed: 2 });
        });

        it.each([
            {
                stored: 'primary',
                entry: { id: 'host@example.test' },
                digest: 'digest:host@example.test'
            },
            { stored: 'primary', entry: null, digest: null },
            { stored: 'shared@example.test', entry: null, digest: 'digest:shared@example.test' }
        ])('completes an old digest with the real id of "$stored" (HOS-4085)', async ({
            stored,
            entry,
            digest
        }) => {
            mockGetGoogleCredential.mockResolvedValue(
                buildCredential({ externalCalendarId: stored, hasFeedDigest: false })
            );
            mockListEvents.mockResolvedValue({ items: [] });
            mockGetCalendarListEntry.mockResolvedValue(entry);

            const result = await syncAccommodationCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null
            });

            expect(result.status).toBe('ok');
            const call = mockCompleteFeedDigest.mock.calls[0]?.[0];
            expect(call).toMatchObject({ connectionId: 'conn-1', externalCalendarId: stored });
            expect(await call.resolveDigest()).toBe(digest);
        });

        it('should record ERROR (kind api) when the Calendar API returns a 503', async () => {
            mockGetGoogleCredential.mockResolvedValue(buildCredential());
            mockListEvents.mockRejectedValue(
                new GoogleCalendarApiError('events.list failed with status 503', 503)
            );

            const result = await syncAccommodationCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null
            });

            expect(result).toMatchObject({ status: 'error', kind: 'api' });
            expect(mockUpdateSyncState).toHaveBeenCalledWith(
                expect.objectContaining({ lastSyncStatus: 'ERROR' })
            );
            expect(mockReplaceFutureSyncOccupancy).not.toHaveBeenCalled();
        });

        it('should record ERROR (kind terminal) when the Calendar API returns a 401 (grant revoked)', async () => {
            mockGetGoogleCredential.mockResolvedValue(buildCredential());
            mockListEvents.mockRejectedValue(
                new GoogleCalendarApiError('events.list failed with status 401', 401)
            );

            const result = await syncAccommodationCalendar({
                accommodationId: ACCOMMODATION_ID,
                unitId: null
            });

            expect(result).toMatchObject({ status: 'error', kind: 'terminal' });
            expect(mockUpdateSyncState).toHaveBeenCalledWith(
                expect.objectContaining({ lastSyncStatus: 'ERROR' })
            );
        });
    });
});
