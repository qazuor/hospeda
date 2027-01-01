/**
 * Google Calendar selection service tests (HOS-3112).
 *
 * Covers listing the account's calendars, validating + saving a selection,
 * the full replacement of the previous calendar's occupancy rows on change,
 * and the "found no reservations" signal read by the status route.
 *
 * @module test/services/google-calendar/google-calendar-selection.service
 */

import { CalendarEventScopeEnum, CalendarSyncStatusEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    describeGoogleConnection,
    listGoogleCalendars,
    resolveReconnectCalendarId,
    selectGoogleCalendar
} from '../../../src/services/google-calendar/google-calendar-selection.service.js';

const {
    mockGetGoogleCredential,
    mockGetValidGoogleToken,
    mockListCalendars,
    mockGetCalendarListEntry,
    mockSync,
    mockUpdateExternalCalendarId,
    mockReplaceFutureSyncOccupancy,
    mockFindByAccommodation
} = vi.hoisted(() => ({
    mockGetGoogleCredential: vi.fn(),
    mockGetValidGoogleToken: vi.fn(),
    mockListCalendars: vi.fn(),
    mockGetCalendarListEntry: vi.fn(),
    mockSync: vi.fn(),
    mockUpdateExternalCalendarId: vi.fn(),
    mockReplaceFutureSyncOccupancy: vi.fn(),
    mockFindByAccommodation: vi.fn()
}));

vi.mock('../../../src/services/google-calendar/google-calendar-credential.repository.js', () => ({
    getGoogleCredential: mockGetGoogleCredential
}));
vi.mock('../../../src/services/google-calendar/google-token.service.js', () => ({
    getValidGoogleToken: mockGetValidGoogleToken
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
            listCalendars: mockListCalendars,
            getCalendarListEntry: mockGetCalendarListEntry
        };
    }
);
vi.mock('../../../src/services/google-calendar/google-calendar-sync.service.js', () => ({
    syncAccommodationCalendar: mockSync
}));
const mockSaveUnlessConnected = vi.hoisted(() =>
    vi.fn(({ save }: { save: (tx: string) => unknown }) => save('tx'))
);
vi.mock('../../../src/services/calendar-sync/calendar-duplicate-check.js', () => ({
    saveUnlessConnected: mockSaveUnlessConnected
}));
vi.mock('../../../src/services/calendar-sync/calendar-feed-digest.js', () => ({
    assertNotOwnExport: vi.fn(),
    buildIcalFeedDigest: ({ feedUrl }: { feedUrl: string }) => `digest:${feedUrl}`,
    buildGoogleFeedDigest: ({ calendarId }: { calendarId: string }) => `digest:${calendarId}`
}));

