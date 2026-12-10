import { eq, newsletterCampaignDeliveries } from '@repo/db';
import { expect, it, vi } from 'vitest';
import type { NewsletterQueue } from '../../../src/services/newsletter/newsletter-delivery.service.js';
import { NewsletterDeliveryService } from '../../../src/services/newsletter/newsletter-delivery.service.js';
import * as finalization from '../../../src/services/newsletter/schedule/run-finalize.js';
import { executeTick } from '../../../src/services/newsletter/schedule/schedule-tick.service.js';
import { getServiceTestDb } from './helpers.js';
import {
    audience,
    latch,
    saved,
    scheduleFixture,
    slotAt,
    tickDeps
} from './newsletter-schedule-run.fixtures.js';

/** Cover the commit/queue crash window with real reservations and the real job builder. */
export function registerRecoveryHandoffCases({
    creatorId,
    getItemIds
}: {
    readonly creatorId: string;
    readonly getItemIds: () => readonly string[];
}) {
    registerConcurrentRecoveryCase({ creatorId });

    it('recovers the original reservations after the tick returns from a queue error', async () => {
        const { schedule } = await scheduleFixture({ creatorId, patch: { maxEditions: 1 } });
        await audience({ es: 2 });
        const owner = tickDeps();
        owner.enqueueBatches.mockRejectedValueOnce(new Error('Queue unavailable'));
        const queue = { addBulk: vi.fn<NewsletterQueue['addBulk']>().mockResolvedValue([]) };
        const deliveryService = new NewsletterDeliveryService({}, { queue });
        const recovery = tickDeps();
        const recover = () =>
            executeTick({
                now: new Date(+slotAt + 16 * 60_000),
                tickRunId: crypto.randomUUID(),
                deps: { ...recovery.deps, deliveryService }
            });

        const initial = await executeTick({
            now: slotAt,
            tickRunId: crypto.randomUUID(),
            deps: owner.deps
        });
        const before = await saved({ scheduleId: schedule.id });
        const campaignId = before.campaigns[0]?.id;
        if (!campaignId) throw new Error('Expected a reserved campaign');
        const readDeliveries = () =>
            getServiceTestDb()
                .select({
                    id: newsletterCampaignDeliveries.id,
                    status: newsletterCampaignDeliveries.status
                })
                .from(newsletterCampaignDeliveries)
                .where(eq(newsletterCampaignDeliveries.campaignId, campaignId))
                .orderBy(newsletterCampaignDeliveries.id);
        const pending = await readDeliveries();
        const recovered = await recover();
        const repeated = await recover();

        expect(initial).toMatchObject({ claimed: 1, failed: 1 });
        expect(before.runs).toMatchObject([{ status: 'generated', finishedAt: null }]);
        expect(pending).toMatchObject([{ status: 'pending' }, { status: 'pending' }]);
        expect(await readDeliveries()).toEqual(pending);
        expect(recovered).toMatchObject({ claimed: 0, failed: 0 });
        expect(repeated).toMatchObject({ claimed: 0, failed: 0 });
        expect(recovery.enqueueBatches).not.toHaveBeenCalled();
        expect(queue.addBulk).toHaveBeenCalledOnce();
        expect(queue.addBulk).toHaveBeenCalledWith([
            expect.objectContaining({
                opts: expect.objectContaining({ jobId: `campaign-${campaignId}-batch-0` }),
                data: { campaignId, deliveryIds: pending.map(({ id }) => id) }
            })
        ]);
        expect(await saved({ scheduleId: schedule.id })).toMatchObject({
            schedule: { editionsSent: 1, state: 'ended' },
            campaigns: [{ id: campaignId, status: 'sending' }],
            runs: [{ status: 'sent' }]
        });
    });

    const locales = ['es', 'pt'] as const;
    it.each([
        undefined,
        'roles'
    ] as const)('retains the acknowledged ES history when a restart leaves the PT draft unstarted (%s)', async (segmentBy) => {
        const { schedule } = await scheduleFixture({
            creatorId,
            locales,
            dynamic: true,
            segmentBy,
            patch: { maxEditions: 1 }
        });
        const ids = getItemIds();
        await audience({ es: 1, pt: 1 });
        const owner = tickDeps({ ids });
        const recovery = tickDeps();
        const now = new Date(+slotAt + 16 * 60_000);
        const recover = () =>
            executeTick({ now, tickRunId: crypto.randomUUID(), deps: recovery.deps });

        // Let ES dispatch normally, then stop before PT can persist anything or the run finalizes.
        const interrupted = vi.spyOn(finalization, 'finalizeRun').mockResolvedValueOnce({
            status: 'lost'
        });
        try {
            await executeTick({
                now: slotAt,
                tickRunId: crypto.randomUUID(),
                deps: {
                    ...owner.deps,
                    createCampaignService: (input) => {
                        const service = owner.deps.createCampaignService(input);
                        const send = service.send.bind(service);
                        vi.spyOn(service, 'send').mockImplementation(async (...args) => {
                            const state = await saved({ scheduleId: schedule.id });
                            if (
                                state.campaigns.find(({ id }) => id === args[1].id)
                                    ?.localeFilter === 'pt'
                            ) {
                                throw new Error('Interrupted before PT dispatch');
                            }
                            return send(...args);
                        });
                        return service;
                    }
                }
            });
            expect(interrupted).toHaveBeenCalledOnce();
        } finally {
            interrupted.mockRestore();
        }
        const before = await saved({ scheduleId: schedule.id });
        expect(before).toMatchObject({
            runs: [{ status: 'generated', sentAt: null }],
            campaigns: [
                { localeFilter: 'es', status: 'sending', enqueuedAt: slotAt },
                { localeFilter: 'pt', status: 'draft', enqueuedAt: null }
            ],
            items: []
        });
        expect(owner.enqueueBatches).toHaveBeenCalledOnce();

        const result = await recover();
        const repeated = await recover();
        const after = await saved({ scheduleId: schedule.id });

        expect(result).toMatchObject({ claimed: 0, failed: 1 });
        expect(repeated).toMatchObject({ claimed: 0, failed: 0 });
        expect(recovery.enqueueBatches).not.toHaveBeenCalled();
        expect(after).toMatchObject({
            schedule: segmentBy ? { editionsSent: 1, state: 'ended' } : { editionsSent: 0 },
            runs: [{ status: 'failed', statusReason: 'stale_claim', sentAt: now }],
            campaigns: [
                { localeFilter: 'es', status: 'sending', enqueuedAt: slotAt },
                { localeFilter: 'pt', status: 'cancelled', enqueuedAt: null }
            ]
        });
        expect(after.items.map(({ entityId }) => entityId)).toEqual(ids);
    });

    it.each(locales)('recovers a %s dispatch after cancelling the empty locale', async (locale) => {
        const { schedule } = await scheduleFixture({
            creatorId,
            locales,
            dynamic: true,
            patch: { maxEditions: 1 }
        });
        const ids = getItemIds();
        await audience({ es: locale === 'es' ? 1 : 0, pt: locale === 'pt' ? 1 : 0 });
        const owner = tickDeps({ ids });
        const recovery = tickDeps();
        const otherLocale = locale === 'es' ? 'pt' : 'es';

        // Simulate the owner exiting after the locale loop but before its final write.
        const interrupted = vi.spyOn(finalization, 'finalizeRun').mockResolvedValueOnce({
            status: 'lost'
        });
        try {
            await executeTick({ now: slotAt, tickRunId: crypto.randomUUID(), deps: owner.deps });
            expect(interrupted).toHaveBeenCalledOnce();
        } finally {
            interrupted.mockRestore();
        }
        const before = await saved({ scheduleId: schedule.id });
        expect(before.runs).toMatchObject([{ status: 'generated' }]);
        expect(before.campaigns.find(({ localeFilter }) => localeFilter === locale)).toMatchObject({
            enqueuedAt: slotAt
        });
        const cancelled = before.campaigns.find(({ localeFilter }) => localeFilter === otherLocale);
        expect(cancelled).toMatchObject({ status: 'cancelled', totalRecipients: null });
        expect(before.items).toEqual([]);
        expect(owner.enqueueBatches).toHaveBeenCalledOnce();

        const result = await executeTick({
            now: new Date(+slotAt + 16 * 60_000),
            tickRunId: crypto.randomUUID(),
            deps: recovery.deps
        });

        expect(result).toMatchObject({ claimed: 0, failed: 0 });
        expect(recovery.enqueueBatches).not.toHaveBeenCalled();
        const after = await saved({ scheduleId: schedule.id });
        expect(after).toMatchObject({
            schedule: { editionsSent: 1, state: 'ended' },
            runs: [{ status: 'sent' }]
        });
        expect(after.items.map(({ entityId }) => entityId)).toEqual(ids);
    });
}

