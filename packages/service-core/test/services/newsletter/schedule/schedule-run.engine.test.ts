import type { SelectNewsletterSchedule } from '@repo/db';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveCampaignContentWithReport } from '../../../../src/services/newsletter/dynamic/campaign-content.js';
import type { NewsletterCampaignService } from '../../../../src/services/newsletter/newsletter-campaign.service.js';
import { loadBlockHistory } from '../../../../src/services/newsletter/schedule/dedup-history.js';
import {
    finalizeRun,
    sentEditionPatch
} from '../../../../src/services/newsletter/schedule/run-finalize.js';
import {
    executeRun,
    resolveRun
} from '../../../../src/services/newsletter/schedule/schedule-run.engine.js';
import {
    cancelEmptyDraft,
    commitRun,
    readSentSnapshot,
    transitionRun
} from '../../../../src/services/newsletter/schedule/schedule-run.repository.js';
import { block, ids, now, runFixture } from './run.fixtures.js';

vi.mock('../../../../src/services/newsletter/schedule/schedule-run.repository.js', () => ({
    commitRun: vi.fn(),
    cancelEmptyDraft: vi.fn(),
    readSentSnapshot: vi.fn(),
    transitionRun: vi.fn()
}));
vi.mock('../../../../src/services/newsletter/schedule/dedup-history.js', () => ({
    loadBlockHistory: vi.fn()
}));
vi.mock('../../../../src/services/newsletter/schedule/run-finalize.js', async (original) => ({
    ...(await original<
        typeof import('../../../../src/services/newsletter/schedule/run-finalize.js')
    >()),
    finalizeRun: vi.fn()
}));

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(loadBlockHistory).mockResolvedValue([]);
    vi.mocked(commitRun).mockImplementation(async ({ plan }) => ({
        status: 'generated',
        drafts: plan.campaigns.map((campaign) => ({ id: campaign.locale, campaign }))
    }));
    vi.mocked(transitionRun).mockResolvedValue(true);
    vi.mocked(cancelEmptyDraft).mockResolvedValue(true);
});

describe('resolveRun', () => {
    it('materializes immutable config and reports missing enabled locale without writing', async () => {
        const { input } = runFixture();
        const plan = await resolveRun({ ...input, bodies: input.bodies.slice(0, 1) });
        expect(plan.warnings).toEqual(['locale_without_body:pt']);
        expect(plan.campaigns).toHaveLength(1);
        expect(plan.campaigns[0]).toMatchObject({
            locale: 'es',
            segmentKey: '',
            publicName: 'Public es',
            title: 'Digest · 2026-12-07',
            bodyJson: {
                content: [{ attrs: { blockKey: block.blockKey, config: JSON.stringify(block) } }]
            }
        });
        expect(commitRun).not.toHaveBeenCalled();
    });

    it('shares ordered ids and cards from a single resolution across locales', async () => {
        const { input, port } = runFixture();
        const { campaigns } = await resolveRun(input);
        expect(campaigns.map(({ itemsByBlock }) => itemsByBlock[0]?.itemIds)).toEqual([ids, ids]);
        expect(port.loadCards).toHaveBeenCalledExactlyOnceWith({
            ids,
            locales: ['es', 'pt'],
            entityType: 'ACCOMMODATION',
            now
        });
    });

    it('does not plan campaigns below the configured minimum', async () => {
        const { input, available } = runFixture();
        available.delete(ids[0] ?? '');
        expect(await resolveRun(input)).toMatchObject({
            decision: 'skip_run',
            statusReason: 'below_min',
            campaigns: []
        });
    });

    it('rejects mismatched and nested block references', async () => {
        const { input } = runFixture();
        for (const content of [[], [{ type: 'paragraph', content: [{ type: 'dynamicBlock' }] }]]) {
            await expect(
                resolveRun({
                    ...input,
                    bodies: [
                        {
                            locale: 'es',
                            subject: 'es',
                            publicName: 'Public es',
                            bodyJson: { type: 'doc', content }
                        }
                    ]
                })
            ).rejects.toThrow(/block/i);
        }
    });
});

