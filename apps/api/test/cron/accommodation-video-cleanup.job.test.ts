import { InMemoryImageProvider } from '@repo/media/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let provider: InMemoryImageProvider | null = new InMemoryImageProvider();
const batch = vi.fn();
const markProviderDeleted = vi.fn();
const queueStaleReservations = vi.fn();

vi.mock('../../src/services/media.js', () => ({ getMediaProvider: () => provider }));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    accommodationVideoAssetModel: {
        listCleanupBatch: batch,
        recordCleanupAttempt: async () => undefined,
        markProviderDeleted,
        queueStaleReservations
    }
}));

const { accommodationVideoCleanupJob } = await import(
    '../../src/cron/jobs/accommodation-video-cleanup.job'
);

const context = (dryRun: boolean) => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    startedAt: new Date('2026-12-06T10:15:00Z'),
    runId: 'run',
    correlationId: 'corr',
    dryRun
});

beforeEach(() => {
    provider = new InMemoryImageProvider();
    batch.mockReset();
    markProviderDeleted.mockReset();
    queueStaleReservations.mockReset();
});

describe('accommodation-video-cleanup job (HOS-2033)', () => {
    it('runs hourly under its manifest name', () => {
        expect(accommodationVideoCleanupJob).toMatchObject({
            name: 'accommodation-video-cleanup',
            schedule: '15 * * * *',
            enabled: true
        });
    });

    it('dry run touches nothing', async () => {
        const result = await accommodationVideoCleanupJob.handler(context(true));
        expect(result.processed).toBe(0);
        expect(batch).not.toHaveBeenCalled();
    });

    it('removes each queued asset at the provider and records the acknowledgement', async () => {
        const uploaded = await provider?.upload({
            file: Buffer.from('x'),
            folder: 'hospeda/a',
            publicId: 'video/t1',
            resourceType: 'video'
        });
        batch.mockResolvedValue([
            { id: 'row-1', providerPublicId: uploaded?.publicId, processingState: 'READY' }
        ]);

        const result = await accommodationVideoCleanupJob.handler(context(false));

        expect(result).toMatchObject({ success: true, processed: 1, errors: 0 });
        expect(markProviderDeleted).toHaveBeenCalledWith({ id: 'row-1' });
        expect(provider?.size).toBe(0);
    });

    it('reports a failure and leaves the row queued when the provider keeps failing', async () => {
        batch.mockResolvedValue([
            { id: 'row-1', providerPublicId: 'hospeda/a/video/t1', processingState: 'READY' }
        ]);
        vi.spyOn(provider as InMemoryImageProvider, 'delete').mockRejectedValue(new Error('503'));

        const result = await accommodationVideoCleanupJob.handler(context(false));

        expect(result).toMatchObject({ success: false, errors: 1 });
        expect(markProviderDeleted).not.toHaveBeenCalled();
    });
});
