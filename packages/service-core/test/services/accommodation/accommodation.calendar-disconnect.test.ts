/**
 * HOS-1377 — host-initiated disconnect must close the provider-side grant.
 *
 * Before the fix the disconnect only flipped `is_active = false`, leaving the
 * Google refresh token valid indefinitely. These tests pin three things:
 *
 *  1. A Google disconnect asks the revocation port to revoke.
 *  2. A failed revocation does NOT fail the disconnect, and is recorded on the
 *     row with the greppable HOS-663 prefix plus an ERROR log.
 *  3. An iCal disconnect gets `revoked: false` from the adapter by design and
 *     is NOT stamped as a failure.
 */

import { OccupancySourceEnum } from '@repo/schemas';
import { DrizzleQueryError } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
    TX,
    shareListingForCalendarWrite,
    findByAccommodationAndProvider,
    deactivate,
    markRevocationFailed
} = vi.hoisted(() => ({
    TX: { transaction: true },
    shareListingForCalendarWrite: vi.fn(),
    findByAccommodationAndProvider: vi.fn(),
    deactivate: vi.fn(),
    markRevocationFailed: vi.fn()
}));

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    return {
        ...actual,
        withTransaction: async (run: (tx: unknown) => Promise<unknown>) => run(TX),
        lockCalendarScope: async () => true,
        shareListingForCalendarWrite,
        accommodationCalendarSyncModel: {
            findByAccommodationAndProvider,
            deactivate,
            markRevocationFailed
        }
    };
});

import {
    type CalendarConnectionRevocationPort,
    REVOCATION_FAILURE_PREFIX,
    setCalendarConnectionRevocationPort
} from '../../../src/services/accommodation/accommodation.calendar-cascade';
import { disconnectCalendarConnection } from '../../../src/services/accommodation/accommodation.calendar-disconnect';
import { createLoggerMock } from '../../utils/modelMockFactory';

const ACCOMMODATION_ID = '33333333-3333-4333-8333-333333333333';

const inactiveRow = (provider: OccupancySourceEnum) => ({
    id: 'conn-1',
    accommodationId: ACCOMMODATION_ID,
    provider,
    isActive: false
});

