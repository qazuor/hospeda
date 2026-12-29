/**
 * Google OAuth callback (HOS-3112 / HOS-3113):
 * - the first sync runs right after the connection is saved (no "Sync now" needed);
 * - a failing first sync never fails the connect;
 * - a RECONNECT keeps the calendar the host already chose instead of resetting to primary.
 */

import { RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types';
import { apiLogger } from '../../../../src/utils/logger';
import {
    expectNoCalendarSecret,
    expectOnlyTheCode,
    failedCalendarQuery
} from '../../../helpers/calendar-secrets';

const {
    mockValidateState,
    mockExchange,
    mockSaveConnection,
    mockGetCredential,
    mockResolveCalendar,
    mockSync
} = vi.hoisted(() => ({
    mockValidateState: vi.fn(),
    mockExchange: vi.fn(),
    mockSaveConnection: vi.fn(),
    mockGetCredential: vi.fn(),
    mockResolveCalendar: vi.fn(),
    mockSync: vi.fn()
}));

vi.mock(
    '../../../../src/services/google-calendar/calendar-oauth-state.js',
    async (importActual) => ({
        ...(await importActual<
            typeof import('../../../../src/services/google-calendar/calendar-oauth-state.js')
        >()),
        validateAndConsumeCalendarOAuthState: mockValidateState
    })
);
vi.mock('../../../../src/services/google-calendar/google-oauth-client.js', () => ({
    exchangeAuthorizationCode: mockExchange
}));
vi.mock(
    '../../../../src/services/google-calendar/google-calendar-credential.repository.js',
    () => ({ saveGoogleConnection: mockSaveConnection, getGoogleCredential: mockGetCredential })
);
vi.mock('../../../../src/services/google-calendar/google-calendar-selection.service.js', () => ({
    resolveReconnectCalendarId: mockResolveCalendar
}));
vi.mock('../../../../src/services/google-calendar/google-calendar-sync.service.js', () => ({
    syncAccommodationCalendar: mockSync
}));

vi.mock('../../../../src/utils/env.js', async (importActual) => {
    const actual = await importActual<typeof import('../../../../src/utils/env.js')>();
    return {
        ...actual,
        env: {
            ...actual.env,
            HOSPEDA_GOOGLE_CALENDAR_CLIENT_ID: 'id',
            HOSPEDA_GOOGLE_CALENDAR_CLIENT_SECRET: 'secret',
            HOSPEDA_GOOGLE_CALENDAR_REDIRECT_URI: 'http://x/cb'
        }
    };
});

const { protectedCalendarGoogleCallbackRoute } = await import(
    '../../../../src/routes/accommodation/protected/calendarGoogleCallback.js'
);
const { CALENDAR_OAUTH_STATE_COOKIE } = await import(
    '../../../../src/services/google-calendar/calendar-oauth-state.js'
);

const GUEST_ID = '00000000-0000-4000-8000-000000000000';
const ACC = '33333333-3333-4333-8333-333333333333';

const callback = () => {
    const app = new Hono<AppBindings>();
    app.use((c, next) => {
        c.set('actor', { id: GUEST_ID, roles: [RoleEnum.GUEST], permissions: [] });
        return next();
    });
    app.route('/', protectedCalendarGoogleCallbackRoute);
    return app.request('/calendar-sync/google/callback?code=c&state=s1', {
        headers: { cookie: `${CALENDAR_OAUTH_STATE_COOKIE}=s1` }
    });
};

beforeEach(() => {
    mockValidateState.mockReturnValue({ accommodationId: ACC, userId: 'u1', returnTo: '/p' });
    mockExchange.mockResolvedValue({ accessToken: 'a', refreshToken: 'r', expiresIn: 3600 });
    mockSaveConnection.mockResolvedValue(undefined);
    mockGetCredential.mockResolvedValue(null);
    mockResolveCalendar.mockResolvedValue('primary');
    mockSync.mockResolvedValue({ status: 'ok' });
});

afterEach(() => {
    vi.clearAllMocks();
});

describe('GET /calendar-sync/google/callback', () => {
    it('runs the first sync after saving the connection and redirects as connected', async () => {
        const res = await callback();
        expect(res.status).toBe(302);
        expect(res.headers.get('location')).toContain('calendarSync=connected');
        expect(mockSync).toHaveBeenCalledWith({ accommodationId: ACC, unitId: null });
        const saved = mockSaveConnection.mock.invocationCallOrder[0] as number;
        const synced = mockSync.mock.invocationCallOrder[0] as number;
        expect(saved).toBeLessThan(synced);
    });

    it('still redirects as connected when the first sync throws', async () => {
        mockSync.mockRejectedValue(new Error('boom'));
        const res = await callback();
        expect(res.headers.get('location')).toContain('calendarSync=connected');
    });

    it('logs a first sync whose query failed by its code only (HOS-4082)', async () => {
        const warn = vi.spyOn(apiLogger, 'warn');
        mockSync.mockRejectedValue(failedCalendarQuery());

        const res = await callback();

        expect(res.headers.get('location')).toContain('calendarSync=connected');
        expectOnlyTheCode(warn.mock.calls);
    });

    it.each([
        ['the exchange with Google', mockExchange],
        ['the save', mockSaveConnection]
    ])('says nothing about the error when %s fails (HOS-4082)', async (_name, step) => {
        const logs = (['debug', 'info', 'warn', 'error'] as const).map((level) =>
            vi.spyOn(apiLogger, level)
        );
        step.mockRejectedValue(failedCalendarQuery());

        const res = await callback();

        expect(res.headers.get('location')).toContain('calendarSync=error');
        expectNoCalendarSecret([
            res.headers.get('location'),
            await res.text(),
            logs.map(({ mock }) => mock.calls)
        ]);
    });

    it('uses primary on a first connect', async () => {
        await callback();
        expect(mockSaveConnection).toHaveBeenCalledWith(
            expect.objectContaining({ externalCalendarId: 'primary' })
        );
    });

    it('stores whatever calendar the reconnect resolver decides (same account keeps it)', async () => {
        mockGetCredential.mockResolvedValue({
            externalCalendarId: 'reservas@group.calendar.google.com'
        });
        mockResolveCalendar.mockResolvedValue('reservas@group.calendar.google.com');
        await callback();
        expect(mockResolveCalendar).toHaveBeenCalledWith(
            expect.objectContaining({
                accommodationId: ACC,
                accessToken: 'a',
                existingCalendarId: 'reservas@group.calendar.google.com'
            })
        );
        expect(mockSaveConnection).toHaveBeenCalledWith(
            expect.objectContaining({ externalCalendarId: 'reservas@group.calendar.google.com' })
        );
    });

    it('falls back to primary when the resolver says the stored calendar is foreign', async () => {
        mockGetCredential.mockResolvedValue({ externalCalendarId: 'foreign@other.com' });
        mockResolveCalendar.mockResolvedValue('primary');
        await callback();
        expect(mockSaveConnection).toHaveBeenCalledWith(
            expect.objectContaining({ externalCalendarId: 'primary' })
        );
    });

    it('redirects as connected even when the first sync hangs past the deadline', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout'] });
        try {
            mockSync.mockReturnValue(new Promise(() => {}));
            const pending = callback();
            await vi.advanceTimersByTimeAsync(21_000);
            const res = await pending;
            expect(res.status).toBe(302);
            expect(res.headers.get('location')).toContain('calendarSync=connected');
        } finally {
            vi.useRealTimers();
        }
    });
});
