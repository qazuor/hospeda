import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newsletterScheduleTickJob } from '../../src/cron/jobs/newsletter-schedule-tick.job.js';
import type { CronJobContext } from '../../src/cron/types.js';

const mocks = vi.hoisted(() => ({
    executeTick: vi.fn(),
    getDelivery: vi.fn(),
    campaignService: vi.fn(),
    source: vi.fn()
}));

vi.mock('@repo/service-core', () => ({
    executeTick: mocks.executeTick,
    NewsletterCampaignService: mocks.campaignService,
    DrizzleDynamicSource: mocks.source
}));
vi.mock('../../src/services/newsletter/delivery-factory.js', () => ({
    getNewsletterDeliveryService: mocks.getDelivery
}));

const counts = { processed: 4, claimed: 2, missed: 3, skipped: 1, failed: 0 };
const delivery = { enqueueBatches: vi.fn() };

function context({
    dryRun = false,
    signal,
    deadlineAt
}: {
    readonly dryRun?: boolean;
    readonly signal?: AbortSignal;
    readonly deadlineAt?: Date;
} = {}): CronJobContext {
    return {
        dryRun,
        signal,
        deadlineAt,
        startedAt: new Date(),
        runId: 'tick-run',
        correlationId: 'correlation',
        logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.getDelivery.mockReturnValue(delivery);
    mocks.executeTick.mockResolvedValue(counts);
});

describe('newsletter-schedule-tick job', () => {
    it('permits an explicit manual new cycle', () => {
        expect(newsletterScheduleTickJob.acceptsNewCycle).toBe(true);
    });

    it('passes the tick ID and real delivery dependency and maps counters', async () => {
        const ctx = context();

        const result = await newsletterScheduleTickJob.handler(ctx);

        expect(result).toMatchObject({ success: true, processed: 4, errors: 0, details: counts });
        expect(mocks.executeTick).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ now: expect.any(Date), tickRunId: ctx.runId })
        );
        const input = mocks.executeTick.mock.calls[0]?.[0];
        expect(input.deps.deliveryService).toBe(delivery);
        input.deps.createCampaignService({ port: input.deps.port, now: input.now });
        expect(mocks.campaignService).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                deliveryService: delivery,
                dynamicSourcePort: input.deps.port
            })
        );
    });

    it('classifies in dry-run without looking up delivery dependencies', async () => {
        const ctx = context({ dryRun: true });

        const result = await newsletterScheduleTickJob.handler(ctx);

        expect(result).toMatchObject({ success: true, details: { ...counts, dryRun: true } });
        expect(mocks.executeTick).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ dryRun: true })
        );
        expect(mocks.executeTick.mock.calls[0]?.[0]).not.toHaveProperty('deps');
        expect(mocks.getDelivery).not.toHaveBeenCalled();
    });

    it('fails visibly without delivery and does not claim anything', async () => {
        mocks.getDelivery.mockReturnValue(null);
        const ctx = context();

        const result = await newsletterScheduleTickJob.handler(ctx);

        expect(result).toMatchObject({ success: false, processed: 0, errors: 1 });
        expect(ctx.logger.error).toHaveBeenCalledOnce();
        expect(mocks.executeTick).not.toHaveBeenCalled();
    });

    it('propagates cancellation/deadline and reports a stopped tick', async () => {
        const controller = new AbortController();
        const ctx = context({ dryRun: true, signal: controller.signal });
        controller.abort();

        const aborted = await newsletterScheduleTickJob.handler(ctx);
        const expired = await newsletterScheduleTickJob.handler(
            context({ dryRun: true, deadlineAt: new Date(0) })
        );

        expect(mocks.executeTick.mock.calls.map(([tick]) => tick.shouldStop())).toEqual([
            true,
            true
        ]);
        expect([aborted, expired]).toEqual([
            expect.objectContaining({
                success: false,
                details: expect.objectContaining({ stopped: true })
            }),
            expect.objectContaining({
                success: false,
                details: expect.objectContaining({ stopped: true })
            })
        ]);
    });

    it('reports per-schedule failures and catches a failed sweep', async () => {
        mocks.executeTick
            .mockResolvedValueOnce({ ...counts, failed: 2 })
            .mockRejectedValueOnce(new Error('sweep failed'));
        const ctx = context({ dryRun: true });

        const partial = await newsletterScheduleTickJob.handler(ctx);
        const failed = await newsletterScheduleTickJob.handler(ctx);

        expect(partial).toMatchObject({ success: false, processed: 4, errors: 2 });
        expect(failed).toMatchObject({ success: false, processed: 0, errors: 1 });
        expect(ctx.logger.error).toHaveBeenCalledWith(expect.any(String), expect.any(Object), {
            capture: true
        });
    });
});
