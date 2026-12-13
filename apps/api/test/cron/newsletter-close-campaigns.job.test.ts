import { expect, it, vi } from 'vitest';
import { newsletterCloseCampaignsJob } from '../../src/cron/jobs/newsletter-close-campaigns.job.js';

const mocks = vi.hoisted(() => ({
    closeSentCampaigns: vi.fn().mockResolvedValue({ data: 2 }),
    createDynamicSource: vi.fn()
}));

vi.mock('@repo/service-core', () => ({
    NewsletterCampaignService: class {
        closeSentCampaigns = mocks.closeSentCampaigns;
    }
}));
vi.mock('../../src/services/newsletter/dynamic-source-factory', () => ({
    createNewsletterDynamicSource: mocks.createDynamicSource
}));
vi.mock('../../src/utils/notification-helper.js', () => ({ sendNotification: vi.fn() }));

it('closes campaigns without constructing a content source', async () => {
    const result = await newsletterCloseCampaignsJob.handler({
        dryRun: false,
        startedAt: new Date(),
        runId: 'close-run',
        correlationId: 'close-correlation',
        logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }
    });

    expect(result).toMatchObject({ success: true, processed: 2, errors: 0 });
    expect(mocks.closeSentCampaigns).toHaveBeenCalledOnce();
    expect(mocks.createDynamicSource).not.toHaveBeenCalled();
});
