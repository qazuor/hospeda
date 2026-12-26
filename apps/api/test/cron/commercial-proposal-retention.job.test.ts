/**
 * The commercial proposal retention cron (HOS-3323).
 *
 * It only calls `CommercialProposalService.eraseOverdue` and reports the
 * counts; it never sends email and writes no audit entry. A partial failure
 * reports `success: false` with the error count; a dry run writes nothing.
 *
 * @module test/cron/commercial-proposal-retention
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockEraseOverdue } = vi.hoisted(() => ({
    mockEraseOverdue: vi.fn()
}));

vi.mock('../../src/routes/commercial-proposals/_singletons.js', () => ({
    getCommercialProposalService: () => ({ eraseOverdue: mockEraseOverdue })
}));

vi.mock('../../src/utils/clock.js', () => ({
    getClock: () => ({ clock: { now: () => new Date('2026-12-26T00:00:00.000Z') } })
}));

const { commercialProposalRetentionJob } = await import(
    '../../src/cron/jobs/commercial-proposal-retention.job.js'
);

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
const runCtx = (dryRun = false) =>
    ({ logger, startedAt: new Date(), dryRun }) as unknown as Parameters<
        typeof commercialProposalRetentionJob.handler
    >[0];

beforeEach(() => {
    vi.clearAllMocks();
});

describe('commercial-proposal-retention', () => {
    it('erases and reports the counts on success', async () => {
        mockEraseOverdue.mockResolvedValue({ candidates: 5, erased: 3, errors: 0 });

        const result = await commercialProposalRetentionJob.handler(runCtx());

        expect(result.success).toBe(true);
        expect(result.processed).toBe(3);
        expect(mockEraseOverdue).toHaveBeenCalledWith({
            now: new Date('2026-12-26T00:00:00.000Z'),
            dryRun: false
        });
    });

    it('reports success false with the error count when some proposals fail', async () => {
        mockEraseOverdue.mockResolvedValue({ candidates: 5, erased: 3, errors: 2 });

        const result = await commercialProposalRetentionJob.handler(runCtx());

        expect(result.success).toBe(false);
        expect(result.errors).toBe(2);
        expect(result.processed).toBe(3);
    });

    it('counts candidates and writes nothing on a dry run', async () => {
        mockEraseOverdue.mockResolvedValue({ candidates: 5, erased: 0, errors: 0 });

        const result = await commercialProposalRetentionJob.handler(runCtx(true));

        expect(result.success).toBe(true);
        expect(result.processed).toBe(0);
        expect(mockEraseOverdue).toHaveBeenCalledWith({
            now: new Date('2026-12-26T00:00:00.000Z'),
            dryRun: true
        });
    });

    it('reports a failure instead of throwing', async () => {
        mockEraseOverdue.mockRejectedValue(new Error('db down'));

        const result = await commercialProposalRetentionJob.handler(runCtx());

        expect(result.success).toBe(false);
        expect(result.errors).toBe(1);
    });
});
