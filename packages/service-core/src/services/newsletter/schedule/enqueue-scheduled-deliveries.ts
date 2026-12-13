import { NewsletterScheduleTickModel } from '@repo/db';
import type { INewsletterDeliveryService } from '../newsletter-campaign.service.js';

/** Submit existing reservations with identical batches for the original sender and stale recovery. */
export async function enqueueScheduledDeliveries({
    deliveryService,
    campaignId,
    deliveryIds,
    now
}: {
    readonly deliveryService: Pick<INewsletterDeliveryService, 'enqueueBatches'>;
    readonly campaignId: string;
    readonly deliveryIds: readonly string[];
    readonly now: Date;
}) {
    // Keep the partition stable across hosts and configuration changes during a rollout.
    const queued = await deliveryService.enqueueBatches({
        campaignId,
        deliveryIds: [...deliveryIds].sort(),
        batchSize: 100,
        stableJobIds: true
    });
    if (queued.error || !queued.data?.jobsEnqueued) {
        throw new Error('Queue did not acknowledge delivery jobs');
    }
    await new NewsletterScheduleTickModel().markEnqueued({ campaignId, now });
}
