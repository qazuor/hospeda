import { InMemoryImageProvider } from '@repo/media/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let provider: InMemoryImageProvider | null = new InMemoryImageProvider();
const venueBatch = vi.fn();
const experienceBatch = vi.fn();
const markProviderDeleted = vi.fn();

const model = (listCleanupBatch: typeof venueBatch) => ({
    listCleanupBatch,
    recordCleanupAttempt: async () => undefined,
    markProviderDeleted,
    queueStaleReservations: async () => []
});

vi.mock('../../src/services/media.js', () => ({ getMediaProvider: () => provider }));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    venueVideoAssetModel: model(venueBatch),
    experienceVideoAssetModel: model(experienceBatch)
}));

const { listingVideoCleanupJob } = await import('../../src/cron/jobs/listing-video-cleanup.job');

const context = (dryRun: boolean) => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    startedAt: new Date('2026-12-15T10:25:00Z'),
    runId: 'run',
    correlationId: 'corr',
    dryRun
});

const queued = (id: string, providerPublicId: string) => ({
    id,
    listingId: '33333333-3333-4333-8333-333333333333',
    providerPublicId,
    processingState: 'READY',
    createdAt: new Date(0),
    uploadEndedAt: null,
    deletedAt: new Date(0),
    providerDeletionPendingAt: new Date(0)
});

beforeEach(() => {
    provider = new InMemoryImageProvider();
    venueBatch.mockReset().mockResolvedValue([]);
    experienceBatch.mockReset().mockResolvedValue([]);
    markProviderDeleted.mockReset();
});

describe('listing-video-cleanup job (HOS-3066)', () => {
    it('runs hourly under its manifest name, apart from the accommodation job', () => {
        expect(listingVideoCleanupJob).toMatchObject({
            name: 'listing-video-cleanup',
            schedule: '25 * * * *',
            enabled: true
        });
    });

    it('dry run touches nothing', async () => {
        const result = await listingVideoCleanupJob.handler(context(true));
        expect(result.processed).toBe(0);
        expect(venueBatch).not.toHaveBeenCalled();
        expect(experienceBatch).not.toHaveBeenCalled();
    });

    it('removes the queued assets of BOTH verticals and records each acknowledgement', async () => {
        const venue = await provider?.upload({
            file: Buffer.from('v'),
            folder: 'hospeda/venue',
            publicId: 'video/v1',
            resourceType: 'video'
        });
        const experience = await provider?.upload({
            file: Buffer.from('e'),
            folder: 'hospeda/experience',
            publicId: 'video/e1',
            resourceType: 'video'
        });
        venueBatch.mockResolvedValue([queued('venue-row', String(venue?.publicId))]);
        experienceBatch.mockResolvedValue([queued('exp-row', String(experience?.publicId))]);

        const result = await listingVideoCleanupJob.handler(context(false));

        expect(result).toMatchObject({ success: true, processed: 2, errors: 0 });
        expect(markProviderDeleted).toHaveBeenCalledWith({ id: 'venue-row' });
        expect(markProviderDeleted).toHaveBeenCalledWith({ id: 'exp-row' });
        expect(provider?.size).toBe(0);
    });

    it('a vertical that throws is reported and does not stop the other one', async () => {
        venueBatch.mockRejectedValue(new Error('db down'));
        const experience = await provider?.upload({
            file: Buffer.from('e'),
            folder: 'hospeda/experience',
            publicId: 'video/e2',
            resourceType: 'video'
        });
        experienceBatch.mockResolvedValue([queued('exp-row', String(experience?.publicId))]);

        const result = await listingVideoCleanupJob.handler(context(false));

        expect(result).toMatchObject({ success: false, errors: 1, processed: 1 });
        expect(markProviderDeleted).toHaveBeenCalledWith({ id: 'exp-row' });
    });

    it('skips cleanly when the media provider is not configured', async () => {
        provider = null;
        const result = await listingVideoCleanupJob.handler(context(false));
        expect(result).toMatchObject({ success: true, processed: 0 });
    });
});