function registerConcurrentRecoveryCase({ creatorId }: { readonly creatorId: string }) {
    it('recovers reservations left by a crash before any delivery reaches the queue', async () => {
        const { schedule } = await scheduleFixture({ creatorId, patch: { maxEditions: 1 } });
        await audience({ es: 2 });
        const owner = tickDeps();
        const entered = latch();
        const release = latch();
        const jobs = new Map<string, Parameters<NewsletterQueue['addBulk']>[0][number]['data']>();
        const addBulk: NewsletterQueue['addBulk'] = vi.fn(async (batch) => {
            for (const job of batch) {
                const jobId = job.opts?.jobId;
                if (typeof jobId !== 'string') throw new Error('Missing stable job ID');
                if (!jobs.has(jobId)) jobs.set(jobId, job.data);
            }
            return [];
        });
        const deliveryService = new NewsletterDeliveryService({}, { queue: { addBulk } });
        owner.enqueueBatches.mockImplementationOnce(async () => {
            entered.resolve();
            await release.promise;
            throw new Error('Original process never submitted the jobs');
        });
        const running = executeTick({
            now: slotAt,
            tickRunId: crypto.randomUUID(),
            deps: owner.deps
        });
        try {
            await Promise.race([
                entered.promise,
                running.then(() => {
                    throw new Error('No reservation committed');
                })
            ]);
            const before = await saved({ scheduleId: schedule.id });
            expect(before).toMatchObject({
                schedule: { editionsSent: 0 },
                runs: [{ status: 'generated' }],
                campaigns: [{ status: 'sending', enqueuedAt: null }]
            });
            const campaignId = before.campaigns[0]?.id;
            if (!campaignId) throw new Error('Expected a reserved campaign');
            const pending = await getServiceTestDb()
                .select()
                .from(newsletterCampaignDeliveries)
                .where(eq(newsletterCampaignDeliveries.campaignId, campaignId));
            expect(pending).toMatchObject([{ status: 'pending' }, { status: 'pending' }]);
            expect(jobs.size).toBe(0);

            const now = new Date(+slotAt + 3_600_000);
            const outage = tickDeps();
            outage.enqueueBatches.mockRejectedValueOnce(new Error('Queue unavailable'));
            expect(
                await executeTick({ now, deps: outage.deps, tickRunId: crypto.randomUUID() })
            ).toMatchObject({ failed: 1, claimed: 0 });
            expect(await saved({ scheduleId: schedule.id })).toMatchObject({
                schedule: { editionsSent: 0, state: 'active' },
                runs: [{ status: 'generated' }]
            });
            const recover = () =>
                executeTick({
                    now,
                    deps: { ...owner.deps, deliveryService },
                    tickRunId: crypto.randomUUID()
                });
            const results = await Promise.all([recover(), recover()]);

            expect(results.map(({ failed, claimed }) => ({ failed, claimed }))).toEqual([
                { failed: 0, claimed: 0 },
                { failed: 0, claimed: 0 }
            ]);
            expect([...jobs]).toEqual([
                [
                    `campaign-${campaignId}-batch-0`,
                    {
                        campaignId,
                        deliveryIds: pending.map(({ id }) => id).sort()
                    }
                ]
            ]);
            expect(await saved({ scheduleId: schedule.id })).toMatchObject({
                schedule: { editionsSent: 1, state: 'ended' },
                campaigns: [{ enqueuedAt: now }],
                runs: [{ status: 'sent' }]
            });
        } finally {
            release.resolve();
            await running;
        }
    });
}
