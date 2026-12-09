import {
    eq,
    inArray,
    newsletterCampaignDeliveries,
    newsletterSubscribers,
    userRole
} from '@repo/db';
import {
    DynamicBlockConfigSchema,
    PermissionEnum,
    ResolvedNewsletterContentSchema,
    RoleEnum
} from '@repo/schemas';
import { createAdjustableClock } from '@repo/test-clock';
import { expect, it, vi } from 'vitest';
import { getLastAcknowledgedSlotAt } from '../../../src/services/newsletter/schedule/dedup-history.js';
import { NewsletterScheduleAdminService } from '../../../src/services/newsletter/schedule/newsletter-schedule-admin.service.js';
import { executeTick } from '../../../src/services/newsletter/schedule/schedule-tick.service.js';
import { simulateRun } from '../../../src/services/newsletter/schedule/simulate-run.js';
import { serviceLogger } from '../../../src/utils/service-logger.js';
import { getServiceTestDb } from './helpers';
import {
    audience,
    renderNewsletterEmailFn,
    renderTiptapEmailFn,
    saved,
    scheduleFixture,
    slotAt,
    tick
} from './newsletter-schedule-run.fixtures.js';

const newsBlock = DynamicBlockConfigSchema.parse({
    blockKey: 'news-block',
    entityType: 'WHATS_NEW',
    source: 'published_since_last_edition',
    count: 1,
    params: {},
    minItems: 1,
    ifBelowMin: 'skip_run',
    excludeRecentEditions: 3,
    fillWithRepeats: true
});
const week = 7 * 86_400_000;