describe('executeRun', () => {
    it('records the replacement actually dispatched and passes it to the next locale', async () => {
        const { input, available } = runFixture();
        const version = { ...input.version, blocks: [{ ...block, count: 2, minItems: 2 }] };
        const send = vi.fn<NewsletterCampaignService['send']>(async (_actor, selection) => {
            available.delete(ids[0] ?? '');
            const committed: Awaited<ReturnType<typeof commitRun>> | undefined =
                await vi.mocked(commitRun).mock.results[0]?.value;
            const draft =
                committed?.status === 'generated'
                    ? committed.drafts.find(({ id }) => id === selection.id)
                    : undefined;
            const { content, report } = await resolveCampaignContentWithReport({
                ...selection,
                doc: draft?.campaign.bodyJson,
                now,
                port: input.port
            });
            vi.mocked(readSentSnapshot).mockResolvedValueOnce(content);
            return { data: { enqueued: 1, softcapped: 0, resolutionReport: report } };
        });
        vi.mocked(finalizeRun).mockResolvedValue({ status: 'sent' });

        const result = await executeRun({
            ...input,
            version,
            runId: 'run',
            createCampaignService: () => ({ send })
        });

        expect(result.status).toBe('sent');
        expect(send.mock.calls[0]?.[0].permissions).toEqual(['newsletter.campaign.send']);
        expect(send.mock.calls[0]?.[1].previewSelection?.[0]?.itemIds).toEqual(ids.slice(0, 2));
        expect(send.mock.calls[1]?.[1].previewSelection?.[0]?.itemIds).toEqual(ids.slice(1));
        expect(
            vi.mocked(finalizeRun).mock.calls[0]?.[0].items?.map(({ entityId }) => entityId)
        ).toEqual(ids.slice(1));
    });

    it('does not send when commit loses the claim', async () => {
        const { input } = runFixture();
        vi.mocked(commitRun).mockResolvedValue({ status: 'lost' });
        const createCampaignService = vi.fn();
        expect(await executeRun({ ...input, runId: 'run', createCampaignService })).toEqual({
            status: 'lost'
        });
        expect(createCampaignService).not.toHaveBeenCalled();
        expect(transitionRun).not.toHaveBeenCalled();
    });

    it('cancels no-audience drafts and finalizes with no sent items', async () => {
        const { input } = runFixture();
        const send = vi
            .fn<NewsletterCampaignService['send']>()
            .mockResolvedValue({ data: { enqueued: 0, softcapped: 0 } });
        vi.mocked(finalizeRun).mockResolvedValue({ status: 'skipped_empty' });
        const result = await executeRun({
            ...input,
            runId: 'run',
            createCampaignService: () => ({ send })
        });
        expect(result.status).toBe('skipped_empty');
        expect(cancelEmptyDraft).toHaveBeenCalledTimes(2);
        expect(finalizeRun).toHaveBeenCalledWith(
            expect.objectContaining({
                items: undefined,
                warnings: ['no_eligible_subscribers:es', 'no_eligible_subscribers:pt']
            })
        );
    });

    it('hands dispatch failures to reconciliation without retrying or dispatching the next locale', async () => {
        const { input } = runFixture();
        const send = vi
            .fn<NewsletterCampaignService['send']>()
            .mockRejectedValue(new Error('PRIVATE SQL'));
        vi.mocked(finalizeRun).mockResolvedValue({ status: 'failed' });
        expect(
            await executeRun({ ...input, runId: 'run', createCampaignService: () => ({ send }) })
        ).toEqual({ status: 'failed' });
        expect(send).toHaveBeenCalledOnce();
        expect(finalizeRun).toHaveBeenCalledWith(
            expect.objectContaining({
                failure: expect.objectContaining({ draftIds: ['es', 'pt'] })
            })
        );
    });

    it.each([
        { maxEditions: 1, endsAt: null, reason: 'max_editions' },
        { maxEditions: null, endsAt: now, reason: 'ends_at' }
    ])('ends once at $reason', ({ maxEditions, endsAt, reason }) => {
        const schedule = {
            state: 'active',
            editionsSent: 0,
            maxEditions,
            endsAt
        } as SelectNewsletterSchedule;
        expect(sentEditionPatch({ schedule, now, slotAt: now })).toMatchObject({
            editionsSent: 1,
            state: 'ended',
            endedReason: reason,
            nextSlotAt: null,
            nextActionAt: null
        });
    });
});
