/**
 * @file unit-calendar-endpoints.test.ts
 * @description The requests behind the calendars of one unit (HOS-55, U8.3).
 */

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
    createUnitCalendarExportApi,
    createUnitCalendarSyncApi
} from '@/lib/api/unit-calendar-endpoints';

const id = 'acc-1';
const LISTING = '/api/v1/protected/accommodations/acc-1/units';
const UNIT = `${LISTING}/unit-1`;
const sync = createUnitCalendarSyncApi({ unitId: 'unit-1' });
const exported = createUnitCalendarExportApi({ unitId: 'unit-1' });
const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ success: true, data: {} })
);

beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => Response.json({ success: true, data: {} }));
});

it.each([
    [
        'POST',
        '/calendar-sync/google/connect',
        { returnTo: '/es/x/' },
        () => sync.connectGoogle({ id, returnTo: '/es/x/' })
    ],
    [
        'POST',
        '/calendar-sync/connect-ical',
        { provider: 'airbnb', feedUrl: 'https://a/b.ics' },
        () => sync.connectIcal({ id, provider: 'airbnb', feedUrl: 'https://a/b.ics' })
    ],
    [
        'POST',
        '/calendar-sync',
        { provider: 'booking' },
        () => sync.sync({ id, provider: 'booking' })
    ],
    ['GET', '/calendar-sync/google/calendars', undefined, () => sync.googleCalendars({ id })],
    [
        'PUT',
        '/calendar-sync/google/calendar',
        { calendarId: 'c', eventScope: 'BUSY_ONLY' },
        () => sync.selectGoogleCalendar({ id, calendarId: 'c', eventScope: 'BUSY_ONLY' })
    ],
    [
        'PUT',
        '/calendar-sync/google/calendar',
        { calendarId: 'c' },
        () => sync.selectGoogleCalendar({ id, calendarId: 'c' })
    ],
    [
        'DELETE',
        '/calendar-sync/airbnb?purgeFuture=true',
        undefined,
        () => sync.disconnect({ id, provider: 'airbnb', purgeFuture: true })
    ],
    // Without an answer about the dates, they stay.
    [
        'DELETE',
        '/calendar-sync/google?purgeFuture=false',
        undefined,
        () => sync.disconnect({ id, provider: 'google' })
    ],
    ['GET', '/calendar-export', undefined, () => exported.status({ id })],
    ['POST', '/calendar-export', {}, () => exported.issue({ id })],
    ['DELETE', '/calendar-export', undefined, () => exported.revoke({ id })]
])('sends %s %s %o to the unit', async (method, path, body, send) => {
    await send();
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toMatch(/^https?:/);
    expect(String(url).replace(/^https?:\/\/[^/]+/, '')).toBe(`${UNIT}${path}`);
    expect(init).toMatchObject({ credentials: 'include' });
    expect(init?.method ?? 'GET').toBe(method);
    expect(init?.body ? JSON.parse(String(init.body)) : undefined).toEqual(body);
});

it('takes its own connections out of the ones of every unit', async () => {
    const mine = [{ provider: 'AIRBNB', connected: true }];
    fetchMock.mockImplementation(async () =>
        Response.json({
            success: true,
            data: {
                units: [
                    { unitId: 'other', connections: [{ provider: 'BOOKING', connected: true }] },
                    { unitId: 'unit-1', connections: mine }
                ]
            }
        })
    );
    expect(await sync.status({ id })).toEqual({ ok: true, data: { connections: mine } });
    expect(fetchMock.mock.calls[0]?.[0]).toMatch(new RegExp(`${LISTING}/calendar-sync/status$`));
    const absent = createUnitCalendarSyncApi({ unitId: 'unit-2' });
    expect(await absent.status({ id })).toEqual({ ok: true, data: { connections: [] } });
});