/** Register cases in the serialized PostgreSQL tick suite, using its persisted creator and per-case cleanup. */
export function registerWhatsNewCases({ creatorId }: Readonly<{ creatorId: string }>) {
    it('test-sends exactly the selected pinned campaign among same-locale role segments', async () => {
        const db = getServiceTestDb();
        const [host] = await audience({ es: 2 });
        if (!host) throw new Error('Missing host subscriber');
        await db.insert(userRole).values({ userId: creatorId, role: RoleEnum.HOST });
        await db
            .update(newsletterSubscribers)
            .set({ userId: creatorId })
            .where(eq(newsletterSubscribers.id, host.id));
        const { schedule } = await scheduleFixture({
            creatorId,
            segmentBy: 'roles',
            blocks: [newsBlock]
        });
        const target = { scheduleId: schedule.id };
        const touristItem = crypto.randomUUID();
        const hostItem = crypto.randomUUID();
        const { input } = tick();
        const send = vi
            .fn<
                ConstructorParameters<
                    typeof NewsletterScheduleAdminService
                >[1]['deliveryService']['sendTestEmailFromContent']
            >()
            .mockResolvedValue({ data: { sentTo: 'actor@example.test' } });
        const service = new NewsletterScheduleAdminService(
            {},
            {
                port: {
                    ...input.deps.port,
                    fetchCandidates: async ({ audienceRoles }) => [
                        audienceRoles?.includes(RoleEnum.HOST) ? hostItem : touristItem
                    ]
                },
                now: () => slotAt,
                renderNewsletterEmailFn,
                renderTiptapEmailFn,
                deliveryService: { sendTestEmailFromContent: send },
                getActorEmail: async () => 'actor@example.test'
            }
        );
        const actor = {
            id: creatorId,
            roles: [RoleEnum.ADMIN],
            permissions: [
                PermissionEnum.NEWSLETTER_SCHEDULE_VIEW,
                PermissionEnum.NEWSLETTER_CAMPAIGN_SEND
            ]
        };
        const { data: preview } = await service.simulate(actor, target);
        expect(preview?.perLocale).toHaveLength(2);
        const selected = preview?.perLocale[1];
        if (!preview || !selected?.segmentKey) throw new Error('Missing second segment preview');
        const { segmentKey } = selected;
        const request = {
            ...target,
            simulationId: preview.simulationId,
            locale: selected.locale,
            segmentKey
        };

        expect((await service.testSendSimulation(actor, request)).data?.sent).toBe(true);
        const snapshot = ResolvedNewsletterContentSchema.parse(
            send.mock.calls[0]?.[0].resolvedBodyJson
        );
        expect(snapshot.blocks[0]?.itemIds).toEqual(selected.itemsByBlock[newsBlock.blockKey]);
        expect(selected.html).toContain(selected.itemsByBlock[newsBlock.blockKey]?.[0]);
        expect(segmentKey).toMatch(/^[a-f0-9]{64}$/);
        expect(
            (await service.testSendSimulation(actor, { ...request, segmentKey: '0'.repeat(64) }))
                .error
        ).toBeDefined();
        expect(
            (
                await service.testSendSimulation(actor, {
                    ...target,
                    simulationId: preview.simulationId,
                    locale: selected.locale
                })
            ).error
        ).toBeDefined();
        expect(send).toHaveBeenCalledTimes(1);
    });

    it('agrees on segment eligibility at the inclusive seven-day boundary of the preview clock', async () => {
        await audience();
        const prior = await scheduleFixture({ creatorId, softCapPolicy: 'respect' });
        await executeTick(tick().input);
        const [campaign] = (await saved({ scheduleId: prior.schedule.id })).campaigns;
        if (!campaign) throw new Error('Missing prior delivery');
        const deliveredAt = new Date('2020-01-01T00:00:00Z');
        const delivered = await getServiceTestDb()
            .update(newsletterCampaignDeliveries)
            .set({ status: 'delivered', deliveredAt })
            .where(eq(newsletterCampaignDeliveries.campaignId, campaign.id))
            .returning();
        expect(delivered).toHaveLength(1);
        const { schedule } = await scheduleFixture({
            creatorId,
            segmentBy: 'roles',
            softCapPolicy: 'respect',
            blocks: [newsBlock]
        });
        const { input } = tick({ ids: [crypto.randomUUID()] });
        const simulate = (now: Date) =>
            simulateRun({
                scheduleId: schedule.id,
                now,
                slotAt,
                weeklyCap: 1,
                port: input.deps.port,
                renderNewsletterEmailFn,
                renderTiptapEmailFn
            });

        const atBoundary = await simulate(new Date(+deliveredAt + week));
        const afterBoundary = await simulate(new Date(+deliveredAt + week + 1));

        expect(atBoundary.perLocale).toEqual([]);
        expect(atBoundary.wouldSkip).not.toBeNull();
        expect(afterBoundary.perLocale).toHaveLength(1);
        expect(afterBoundary.wouldSkip).toBeNull();
    });

    it('caps respect editions at two and neither counts nor blocks ignore editions', async () => {
        await audience();
        const schedules = [];
        for (const [index, softCapPolicy] of (
            ['respect', 'ignore', 'respect', 'ignore', 'respect'] as const
        ).entries()) {
            const { schedule } = await scheduleFixture({
                creatorId,
                softCapPolicy,
                patch: { nextActionAt: new Date(+slotAt - 10 + index) }
            });
            schedules.push(schedule);
        }

        await executeTick(tick({ weeklyCap: 2 }).input);

        const results = await Promise.all(
            schedules.map((schedule) => saved({ scheduleId: schedule.id }))
        );
        expect(results.map(({ runs }) => runs[0]?.status)).toEqual([
            'sent',
            'sent',
            'sent',
            'sent',
            'skipped_empty'
        ]);
    });

    it('keeps the watermark through empty and failed weeks, then queues the missed entry exactly once', async () => {
        const db = getServiceTestDb();
        await audience();
        const { schedule } = await scheduleFixture({
            creatorId,
            patch: { frequency: 'weekly', weekday: 2 },
            blocks: [newsBlock] // Fixture also includes a static intro.
        });
        const clock = createAdjustableClock({ start: slotAt });
        const published = +slotAt + week;
        const id = crypto.randomUUID();

        for (const [index, status] of [
            'skipped_empty',
            'failed',
            'sent',
            'skipped_empty'
        ].entries()) {
            const { input, enqueueBatches } = tick({ now: clock.now() });
            const port = input.deps.port;
            await executeTick({
                ...input,
                deps: {
                    ...input.deps,
                    port: {
                        ...port,
                        async fetchCandidates({ editionWindow, excludeIds }) {
                            if (index === 1) throw new Error('Catalog unavailable');
                            return editionWindow &&
                                +editionWindow.watermark < published &&
                                published <= +editionWindow.slotAt &&
                                !excludeIds.includes(id)
                                ? [id]
                                : [];
                        }
                    }
                }
            });
            const stored = await saved({ scheduleId: schedule.id });
            expect(stored.runs.find((run) => +run.slotAt === +clock.now())?.status).toBe(status);
            expect(enqueueBatches).toHaveBeenCalledTimes(status === 'sent' ? 1 : 0);
            expect(
                await getLastAcknowledgedSlotAt({ scheduleId: schedule.id, locale: 'es' })
            ).toEqual(index < 2 ? null : new Date(+slotAt + 2 * week));
            clock.advance({ ms: week });
        }

        const stored = await saved({ scheduleId: schedule.id });
        expect(stored.campaigns).toHaveLength(1);
        const [campaign] = stored.campaigns;
        if (!campaign) throw new Error('Missing sent campaign');
        expect(
            ResolvedNewsletterContentSchema.parse(campaign.resolvedBodyJson).blocks[0]?.itemIds
        ).toEqual([id]);
        expect(
            await db
                .select()
                .from(newsletterCampaignDeliveries)
                .where(eq(newsletterCampaignDeliveries.campaignId, campaign.id))
        ).toHaveLength(1);
    });

    it('retries missed entries for PT without resending them to ES', async () => {
        await audience({ es: 1, pt: 1 });
        const { schedule } = await scheduleFixture({
            creatorId,
            locales: ['es', 'pt'],
            blocks: [newsBlock],
            patch: { frequency: 'weekly', weekday: 2 }
        });
        const clock = createAdjustableClock({ start: slotAt });
        const oldId = crypto.randomUUID();
        const newId = crypto.randomUUID();
        const entries = [
            { id: newId, published: +slotAt + week },
            { id: oldId, published: +slotAt }
        ];
        const runTick = async ({ failPt }: { failPt: boolean }) => {
            const { input, enqueueBatches } = tick({ now: clock.now() });
            let dispatched = false;
            await executeTick({
                ...input,
                deps: {
                    ...input.deps,
                    port: {
                        ...input.deps.port,
                        fetchCandidates: async ({ editionWindow, excludeIds }) =>
                            entries.flatMap(({ id, published }) =>
                                editionWindow &&
                                +editionWindow.watermark < published &&
                                published <= +editionWindow.slotAt &&
                                !excludeIds.includes(id)
                                    ? [id]
                                    : []
                            )
                    },
                    createCampaignService: (deps) => {
                        const service = input.deps.createCampaignService(deps);
                        if (failPt) {
                            const send = service.send.bind(service);
                            vi.spyOn(service, 'send').mockImplementation(async (...args) => {
                                if (dispatched) throw new Error('PT failed before reservation');
                                dispatched = true;
                                return send(...args);
                            });
                        }
                        return service;
                    }
                }
            });
            return { enqueueBatches };
        };

        const first = await runTick({ failPt: true });
        const firstEdition = await saved({ scheduleId: schedule.id });
        clock.advance({ ms: week });
        const next = await runTick({ failPt: false });
        clock.advance({ ms: week });
        const empty = await runTick({ failPt: false });

        expect(first.enqueueBatches).toHaveBeenCalledOnce();
        const { runs, campaigns } = await saved({ scheduleId: schedule.id });
        expect(runs.map(({ status }) => status)).toEqual(['failed', 'sent', 'skipped_empty']);
        expect(runs[0]?.sentAt).toEqual(slotAt);
        expect(firstEdition.campaigns).toMatchObject([
            { localeFilter: 'es', enqueuedAt: slotAt },
            { localeFilter: 'pt', status: 'cancelled' }
        ]);
        expect(next.enqueueBatches).toHaveBeenCalledTimes(2);
        expect(empty.enqueueBatches).not.toHaveBeenCalled();
        const queued = campaigns.filter(({ enqueuedAt }) => enqueuedAt !== null);
        const itemsFor = (locale: string) =>
            queued
                .filter(({ localeFilter }) => localeFilter === locale)
                .sort((a, b) => Number(a.enqueuedAt) - Number(b.enqueuedAt))
                .map(
                    ({ resolvedBodyJson }) =>
                        ResolvedNewsletterContentSchema.parse(resolvedBodyJson).blocks[0]?.itemIds
                );
        expect(itemsFor('es')).toEqual([[oldId], [newId]]);
        expect(itemsFor('pt')).toEqual([[newId, oldId]]);
    });

    it('recovers a delivered edition without resending its entries in the next slot', async () => {
        await audience({ es: 2 });
        const { schedule } = await scheduleFixture({
            creatorId,
            blocks: [newsBlock],
            patch: { frequency: 'weekly', weekday: 2 }
        });
        const clock = createAdjustableClock({ start: slotAt });
        const oldId = crypto.randomUUID();
        const newId = crypto.randomUUID();
        const entries = [
            { id: newId, published: +slotAt + week },
            { id: oldId, published: +slotAt }
        ];
        const editionTick = () => {
            const { input, enqueueBatches } = tick({ now: clock.now() });
            input.deps.port.fetchCandidates = async ({ editionWindow }) =>
                entries
                    .filter(
                        ({ published }) =>
                            editionWindow &&
                            +editionWindow.watermark < published &&
                            published <= +editionWindow.slotAt
                    )
                    .map(({ id }) => id);
            return { input, enqueueBatches };
        };
        const first = editionTick();
        first.enqueueBatches.mockImplementationOnce(async ({ deliveryIds }) => {
            await getServiceTestDb()
                .update(newsletterCampaignDeliveries)
                .set({ status: 'delivered', deliveredAt: clock.now() })
                .where(inArray(newsletterCampaignDeliveries.id, deliveryIds));
            throw new Error('Sender stopped after submission but before acknowledgement');
        });

        await executeTick(first.input);
        const before = await saved({ scheduleId: schedule.id });
        clock.advance({ ms: 16 * 60_000 });
        const recovery = editionTick();
        await executeTick(recovery.input);
        const recovered = await saved({ scheduleId: schedule.id });
        const recoveredAt = clock.now();
        clock.set({ at: new Date(+slotAt + week) });
        const next = editionTick();
        await executeTick(next.input);
        const { runs, campaigns } = await saved({ scheduleId: schedule.id });

        expect(first.enqueueBatches).toHaveBeenCalledOnce();
        expect(before).toMatchObject({
            runs: [{ status: 'generated' }],
            campaigns: [{ localeFilter: 'es', enqueuedAt: null, totalRecipients: 2 }]
        });
        expect(recovery.enqueueBatches).not.toHaveBeenCalled();
        expect(recovered.runs).toMatchObject([{ status: 'sent' }]);
        expect(next.enqueueBatches).toHaveBeenCalledOnce();
        const nextCampaign = campaigns.find(({ runId }) => runId === runs[1]?.id);
        expect(nextCampaign?.localeFilter).toBe('es');
        expect(
            ResolvedNewsletterContentSchema.parse(nextCampaign?.resolvedBodyJson).blocks[0]?.itemIds
        ).toEqual([newId]);
        expect(recovered.campaigns).toMatchObject([
            { localeFilter: 'es', enqueuedAt: recoveredAt }
        ]);
    });

    it('dispatches only the newest 50 entries from a 51-entry backlog', async () => {
        await audience();
        const { schedule } = await scheduleFixture({ creatorId, blocks: [newsBlock] });
        // DynamicSourcePort returns candidates in priority order (newest first).
        const ids = Array.from({ length: 51 }, () => crypto.randomUUID());
        const { input, enqueueBatches } = tick({ ids });
        using warn = vi.spyOn(serviceLogger, 'warn');

        await executeTick(input);

        const { runs, campaigns } = await saved({ scheduleId: schedule.id });
        expect(runs[0]?.status).toBe('sent');
        expect(enqueueBatches).toHaveBeenCalledOnce();
        expect(warn).toHaveBeenCalledWith(
            { blockKey: newsBlock.blockKey, droppedCount: 1 },
            expect.stringContaining('backlog')
        );
        expect(
            ResolvedNewsletterContentSchema.parse(campaigns[0]?.resolvedBodyJson).blocks[0]?.itemIds
        ).toEqual(ids.slice(0, 50));
    });
}
