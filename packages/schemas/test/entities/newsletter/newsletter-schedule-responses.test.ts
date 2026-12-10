import { expect, it } from 'vitest';
import {
    CreateNewsletterCampaignSchema,
    NewsletterCampaignResponseSchema,
    NewsletterScheduleCalendarItemSchema,
    NewsletterScheduleCalendarQuerySchema,
    NewsletterScheduleConfigSchema,
    NewsletterScheduleRunHistorySchema,
    NewsletterScheduleRunItemSchema,
    NewsletterScheduleRunSchema,
    NewsletterScheduleSimulationResponseSchema,
    UpdateNewsletterCampaignSchema
} from '../../../src/entities/newsletter/index.js';

const id = '1746c7eb-7db5-4487-b076-cb3a33c3be11';
const now = '2027-01-04T12:00:00.000Z';
const report = {
    blocks: [
        {
            blockKey: 'k-aaaa1111',
            candidates: [id],
            dropped: [],
            repeatsUsed: 0,
            belowMin: false,
            action: 'send'
        }
    ]
};

it.each([
    { softCapDays: 7 },
    { softCapDays: 0, weeklyCap: 2 },
    { softCapDays: 7, weeklyCap: 2 }
])('preserves compatible schedule configuration %j', (payload) => {
    expect(NewsletterScheduleConfigSchema.parse(payload)).toEqual(payload);
});

it.each([
    { softCapDays: -1 },
    { softCapDays: 7, weeklyCap: 0 }
])('rejects invalid schedule configuration %j', (payload) => {
    expect(NewsletterScheduleConfigSchema.safeParse(payload).success).toBe(false);
});

it('parses simulation output with a partial locale count and a shared report', () => {
    const payload = {
        versionNumber: 2,
        perLocale: [
            {
                locale: 'es',
                subject: 'Offers',
                html: '<p>Offers</p>',
                itemsByBlock: { 'k-aaaa1111': [id] }
            }
        ],
        report,
        warnings: ['locale_without_body'],
        simulationId: '00000000-0000-4000-8000-000000000001',
        wouldSkip: { reason: 'below_min' },
        nextSlotHasSkipNextRun: true,
        excludedByMissingLocale: { total: 3, byLocale: { en: 3 } }
    };

    expect(NewsletterScheduleSimulationResponseSchema.parse(payload)).toEqual(payload);
    expect(
        NewsletterScheduleSimulationResponseSchema.safeParse({
            ...payload,
            excludedByMissingLocale: { total: 1, byLocale: { fr: 1 } }
        }).success
    ).toBe(false);
    expect(
        NewsletterScheduleSimulationResponseSchema.safeParse({
            ...payload,
            excludedByMissingLocale: { total: 1, byLocale: { en: -1 } }
        }).success
    ).toBe(false);
});

const run = {
    id,
    scheduleId: id,
    versionId: id,
    slotAt: now,
    status: 'claimed',
    statusReason: null,
    isLate: false,
    claimToken: id,
    claimedAt: now,
    generatedAt: null,
    reviewDeadlineAt: null,
    reminderSentAt: null,
    approvedAt: null,
    approvedBy: null,
    sentAt: null,
    finishedAt: null,
    report: {},
    warnings: [],
    createdAt: now,
    updatedAt: now
};

it('carries the historical version number without widening the persisted run schema', () => {
    const payload = { ...run, versionNumber: 4 };
    expect(NewsletterScheduleRunHistorySchema.parse(payload)).toEqual(payload);
    expect(NewsletterScheduleRunHistorySchema.safeParse(run).success).toBe(false);
    expect(NewsletterScheduleRunSchema.parse(payload)).not.toHaveProperty('versionNumber');
});

it.each([
    { error: 'Generation failed' },
    { ...report, error: 'Generation failed' }
])('preserves the sanitized failed-run report %j', (failedReport) => {
    const parsed = NewsletterScheduleRunSchema.parse({
        ...run,
        status: 'failed',
        report: failedReport
    });

    expect(parsed.report).toEqual(failedReport);
});

it('rejects an untyped error even if the report includes blocks', () => {
    const result = NewsletterScheduleRunSchema.safeParse({
        ...run,
        status: 'failed',
        report: { ...report, error: { message: 'Generation failed' } }
    });

    expect(result.success).toBe(false);
});

it('accepts initial empty and resolved reports but rejects malformed run history', () => {
    const item = {
        id,
        runId: id,
        blockKey: 'k-aaaa1111',
        entityType: 'ACCOMMODATION',
        entityId: id,
        position: 0,
        isRepeat: false,
        createdAt: now
    };

    expect(NewsletterScheduleRunSchema.parse(run)).toEqual(run);
    expect(NewsletterScheduleRunSchema.parse({ ...run, report }).report).toEqual(report);
    expect(
        NewsletterScheduleRunSchema.safeParse({ ...run, report: { blocks: ['bad'] } }).success
    ).toBe(false);
    expect(NewsletterScheduleRunItemSchema.parse(item)).toEqual(item);
    expect(
        NewsletterScheduleRunItemSchema.safeParse({ ...item, entityType: 'invalid' }).success
    ).toBe(false);
});

it('enforces the auto-mode calendar contract and count bounds', () => {
    const slot = {
        slotAt: now,
        localDate: '2027-01-04',
        skipped: true,
        afterEnd: false,
        draftAt: null
    };

    expect(NewsletterScheduleCalendarItemSchema.parse(slot)).toEqual(slot);
    expect(NewsletterScheduleCalendarItemSchema.safeParse({ ...slot, draftAt: now }).success).toBe(
        false
    );
    expect(NewsletterScheduleCalendarQuerySchema.parse({})).toEqual({ count: 10 });
    expect(NewsletterScheduleCalendarQuerySchema.parse({ count: '52' })).toEqual({ count: 52 });
    expect(NewsletterScheduleCalendarQuerySchema.safeParse({ count: '53' }).success).toBe(false);
});

it('exposes campaign provenance on reads only and preserves manual campaigns', () => {
    const campaign = {
        id,
        title: 'Edition',
        subject: 'Offers',
        bodyJson: { type: 'doc', content: [] },
        status: 'draft',
        localeFilter: 'es',
        contentType: null,
        totalRecipients: null,
        totalSoftcapped: 0,
        sentAt: null,
        scheduledFor: null,
        createdBy: id,
        createdAt: now,
        updatedAt: now,
        deletedAt: null
    };

    expect(NewsletterCampaignResponseSchema.parse(campaign)).toEqual(campaign);
    expect(
        NewsletterCampaignResponseSchema.parse({ ...campaign, scheduleId: null, runId: null })
    ).toMatchObject({ scheduleId: null, runId: null });
    expect(
        NewsletterCampaignResponseSchema.parse({ ...campaign, scheduleId: id, runId: id })
    ).toMatchObject({ scheduleId: id, runId: id });
    expect(
        NewsletterCampaignResponseSchema.safeParse({ ...campaign, runId: 'invalid' }).success
    ).toBe(false);
    expect(CreateNewsletterCampaignSchema.shape).not.toHaveProperty('scheduleId');
    expect(UpdateNewsletterCampaignSchema).not.toBeUndefined();
    const update = UpdateNewsletterCampaignSchema.safeParse({
        subject: 'Updated',
        scheduleId: id,
        runId: id
    });
    expect(update.success ? update.data : {}).not.toHaveProperty('runId');
    expect(update.success ? update.data : {}).not.toHaveProperty('scheduleId');
});