vi.mock('@repo/db', () => ({
    accommodationCalendarSyncModel: { updateExternalCalendarId: mockUpdateExternalCalendarId },
    accommodationOccupancyModel: {
        replaceFutureSyncOccupancy: mockReplaceFutureSyncOccupancy,
        findByAccommodation: mockFindByAccommodation
    }
}));
vi.mock('../../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const ACC = 'acc-1';
const CALENDARS = [
    { id: 'host@gmail.com', name: 'Host', color: '#9fe1e7', primary: true },
    { id: 'reservas@group.calendar.google.com', name: 'Reservas', color: '#f83a22', primary: false }
];

const credential = (overrides: Record<string, unknown> = {}) => ({
    connectionId: 'conn-1',
    unitId: null,
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: null,
    externalCalendarId: 'primary',
    syncToken: null,
    isActive: true,
    hasFeedDigest: true,
    createdById: 'user-1',
    ...overrides
});

beforeEach(() => {
    vi.clearAllMocks();
    mockGetGoogleCredential.mockResolvedValue(credential());
    mockGetValidGoogleToken.mockResolvedValue('token');
    mockListCalendars.mockResolvedValue(CALENDARS);
    mockSync.mockResolvedValue({ status: 'ok', eventsProcessed: 0 });
    mockUpdateExternalCalendarId.mockResolvedValue({});
    mockReplaceFutureSyncOccupancy.mockResolvedValue({ removed: 3, inserted: 0 });
    mockFindByAccommodation.mockResolvedValue([]);
});

describe('listGoogleCalendars', () => {
    it('returns the account calendars and resolves the legacy "primary" alias to its real id', async () => {
        // Arrange: stored id is the legacy alias.
        // Act
        const result = await listGoogleCalendars({ accommodationId: ACC, unitId: null });
        // Assert
        expect(result).toEqual({
            status: 'ok',
            calendars: CALENDARS,
            selectedCalendarId: 'host@gmail.com',
            storedCalendarMissing: false
        });
    });

    it('reports a stored calendar the account no longer lists (HOS-4604)', async () => {
        mockGetGoogleCredential.mockResolvedValue(
            credential({ externalCalendarId: 'gone@group.calendar.google.com' })
        );
        const result = await listGoogleCalendars({ accommodationId: ACC, unitId: null });
        expect(result).toMatchObject({ selectedCalendarId: null, storedCalendarMissing: true });
    });

    it('reports nothing missing when no calendar was ever stored', async () => {
        mockGetGoogleCredential.mockResolvedValue(credential({ externalCalendarId: null }));
        const result = await listGoogleCalendars({ accommodationId: ACC, unitId: null });
        expect(result).toMatchObject({ selectedCalendarId: null, storedCalendarMissing: false });
    });

    it('marks the stored non-primary calendar as selected', async () => {
        mockGetGoogleCredential.mockResolvedValue(
            credential({ externalCalendarId: 'reservas@group.calendar.google.com' })
        );
        const result = await listGoogleCalendars({ accommodationId: ACC, unitId: null });
        expect(result).toMatchObject({
            status: 'ok',
            selectedCalendarId: 'reservas@group.calendar.google.com'
        });
    });

    it('reports not_connected without calling Google when there is no active connection', async () => {
        mockGetGoogleCredential.mockResolvedValue(credential({ isActive: false }));
        const result = await listGoogleCalendars({ accommodationId: ACC, unitId: null });
        expect(result).toEqual({ status: 'not_connected' });
        expect(mockListCalendars).not.toHaveBeenCalled();
    });

    it('reports upstream_error when Google fails', async () => {
        mockListCalendars.mockRejectedValue(new Error('boom'));
        const result = await listGoogleCalendars({ accommodationId: ACC, unitId: null });
        expect(result).toEqual({ status: 'upstream_error', message: 'boom' });
    });
});

describe('selectGoogleCalendar', () => {
    it('saves the new calendar, wipes ALL previous Google occupancy rows, then syncs (in that order)', async () => {
        // Act
        const result = await selectGoogleCalendar({
            accommodationId: ACC,
            unitId: null,
            calendarId: 'reservas@group.calendar.google.com'
        });
        // Assert
        expect(result).toMatchObject({
            status: 'ok',
            calendarId: 'reservas@group.calendar.google.com',
            calendarName: 'Reservas'
        });
        expect(mockUpdateExternalCalendarId).toHaveBeenCalledWith(
            {
                connectionId: 'conn-1',
                externalCalendarId: 'reservas@group.calendar.google.com',
                externalCalendarName: 'Reservas',
                feedDigest: 'digest:reservas@group.calendar.google.com'
            },
            'tx'
        );
        // Empty desired set + all-time lower bound = nothing of the old calendar survives.
        expect(mockReplaceFutureSyncOccupancy).toHaveBeenCalledWith({
            accommodationId: ACC,
            unitId: null,
            source: 'GOOGLE_CALENDAR',
            fromDate: '0001-01-01',
            rows: [],
            createdById: 'user-1'
        });
        const order = (m: { mock: { invocationCallOrder: number[] } }) =>
            m.mock.invocationCallOrder[0] as number;
        expect(order(mockUpdateExternalCalendarId)).toBeLessThan(
            order(mockReplaceFutureSyncOccupancy)
        );
        expect(order(mockReplaceFutureSyncOccupancy)).toBeLessThan(order(mockSync));
    });

    it('does not wipe rows when the chosen calendar is the one already synced (primary alias)', async () => {
        await selectGoogleCalendar({
            accommodationId: ACC,
            unitId: null,
            calendarId: 'host@gmail.com'
        });
        expect(mockReplaceFutureSyncOccupancy).not.toHaveBeenCalled();
        expect(mockSync).toHaveBeenCalledTimes(1);
    });

    it('stores a new event scope and re-syncs without wiping the same calendar', async () => {
        await selectGoogleCalendar({
            accommodationId: ACC,
            unitId: null,
            calendarId: 'host@gmail.com',
            eventScope: CalendarEventScopeEnum.BUSY_ONLY
        });
        expect(mockUpdateExternalCalendarId).toHaveBeenCalledWith(
            expect.objectContaining({ eventScope: 'BUSY_ONLY' }),
            'tx'
        );
        expect(mockReplaceFutureSyncOccupancy).not.toHaveBeenCalled();
        expect(mockSync).toHaveBeenCalledTimes(1);
    });

    it('leaves the stored event scope alone when none is sent', async () => {
        await selectGoogleCalendar({
            accommodationId: ACC,
            unitId: null,
            calendarId: 'host@gmail.com'
        });
        expect(mockUpdateExternalCalendarId.mock.calls[0]?.[0]).not.toHaveProperty('eventScope');
    });

    it('rejects an id that is not in the account list and changes nothing', async () => {
        const result = await selectGoogleCalendar({
            accommodationId: ACC,
            unitId: null,
            calendarId: 'someone-elses@group.calendar.google.com'
        });
        expect(result).toEqual({ status: 'invalid_calendar' });
        expect(mockUpdateExternalCalendarId).not.toHaveBeenCalled();
        expect(mockReplaceFutureSyncOccupancy).not.toHaveBeenCalled();
        expect(mockSync).not.toHaveBeenCalled();
    });

    it('keeps the previous calendar when another unit already uses the chosen one (HOS-4085)', async () => {
        mockSaveUnlessConnected.mockRejectedValueOnce(new Error('already connected'));
        await expect(
            selectGoogleCalendar({
                accommodationId: ACC,
                unitId: 'unit-coral',
                calendarId: 'reservas@group.calendar.google.com'
            })
        ).rejects.toThrow('already connected');
        expect(mockGetGoogleCredential).toHaveBeenCalledWith({
            accommodationId: ACC,
            unitId: 'unit-coral'
        });
        expect(mockUpdateExternalCalendarId).not.toHaveBeenCalled();
        expect(mockReplaceFutureSyncOccupancy).not.toHaveBeenCalled();
        expect(mockSync).not.toHaveBeenCalled();
    });

    it('reports not_connected when the connection is inactive', async () => {
        mockGetGoogleCredential.mockResolvedValue(null);
        const result = await selectGoogleCalendar({
            accommodationId: ACC,
            unitId: null,
            calendarId: 'x'
        });
        expect(result).toEqual({ status: 'not_connected' });
    });
});

describe('describeGoogleConnection', () => {
    const base = {
        accommodationId: ACC,
        unitId: null,
        connectionId: 'conn-1',
        lastSyncStatus: CalendarSyncStatusEnum.OK,
        lastSyncAt: new Date('2026-12-16T12:00:00Z'),
        externalCalendarId: 'reservas@group.calendar.google.com',
        storedCalendarName: null,
        eventScope: CalendarEventScopeEnum.ALL,
        lastErrorKind: null
    };

    it('flags noOccupancyFound when an OK sync left no Google rows', async () => {
        mockGetCalendarListEntry.mockResolvedValue(CALENDARS[1]);
        mockFindByAccommodation.mockResolvedValue([{ unitId: null, source: 'MANUAL' }]);
        const result = await describeGoogleConnection(base);
        expect(result).toEqual({
            externalCalendarId: 'reservas@group.calendar.google.com',
            externalCalendarName: 'Reservas',
            noOccupancyFound: true,
            eventScope: 'ALL',
            requiresReconnect: false
        });
    });

    it.each([
        ['terminal', true],
        ['transient', false],
        [null, false]
    ])('requires a reconnect after an ERROR of kind %s: %s', async (lastErrorKind, expected) => {
        const result = await describeGoogleConnection({
            ...base,
            lastSyncStatus: CalendarSyncStatusEnum.ERROR,
            lastErrorKind: lastErrorKind as 'terminal' | 'transient' | null,
            eventScope: CalendarEventScopeEnum.BUSY_ONLY
        });
        expect(result.requiresReconnect).toBe(expected);
        expect(result.eventScope).toBe('BUSY_ONLY');
    });

    it('falls back to the stored name, never to an internal calendar id', async () => {
        mockGetValidGoogleToken.mockRejectedValue(new Error('token'));
        const stored = await describeGoogleConnection({
            ...base,
            storedCalendarName: 'Reservas'
        });
        const internal = await describeGoogleConnection({
            ...base,
            storedCalendarName: 'abc123@group.calendar.google.com'
        });
        expect(stored.externalCalendarName).toBe('Reservas');
        expect(internal.externalCalendarName).toBeNull();
    });

    it('does not flag when a Google row exists', async () => {
        mockGetCalendarListEntry.mockResolvedValue(CALENDARS[1]);
        mockFindByAccommodation.mockResolvedValue([{ unitId: null, source: 'GOOGLE_CALENDAR' }]);
        expect((await describeGoogleConnection(base)).noOccupancyFound).toBe(false);
    });

    it('does not count the rows of another unit as its own (HOS-4084)', async () => {
        mockGetCalendarListEntry.mockResolvedValue(CALENDARS[1]);
        mockFindByAccommodation.mockResolvedValue([
            { unitId: 'unit-coral', source: 'GOOGLE_CALENDAR' }
        ]);
        const describeUnit = (unitId: string) =>
            describeGoogleConnection({ ...base, unitId, connectionId: `conn-${unitId}` });
        expect((await describeUnit('unit-ceibo')).noOccupancyFound).toBe(true);
        expect((await describeUnit('unit-coral')).noOccupancyFound).toBe(false);
        expect(mockGetValidGoogleToken).toHaveBeenCalledWith({ connectionId: 'conn-unit-ceibo' });
    });

    it('does not flag before any sync ran or after a failed one', async () => {
        mockGetCalendarListEntry.mockResolvedValue(null);
        const pending = await describeGoogleConnection({
            ...base,
            lastSyncStatus: CalendarSyncStatusEnum.PENDING,
            lastSyncAt: null
        });
        const failed = await describeGoogleConnection({
            ...base,
            lastSyncStatus: CalendarSyncStatusEnum.ERROR
        });
        expect(pending.noOccupancyFound).toBe(false);
        expect(failed.noOccupancyFound).toBe(false);
        expect(mockFindByAccommodation).not.toHaveBeenCalled();
    });

    it('leaves the name null instead of throwing when Google fails', async () => {
        mockGetValidGoogleToken.mockRejectedValue(new Error('token'));
        const result = await describeGoogleConnection(base);
        expect(result.externalCalendarName).toBeNull();
    });
});

describe('resolveReconnectCalendarId (HOS-3112)', () => {
    const base = {
        accommodationId: ACC,
        unitId: null,
        accessToken: 'new-token',
        createdById: 'user-1'
    };

    it('keeps the chosen calendar when the new account also has it', async () => {
        const id = await resolveReconnectCalendarId({
            ...base,
            existingCalendarId: 'reservas@group.calendar.google.com'
        });
        expect(id).toBe('reservas@group.calendar.google.com');
        expect(mockReplaceFutureSyncOccupancy).not.toHaveBeenCalled();
    });

    it('falls back to primary and purges when another account does not have the stored id', async () => {
        mockListCalendars.mockResolvedValue([CALENDARS[0]]);
        const id = await resolveReconnectCalendarId({
            ...base,
            existingCalendarId: 'reservas@group.calendar.google.com'
        });
        expect(id).toBe('primary');
        expect(mockReplaceFutureSyncOccupancy).toHaveBeenCalledWith(
            expect.objectContaining({
                unitId: null,
                source: 'GOOGLE_CALENDAR',
                fromDate: '0001-01-01',
                rows: []
            })
        );
    });

    it('uses primary on a first connect without asking Google', async () => {
        const id = await resolveReconnectCalendarId({ ...base, existingCalendarId: null });
        expect(id).toBe('primary');
        expect(mockListCalendars).not.toHaveBeenCalled();
    });

    it('keeps the stored id and deletes nothing when Google cannot be read', async () => {
        mockListCalendars.mockRejectedValue(new Error('down'));
        const id = await resolveReconnectCalendarId({
            ...base,
            existingCalendarId: 'reservas@group.calendar.google.com'
        });
        expect(id).toBe('reservas@group.calendar.google.com');
        expect(mockReplaceFutureSyncOccupancy).not.toHaveBeenCalled();
    });
});

describe('a connection without a calendar (HOS-4098)', () => {
    it('says that the owner has to choose, without asking Google for the main one', async () => {
        const result = await describeGoogleConnection({
            accommodationId: ACC,
            unitId: 'unit-coral',
            connectionId: 'conn-1',
            lastSyncStatus: CalendarSyncStatusEnum.PENDING,
            lastSyncAt: null,
            externalCalendarId: null,
            storedCalendarName: null,
            eventScope: CalendarEventScopeEnum.ALL,
            lastErrorKind: null
        });

        expect(result).toEqual({
            externalCalendarId: null,
            externalCalendarName: null,
            noOccupancyFound: false,
            needsCalendarSelection: true,
            eventScope: 'ALL',
            requiresReconnect: false
        });
    });
});

describe('describeGoogleConnection deadline (HOS-3112)', () => {
    it('answers without a name, and without failing, when Google never responds', async () => {
        vi.useFakeTimers();
        try {
            mockGetCalendarListEntry.mockReturnValue(new Promise(() => {}));
            const pending = describeGoogleConnection({
                accommodationId: ACC,
                unitId: null,
                connectionId: 'conn-1',
                lastSyncStatus: CalendarSyncStatusEnum.PENDING,
                lastSyncAt: null,
                externalCalendarId: 'reservas@group.calendar.google.com',
                storedCalendarName: null,
                eventScope: CalendarEventScopeEnum.ALL,
                lastErrorKind: null
            });
            await vi.advanceTimersByTimeAsync(3_100);
            await expect(pending).resolves.toEqual({
                externalCalendarId: 'reservas@group.calendar.google.com',
                externalCalendarName: null,
                noOccupancyFound: false,
                eventScope: 'ALL',
                requiresReconnect: false
            });
        } finally {
            vi.useRealTimers();
        }
    });
});
