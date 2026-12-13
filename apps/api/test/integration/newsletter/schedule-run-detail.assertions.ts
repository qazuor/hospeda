import { WHATS_NEW_SCHEDULE_ID } from '@repo/db';
import { renderNewsletterEmail } from '@repo/notifications';
import { NewsletterScheduleRunDetailSchema, PermissionEnum, RoleEnum } from '@repo/schemas';
import type { DynamicSourcePort, NewsletterDeliveryService } from '@repo/service-core';
import { NewsletterScheduleAdminService } from '@repo/service-core';
import { expect } from 'vitest';

/** Check the complete mixed-outcome run detail against the stored campaigns. */
export async function expectSegmentedRunDetail({
    actor,
    port,
    worker,
    runId,
    campaigns
}: Readonly<{
    actor: { id: string; email: string };
    port: DynamicSourcePort;
    worker: NewsletterDeliveryService;
    runId: string;
    campaigns: readonly Readonly<{
        id: string;
        localeFilter: string;
        segmentKey: string;
        status: string;
        enqueuedAt: Date | null;
    }>[];
}>): Promise<void> {
    const admin = new NewsletterScheduleAdminService(
        {},
        {
            port,
            renderNewsletterEmailFn: renderNewsletterEmail,
            renderTiptapEmailFn: () => '',
            deliveryService: worker,
            getActorEmail: async () => actor.email
        }
    );
    const detail = await admin.getRun(
        {
            id: actor.id,
            roles: [RoleEnum.ADMIN],
            permissions: [PermissionEnum.NEWSLETTER_SCHEDULE_VIEW]
        },
        { scheduleId: WHATS_NEW_SCHEDULE_ID, runId }
    );
    const parsed = NewsletterScheduleRunDetailSchema.parse(detail.data);

    expect(parsed.campaigns).toHaveLength(4);
    expect(parsed.campaigns).toEqual(
        expect.arrayContaining(
            campaigns.map(({ localeFilter, segmentKey, id, status }) => ({
                locale: localeFilter,
                segmentKey,
                campaignId: id,
                status
            }))
        )
    );
    expect(
        campaigns.find(({ id }) => id === parsed.campaignIdsByLocale.en)?.enqueuedAt
    ).toBeInstanceOf(Date);
}
