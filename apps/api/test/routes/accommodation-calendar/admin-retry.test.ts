/**
 * @file admin-retry.test.ts
 * @description HOS-3819 (AC-F7b-7.3/7.4): the panel's Reintentar runs the same sync the
 * host's button runs and answers the outcome only — ok, skipped, or error with its kind;
 * the provider's free text and the iCal address never leave the route; a missing
 * connection answers 404, an inactive one 409, and an unknown provider never reaches
 * the services. Pattern: `createAdminRoute` is intercepted to capture the raw handler.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mocks, captured } = vi.hoisted(() => ({
    mocks: {
        findByAccommodationAndProvider: vi.fn(),
        findAccommodation: vi.fn(),
        syncGoogle: vi.fn(),
        syncIcal: vi.fn()
    },
    captured: new Map<string, (ctx: unknown, params: unknown, body: unknown) => Promise<unknown>>()
}));

vi.mock('@repo/db', async () => {
    // The global setup's inventory covers the bindings @repo/service-core reads
    // at module scope; the calendar model under test is swapped in.
    const { createDbMock } = await import('../../helpers/mocks/db-mock');
    return {
        ...createDbMock(),
        accommodationCalendarSyncModel: {
            findByAccommodationAndProvider: mocks.findByAccommodationAndProvider
        },
        accommodationModel: { findById: mocks.findAccommodation }
    };
});
vi.mock('../../../src/services/google-calendar/google-calendar-sync.service', () => ({
    syncAccommodationCalendar: mocks.syncGoogle
}));
vi.mock('../../../src/services/ical-calendar/ical-calendar-sync.service', () => ({
    syncAccommodationIcalCalendar: mocks.syncIcal
}));
// Intercept createAdminRoute to capture the raw handler without mounting Hono.
vi.mock('../../../src/utils/route-factory', () => ({
    createAdminRoute: vi.fn(
        (config: {
            path: string;
            handler: (ctx: unknown, params: unknown, body: unknown) => Promise<unknown>;
        }) => {
            captured.set(config.path, config.handler);
            return config.handler;
        }
    )
}));

import { SyncCalendarBodySchema } from '@repo/schemas';
import { adminRetryAccommodationCalendarRoute } from '../../../src/routes/accommodation-calendar/admin/retry';

const handler = adminRetryAccommodationCalendarRoute as unknown as (
    _ctx: unknown,
    params: unknown,
    body: unknown
) => Promise<unknown>;

const PARAMS = { accommodationId: '00000000-0000-4000-8000-000000000001' };

beforeEach(() => {
    mocks.findByAccommodationAndProvider.mockReset();
    // The connection exists and is active, unless a test says otherwise.
    mocks.findByAccommodationAndProvider.mockResolvedValue({ isActive: true });
    mocks.findAccommodation.mockReset();
    // The accommodation exists and is alive, unless a test says otherwise.
    mocks.findAccommodation.mockResolvedValue({ id: 'x', deletedAt: null });
    mocks.syncGoogle.mockReset();
    mocks.syncIcal.mockReset();
});

describe('AC-F7b-7.3: the retry runs the sync now', () => {
    it('a Google connection syncs through the Google service and answers only ok', async () => {
        // Arrange
        mocks.syncGoogle.mockResolvedValue({ status: 'ok', eventsProcessed: 3, fullSync: true });

        // Act
        const result = (await handler({}, PARAMS, { provider: 'google' })) as Record<
            string,
            unknown
        >;

        // Assert
        expect(mocks.syncGoogle).toHaveBeenCalledWith({
            accommodationId: PARAMS.accommodationId,
            unitId: null
        });
        expect(mocks.syncIcal).not.toHaveBeenCalled();
        expect(result).toEqual({ status: 'ok' });
        expect(Object.keys(result).sort()).toEqual(['status']);
    });

    it('the iCal providers go through the iCal service, one provider each', async () => {
        // Arrange
        mocks.syncIcal.mockResolvedValue({ status: 'ok', removed: 1, inserted: 4 });

        // Act
        const airbnb = (await handler({}, PARAMS, { provider: 'airbnb' })) as Record<
            string,
            unknown
        >;
        const booking = (await handler({}, PARAMS, { provider: 'booking' })) as Record<
            string,
            unknown
        >;
        const other = (await handler({}, PARAMS, { provider: 'other' })) as Record<string, unknown>;

        // Assert
        expect(mocks.syncIcal).toHaveBeenCalledTimes(3);
        expect(mocks.syncGoogle).not.toHaveBeenCalled();
        expect(mocks.syncIcal).toHaveBeenCalledWith({
            accommodationId: PARAMS.accommodationId,
            unitId: null,
            provider: 'AIRBNB'
        });
        expect(airbnb).toEqual({ status: 'ok' });
        expect(booking).toEqual({ status: 'ok' });
        expect(other).toEqual({ status: 'ok' });
    });

    it('a sync that skips (an active Google connection without a calendar id) answers skipped', async () => {
        // Arrange
        mocks.syncGoogle.mockResolvedValue({ status: 'skipped', reason: 'no-calendar-id' });

        // Act
        const result = (await handler({}, PARAMS, {})) as Record<string, unknown>;

        // Assert: the provider default is google, and no reason text is returned.
        expect(result).toEqual({ status: 'skipped' });
    });
});

describe('AC-F7b-7.4: a connection whose permission was revoked', () => {
    it('a terminal answer names the kind and nothing else: the host has to reconnect', async () => {
        // Arrange: Google answered 401/403 for the refresh, the service classifies terminal.
        mocks.syncGoogle.mockResolvedValue({
            status: 'error',
            kind: 'terminal',
            message: 'https://calendar.google.com rejected the refresh: 401'
        });

        // Act
        const result = (await handler({}, PARAMS, { provider: 'google' })) as Record<
            string,
            unknown
        >;

        // Assert
        expect(result).toEqual({ status: 'error', kind: 'terminal' });
        expect(JSON.stringify(result)).not.toContain('calendar.google.com');
    });

    it('a 401/403-shaped terminal failure of a feed answers terminal too', async () => {
        // Arrange
        mocks.syncIcal.mockResolvedValue({
            status: 'error',
            kind: 'terminal',
            message: 'feed https://ical.example/private.ics answered 403'
        });

        // Act
        const result = (await handler({}, PARAMS, { provider: 'airbnb' })) as Record<
            string,
            unknown
        >;

        // Assert
        expect(result).toEqual({ status: 'error', kind: 'terminal' });
        expect(JSON.stringify(result)).not.toContain('ical.example');
    });

    it('a recoverable failure answers its kind and never the provider text', async () => {
        // Arrange
        mocks.syncIcal.mockResolvedValue({
            status: 'error',
            kind: 'fetch_error',
            message: 'https://ical.airbnb.com/feed of the accommodation timed out'
        });

        // Act
        const result = (await handler({}, PARAMS, { provider: 'airbnb' })) as Record<
            string,
            unknown
        >;

        // Assert
        expect(result).toEqual({ status: 'error', kind: 'fetch_error' });
        expect(JSON.stringify(result)).not.toContain('ical.airbnb.com');
    });
});

describe('the refusals before any provider is touched', () => {
    it('a connection that does not exist answers 404 without calling the services', async () => {
        // Arrange
        mocks.findByAccommodationAndProvider.mockResolvedValue(null);

        // Act / Assert
        await expect(handler({}, PARAMS, { provider: 'google' })).rejects.toMatchObject({
            code: 'NOT_FOUND'
        });
        expect(mocks.syncGoogle).not.toHaveBeenCalled();
        expect(mocks.syncIcal).not.toHaveBeenCalled();
    });

    it('looks up the connection of the listing itself, never the one of a unit (HOS-55)', async () => {
        // Arrange
        mocks.findByAccommodationAndProvider.mockResolvedValue(null);

        // Act / Assert
        await expect(handler({}, PARAMS, { provider: 'airbnb' })).rejects.toMatchObject({
            code: 'NOT_FOUND'
        });
        expect(mocks.findByAccommodationAndProvider).toHaveBeenCalledWith({
            accommodationId: PARAMS.accommodationId,
            unitId: null,
            provider: 'AIRBNB'
        });
        expect(mocks.syncIcal).not.toHaveBeenCalled();
    });

    it('a connection waiting for its remote deletion is hidden from the list and answers 404 (M6)', async () => {
        // Arrange: the purge queue owns this row; the panel never shows it.
        mocks.findByAccommodationAndProvider.mockResolvedValue({
            isActive: true,
            remoteDeletionPendingAt: new Date('2026-12-01T00:00:00Z')
        });

        // Act / Assert
        await expect(handler({}, PARAMS, { provider: 'google' })).rejects.toMatchObject({
            code: 'NOT_FOUND'
        });
        expect(mocks.syncGoogle).not.toHaveBeenCalled();
        expect(mocks.syncIcal).not.toHaveBeenCalled();
    });

    it('a soft-deleted accommodation answers 404 like the list that hides it (M6)', async () => {
        // Arrange
        mocks.findAccommodation.mockResolvedValue({
            id: 'x',
            deletedAt: new Date('2026-11-01T00:00:00Z')
        });

        // Act / Assert
        await expect(handler({}, PARAMS, { provider: 'airbnb' })).rejects.toMatchObject({
            code: 'NOT_FOUND'
        });
        expect(mocks.syncIcal).not.toHaveBeenCalled();
    });

    it('an accommodation that no longer exists answers 404 too (M6)', async () => {
        // Arrange
        mocks.findAccommodation.mockResolvedValue(null);

        // Act / Assert
        await expect(handler({}, PARAMS, { provider: 'google' })).rejects.toMatchObject({
            code: 'NOT_FOUND'
        });
        expect(mocks.syncGoogle).not.toHaveBeenCalled();
    });

    it('an inactive connection answers 409 without calling the services', async () => {
        // Arrange
        mocks.findByAccommodationAndProvider.mockResolvedValue({ isActive: false });

        // Act / Assert
        await expect(handler({}, PARAMS, { provider: 'booking' })).rejects.toMatchObject({
            code: 'CALENDAR_CONNECTION_INACTIVE'
        });
        expect(mocks.syncIcal).not.toHaveBeenCalled();
    });

    it('a provider the vocabulary does not know is refused by the body schema', () => {
        // Act
        const parsed = SyncCalendarBodySchema.safeParse({ provider: 'outlook' });

        // Assert: the route factory maps the thrown ZodError to 400 VALIDATION_ERROR
        // before the handler runs.
        expect(parsed.success).toBe(false);
    });

    it('looks the connection up by the provider the body named', async () => {
        // Arrange
        mocks.syncIcal.mockResolvedValue({ status: 'ok' });

        // Act
        await handler({}, PARAMS, { provider: 'other' });

        // Assert
        expect(mocks.findByAccommodationAndProvider).toHaveBeenCalledWith({
            accommodationId: PARAMS.accommodationId,
            unitId: null,
            provider: 'OTHER'
        });
    });
});
