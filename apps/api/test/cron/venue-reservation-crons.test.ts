/**
 * The two venue reservation crons (HOS-2275).
 *
 * Each one is tested for the property that makes it worth having:
 *
 * - EXPIRY emails the guest ONCE per row the service moved, and sends nothing
 *   when the service moved nothing (that is what makes a second run idempotent:
 *   the idempotency itself lives in the service's conditional UPDATE and is
 *   covered by its tests).
 * - RETENTION only calls the service; it sends nothing and reports the count.
 * - Both do nothing on a dry run and report a failure instead of throwing.
 *
 * @module test/cron/venue-reservation-crons
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockExpire, mockAnonymize, mockNotifyExpired } = vi.hoisted(() => ({
    mockExpire: vi.fn(),
    mockAnonymize: vi.fn(),
    mockNotifyExpired: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        VenueReservationService: vi.fn().mockImplementation(function () {
            return { expireOverdue: mockExpire, anonymizeOverdue: mockAnonymize };
        })
    };
});

vi.mock('../../src/lib/venue-reservation-notifications.js', () => ({
    notifyReservationExpired: mockNotifyExpired
}));

const { venueReservationExpiryJob } = await import(
    '../../src/cron/jobs/venue-reservation-expiry.job.js'
);
const { venueReservationRetentionJob } = await import(
    '../../src/cron/jobs/venue-reservation-retention.job.js'
);
const { CRON_SCHEDULES } = await import('../../src/cron/schedules.manifest.js');

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
const runCtx = (dryRun = false) =>
    ({ logger, startedAt: new Date(), dryRun }) as unknown as Parameters<
        typeof venueReservationExpiryJob.handler
    >[0];

const expired = (id: string) => ({
    reservation: { id, userId: 'guest' },
    venue: { id: 'venue', name: 'Parrilla', slug: 'parrilla', ownerId: 'owner' }
});

beforeEach(() => {
    vi.clearAllMocks();
    mockExpire.mockResolvedValue({ data: { expired: [expired('a'), expired('b')] } });
    mockAnonymize.mockResolvedValue({ data: { anonymized: 4, cutoffDate: '2026-09-21' } });
    mockNotifyExpired.mockResolvedValue(undefined);
});

describe('venue-reservation-expiry', () => {
    it('emails each expired reservation once and reports the count', async () => {
        const result = await venueReservationExpiryJob.handler(runCtx());

        expect(result.success).toBe(true);
        expect(result.processed).toBe(2);
        expect(mockNotifyExpired).toHaveBeenCalledTimes(2);
        expect(mockNotifyExpired).toHaveBeenCalledWith(expired('a'));
    });

    it('sends nothing when the service moved nothing (a second run)', async () => {
        mockExpire.mockResolvedValue({ data: { expired: [] } });

        const result = await venueReservationExpiryJob.handler(runCtx());

        expect(result.processed).toBe(0);
        expect(mockNotifyExpired).not.toHaveBeenCalled();
    });

    it('does nothing on a dry run', async () => {
        const result = await venueReservationExpiryJob.handler(runCtx(true));

        expect(result.success).toBe(true);
        expect(mockExpire).not.toHaveBeenCalled();
        expect(mockNotifyExpired).not.toHaveBeenCalled();
    });

    it('reports a service error as a failed run instead of throwing', async () => {
        mockExpire.mockResolvedValue({ error: { code: 'INTERNAL_ERROR', message: 'db down' } });

        const result = await venueReservationExpiryJob.handler(runCtx());

        expect(result.success).toBe(false);
        expect(result.errors).toBe(1);
        expect(mockNotifyExpired).not.toHaveBeenCalled();
    });
});

describe('venue-reservation-retention', () => {
    it('anonymizes and reports how many, sending no email', async () => {
        const result = await venueReservationRetentionJob.handler(runCtx());

        expect(result.success).toBe(true);
        expect(result.processed).toBe(4);
        expect(result.details).toMatchObject({ anonymized: 4, cutoffDate: '2026-09-21' });
        expect(mockNotifyExpired).not.toHaveBeenCalled();
    });

    it('does nothing on a dry run', async () => {
        const result = await venueReservationRetentionJob.handler(runCtx(true));

        expect(result.success).toBe(true);
        expect(mockAnonymize).not.toHaveBeenCalled();
    });

    it('reports a failure instead of throwing', async () => {
        mockAnonymize.mockRejectedValue(new Error('db down'));

        const result = await venueReservationRetentionJob.handler(runCtx());

        expect(result.success).toBe(false);
        expect(result.errors).toBe(1);
    });
});

describe('manifest', () => {
    it('declares both jobs with the schedules the jobs carry', () => {
        const byName = new Map(CRON_SCHEDULES.map((entry) => [entry.name, entry.schedule]));

        expect(byName.get('venue-reservation-expiry')).toBe(venueReservationExpiryJob.schedule);
        expect(byName.get('venue-reservation-retention')).toBe(
            venueReservationRetentionJob.schedule
        );
        expect(venueReservationExpiryJob.schedule).toBe('*/15 * * * *');
    });
});
