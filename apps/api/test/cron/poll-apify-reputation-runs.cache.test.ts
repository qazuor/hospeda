/**
 * Poll Apify Reputation Runs: public cache eviction order (HOS-2002).
 *
 * The eviction must come AFTER the auto-enable visibility write (or its failure),
 * never between the reputation write and that write: a read in between would
 * refill the cache with the section still hidden.
 *
 * @module test/cron/poll-apify-reputation-runs.cache
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CronJobContext } from '../../src/cron/types.js';

const { upsert, autoEnable, invalidate, events } = vi.hoisted(() => ({
    upsert: vi.fn(),
    autoEnable: vi.fn(),
    invalidate: vi.fn(),
    events: [] as string[]
}));

vi.mock('../../src/middlewares/cache.js', () => ({ invalidateCacheByPathPrefix: invalidate }));

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    return {
        ...actual,
        AccommodationExternalReputationModel: vi.fn().mockImplementation(function () {
            return {
                findPendingRuns: vi.fn().mockResolvedValue([ROW]),
                upsertReputation: upsert,
                updateRunStatus: vi.fn()
            };
        }),
        AccommodationModel: vi.fn().mockImplementation(function () {
            return { autoEnableExternalReputationIfUndecided: autoEnable };
        })
    };
});

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        getApifyRunStatus: vi.fn().mockResolvedValue({
            status: 'SUCCEEDED',
            defaultDatasetId: 'ds'
        }),
        getApifyDatasetItems: vi.fn().mockResolvedValue([]),
        getReputationAdapter: vi.fn().mockReturnValue({
            mapDatasetItems: () => ({
                rating: 4.5,
                reviewsCount: 10,
                deepLink: 'https://booking.com/hotel/x',
                snippets: null,
                attributionUrl: null
            })
        }),
        emptyReputationResult: vi.fn()
    };
});

vi.mock('../../src/utils/reputation-credentials.js', () => ({
    getReputationAdapterCredentials: vi.fn().mockReturnValue({ apifyToken: 't' })
}));

vi.mock('../../src/utils/logger.js', () => ({
    apiLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

const ROW = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    accommodationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    platform: 'BOOKING',
    listingId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    apifyRunId: 'run-1',
    apifyDatasetId: null,
    runStatus: 'pending' as const,
    runStartedAt: new Date('2026-06-20T10:00:00Z'),
    listingUrl: 'https://booking.com/hotel/x',
    showLink: true,
    showReviews: true,
    listingDeletedAt: null
};

import { pollApifyReputationRunsJob } from '../../src/cron/jobs/poll-apify-reputation-runs.job.js';

function ctx(): CronJobContext {
    return {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: new Date('2026-06-20T10:05:00Z'),
        runId: 'run-test',
        correlationId: '00000000-0000-4000-8000-00000000c0de',
        dryRun: false
    };
}

describe('poll-apify-reputation-runs public cache eviction', () => {
    beforeEach(() => {
        events.length = 0;
        upsert.mockReset().mockImplementation(async () => {
            events.push('reputation-written');
            return {};
        });
        invalidate.mockReset().mockImplementation(() => {
            events.push('evicted');
        });
    });

    it('evicts after the visibility write, not between the two writes', async () => {
        autoEnable.mockReset().mockImplementation(async () => {
            events.push('visibility-written');
            return { enabled: true };
        });

        await pollApifyReputationRunsJob.handler(ctx());

        expect(events).toEqual(['reputation-written', 'visibility-written', 'evicted']);
        expect(invalidate).toHaveBeenCalledWith({ pathPrefix: '/api/v1/public/accommodations' });
    });

    it('still evicts when the visibility write fails after the reputation committed', async () => {
        autoEnable.mockReset().mockRejectedValue(new Error('db down'));

        await pollApifyReputationRunsJob.handler(ctx());

        expect(events).toEqual(['reputation-written', 'evicted']);
    });

    it('does not evict when the reputation write itself fails', async () => {
        upsert.mockReset().mockRejectedValue(new Error('write failed'));
        autoEnable.mockReset();

        await pollApifyReputationRunsJob.handler(ctx());

        expect(invalidate).not.toHaveBeenCalled();
    });
});