describe('disconnectCalendarConnection (HOS-1377)', () => {
    const logger = createLoggerMock();
    const revoke = vi.fn<CalendarConnectionRevocationPort['revoke']>();

    beforeEach(() => {
        vi.clearAllMocks();
        setCalendarConnectionRevocationPort({ revoke });
        shareListingForCalendarWrite.mockResolvedValue(true);
        findByAccommodationAndProvider.mockResolvedValue({ id: 'conn-1' });
        markRevocationFailed.mockResolvedValue({ id: 'conn-1' });
    });

    afterEach(() => {
        setCalendarConnectionRevocationPort(undefined);
    });

    it('refuses a listing deleted while this waited, and asks nobody to revoke (HOS-4052)', async () => {
        shareListingForCalendarWrite.mockResolvedValue(false);

        await expect(
            disconnectCalendarConnection({
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.GOOGLE_CALENDAR,
                logger
            })
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
        expect(deactivate).not.toHaveBeenCalled();
        expect(revoke).not.toHaveBeenCalled();
    });

    it('revokes the Google grant after deactivating the connection', async () => {
        // Arrange
        deactivate.mockResolvedValue(inactiveRow(OccupancySourceEnum.GOOGLE_CALENDAR));
        revoke.mockResolvedValue({ revoked: true });

        // Act
        const result = await disconnectCalendarConnection({
            accommodationId: ACCOMMODATION_ID,
            unitId: null,
            provider: OccupancySourceEnum.GOOGLE_CALENDAR,
            logger
        });

        // Assert
        expect(result).toEqual({ disconnected: true, revocation: 'revoked' });
        expect(findByAccommodationAndProvider).toHaveBeenCalledWith(
            {
                accommodationId: ACCOMMODATION_ID,
                unitId: null,
                provider: OccupancySourceEnum.GOOGLE_CALENDAR
            },
            TX
        );
        expect(deactivate).toHaveBeenCalledWith({ connectionId: 'conn-1' }, TX);
        expect(revoke).toHaveBeenCalledWith({
            connectionId: 'conn-1',
            provider: OccupancySourceEnum.GOOGLE_CALENDAR
        });
        expect(deactivate.mock.invocationCallOrder[0]).toBeLessThan(
            revoke.mock.invocationCallOrder[0] ?? 0
        );
        expect(markRevocationFailed).not.toHaveBeenCalled();
    });

    it('reports a credential closed only on our side as such, never as revoked (HOS-4082)', async () => {
        // Arrange
        deactivate.mockResolvedValue(inactiveRow(OccupancySourceEnum.GOOGLE_CALENDAR));
        revoke.mockResolvedValue({ revoked: false, closedLocally: true, reason: 'shared account' });

        // Act
        const result = await disconnectCalendarConnection({
            accommodationId: ACCOMMODATION_ID,
            unitId: null,
            provider: OccupancySourceEnum.GOOGLE_CALENDAR,
            logger
        });

        // Assert
        expect(result).toEqual({ disconnected: true, revocation: 'closed-locally' });
        expect(logger.info).toHaveBeenCalledTimes(1);
        expect(logger.info).toHaveBeenCalledWith(
            expect.objectContaining({ connectionId: 'conn-1', reason: 'shared account' }),
            expect.stringContaining('closed locally')
        );
        expect(logger.error).not.toHaveBeenCalled();
        expect(markRevocationFailed).not.toHaveBeenCalled();
    });

    it('still disconnects when Google revocation fails, and stamps + logs the failure', async () => {
        // Arrange
        deactivate.mockResolvedValue(inactiveRow(OccupancySourceEnum.GOOGLE_CALENDAR));
        revoke.mockResolvedValue({ revoked: false, reason: 'google revocation failed (network)' });

        // Act
        const result = await disconnectCalendarConnection({
            accommodationId: ACCOMMODATION_ID,
            unitId: null,
            provider: OccupancySourceEnum.GOOGLE_CALENDAR,
            logger
        });

        // Assert
        expect(result).toEqual({ disconnected: true, revocation: 'failed' });
        expect(markRevocationFailed).toHaveBeenCalledWith({
            connectionId: 'conn-1',
            errorMessage: `${REVOCATION_FAILURE_PREFIX}: google revocation failed (network)`
        });
        expect(logger.error).toHaveBeenCalledWith(
            expect.objectContaining({ provider: OccupancySourceEnum.GOOGLE_CALENDAR }),
            expect.stringContaining(REVOCATION_FAILURE_PREFIX)
        );
    });

    it('still disconnects when the adapter throws', async () => {
        // Arrange
        deactivate.mockResolvedValue(inactiveRow(OccupancySourceEnum.GOOGLE_CALENDAR));
        revoke.mockRejectedValue(new Error('socket hang up'));

        // Act
        const result = await disconnectCalendarConnection({
            accommodationId: ACCOMMODATION_ID,
            unitId: null,
            provider: OccupancySourceEnum.GOOGLE_CALENDAR,
            logger
        });

        // Assert
        expect(result).toEqual({ disconnected: true, revocation: 'failed' });
        expect(markRevocationFailed).toHaveBeenCalledWith(
            expect.objectContaining({
                errorMessage: `${REVOCATION_FAILURE_PREFIX}: adapter threw: socket hang up`
            })
        );
    });

    it('stores no value of a query that failed inside the adapter (HOS-4082)', async () => {
        // Account fingerprint, token, calendar address and encrypted text.
        const values = [
            'c3'.repeat(32),
            'ya29.synthetic-access-token',
            'host@example.test',
            'c3ludGhldGljLWNpcGhlcnRleHQ='
        ];
        deactivate.mockResolvedValue(inactiveRow(OccupancySourceEnum.GOOGLE_CALENDAR));
        revoke.mockRejectedValue(
            new DrizzleQueryError(
                'select $1',
                values,
                Object.assign(new Error(`terminated: ${values}`), { code: '57P01' })
            )
        );

        await disconnectCalendarConnection({
            accommodationId: ACCOMMODATION_ID,
            unitId: null,
            provider: OccupancySourceEnum.GOOGLE_CALENDAR,
            logger
        });

        expect(markRevocationFailed).toHaveBeenCalledWith(
            expect.objectContaining({
                errorMessage: `${REVOCATION_FAILURE_PREFIX}: adapter threw: database error 57P01`
            })
        );
        const said = JSON.stringify([
            markRevocationFailed.mock.calls,
            vi.mocked(logger.error).mock.calls
        ]);
        expect(said).toContain('57P01');
        expect(values.filter((value) => said.includes(value))).toEqual([]);
    });

    it('still disconnects when stamping the failure itself throws', async () => {
        // Arrange
        deactivate.mockResolvedValue(inactiveRow(OccupancySourceEnum.GOOGLE_CALENDAR));
        revoke.mockResolvedValue({ revoked: false, reason: 'google responded 500' });
        markRevocationFailed.mockRejectedValue(new Error('db down'));

        // Act
        const result = await disconnectCalendarConnection({
            accommodationId: ACCOMMODATION_ID,
            unitId: null,
            provider: OccupancySourceEnum.GOOGLE_CALENDAR,
            logger
        });

        // Assert
        expect(result).toEqual({ disconnected: true, revocation: 'failed' });
        expect(logger.error).toHaveBeenCalledTimes(2);
    });

    it('treats a missing adapter as a failed revocation, not a success', async () => {
        // Arrange
        setCalendarConnectionRevocationPort(undefined);
        deactivate.mockResolvedValue(inactiveRow(OccupancySourceEnum.GOOGLE_CALENDAR));

        // Act
        const result = await disconnectCalendarConnection({
            accommodationId: ACCOMMODATION_ID,
            unitId: null,
            provider: OccupancySourceEnum.GOOGLE_CALENDAR,
            logger
        });

        // Assert
        expect(result.revocation).toBe('failed');
        expect(markRevocationFailed).toHaveBeenCalledTimes(1);
    });

    it.each([
        OccupancySourceEnum.AIRBNB,
        OccupancySourceEnum.BOOKING,
        OccupancySourceEnum.OTHER
    ])('does not stamp an iCal (%s) disconnect as a revocation failure', async (provider) => {
        // Arrange
        deactivate.mockResolvedValue(inactiveRow(provider));
        revoke.mockResolvedValue({ revoked: false, reason: `${provider} is an iCal feed` });

        // Act
        const result = await disconnectCalendarConnection({
            accommodationId: ACCOMMODATION_ID,
            unitId: null,
            provider,
            logger
        });

        // Assert
        expect(result).toEqual({ disconnected: true, revocation: 'not-revocable' });
        expect(revoke).toHaveBeenCalledWith({
            connectionId: 'conn-1',
            provider
        });
        expect(markRevocationFailed).not.toHaveBeenCalled();
        expect(logger.error).not.toHaveBeenCalled();
    });

    it('does not revoke anything when there is no connection to disconnect', async () => {
        // Arrange
        findByAccommodationAndProvider.mockResolvedValue(null);

        // Act
        const result = await disconnectCalendarConnection({
            accommodationId: ACCOMMODATION_ID,
            unitId: null,
            provider: OccupancySourceEnum.GOOGLE_CALENDAR,
            logger
        });

        // Assert
        expect(result).toEqual({ disconnected: false, revocation: 'skipped' });
        expect(deactivate).not.toHaveBeenCalled();
        expect(revoke).not.toHaveBeenCalled();
    });
});
