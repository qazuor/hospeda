import { randomUUID } from 'node:crypto';
import {
    accommodations,
    eq,
    newsletterCampaignDeliveries,
    newsletterCampaigns,
    newsletterScheduleRunItems,
    newsletterScheduleRuns,
    newsletterSchedules,
    newsletterScheduleVersions,
    newsletterSubscribers,
    setDb,
    users
} from '@repo/db';
import {
    NewsletterScheduleFrequencyEnum,
    NewsletterScheduleRunReportSchema,
    NewsletterSoftCapPolicyEnum,
    PermissionEnum,
    ResolvedNewsletterContentSchema,
    RoleEnum
} from '@repo/schemas';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NewsletterCampaignService } from '../../../src/services/newsletter/newsletter-campaign.service.js';
import { NewsletterDeliveryService } from '../../../src/services/newsletter/newsletter-delivery.service.js';
import {
    getLastAcknowledgedSlotAt,
    loadBlockHistory
} from '../../../src/services/newsletter/schedule/dedup-history.js';
import { NewsletterScheduleService } from '../../../src/services/newsletter/schedule/newsletter-schedule.service.js';
import {
    executeRun,
    resolveRun
} from '../../../src/services/newsletter/schedule/schedule-run.engine.js';
import * as runs from '../../../src/services/newsletter/schedule/schedule-run.repository.js';
import { createSystemActor } from '../../../src/utils/system-actor.js';
import { frozenCards } from '../../services/newsletter/dynamic/content.fixtures.js';
import { block, ids, now, runFixture } from '../../services/newsletter/schedule/run.fixtures.js';
import {
    closeServiceTestPool,
    getServiceTestDb,
    isServiceTestDbAvailable,
    seedAccommodation
} from './helpers.js';
import { fixtureContentTypes, fixturePreferences } from './newsletter-audience.fixtures.js';
import './newsletter-schedule-tick.cases.js';

describe.skipIf(!isServiceTestDbAvailable())('claimed schedule run on PostgreSQL', () => {
    beforeAll(async () => {
        for (const accommodationId of ids) {
            await seedAccommodation(getServiceTestDb(), { accommodationId });
        }
    });
    afterAll(closeServiceTestPool);

    it.each([
        'success',
        'source changes',
        'empty locale below minimum',
        'all locales empty',
        'locale switch respect',
        'locale switch ignore',
        'admin competes',
        'bounded pool sends',
        'pin is deleted during enrichment',
        'snapshot read fails',
        'queue throws',
        'queue rejects in delivery service',
        'competing plans',
        'insert rollback'
    ])('%s', async (scenario) => {
        const db = getServiceTestDb();
        const creatorId = randomUUID();
        const subscriberId = randomUUID();
        const secondSubscriberId = randomUUID();
        const localeSwitch = scenario.startsWith('locale switch');
        const emptyPt = scenario === 'empty locale below minimum';
        const allEmpty = scenario === 'all locales empty';
        let scheduleId: string | undefined;
        let runId: string | undefined;
        const { input, available, port } = runFixture();
        const fallback = { ...frozenCards.es, name: 'Casa sin traducción' };
        port.loadCards.mockImplementation(
            async ({ ids: selected }) =>
                new Map(
                    selected.map((id) => [
                        id,
                        id === ids[1]
                            ? { es: frozenCards.es, pt: frozenCards.pt }
                            : { es: fallback }
                    ])
                )
        );
        const config = { ...block, count: 2, minItems: 1 };
        const actor = {
            id: creatorId,
            roles: [RoleEnum.ADMIN],
            permissions: [
                PermissionEnum.NEWSLETTER_SCHEDULE_WRITE,
                PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE
            ]
        };
        try {
            await db.insert(users).values({
                id: creatorId,
                email: `${creatorId}@schedule.test`,
                displayName: 'Schedule fixture',
                emailVerified: true,
                lifecycleState: 'ACTIVE'
            } as typeof users.$inferInsert);
            await db.insert(newsletterSubscribers).values(
                [subscriberId, secondSubscriberId].map((id, i) => ({
                    id,
                    email: `${id}@schedule.test`,
                    status: allEmpty || (emptyPt && i === 1) ? 'unsubscribed' : 'active',
                    channel: 'email',
                    locale: i === 0 ? 'es' : 'pt',
                    preferences: fixturePreferences({ contentType: fixtureContentTypes.schedule })
                }))
            );
            const service = new NewsletterScheduleService({}, { now: () => now });
            const created = await service.create(actor, {
                name: 'Digest',
                maxEditions: 1,
                recurrence: {
                    frequency: NewsletterScheduleFrequencyEnum.DAILY,
                    timeOfDayMinutes: 540
                },
                version: {
                    enabledLocales: ['es', 'pt', 'en'],
                    contentType: fixtureContentTypes.schedule,
                    softCapPolicy:
                        scenario === 'locale switch ignore'
                            ? NewsletterSoftCapPolicyEnum.IGNORE
                            : NewsletterSoftCapPolicyEnum.RESPECT,
                    blocks: [config],
                    bodies: (['es', 'pt'] as const).map((locale) => ({
                        locale,
                        subject: `Digest ${locale}`,
                        publicName: 'Digest',
                        bodyJson: {
                            type: 'doc',
                            content: [
                                {
                                    type: 'dynamicBlock',
                                    attrs: { blockKey: block.blockKey, config: '{}' }
                                }
                            ]
                        }
                    }))
                }
            });
            if (!created.data) throw created.error;
            const { schedule, version, bodies } = created.data;
            expect(version.reviewWindowHours).toBeNull();
            scheduleId = schedule.id;
            await service.activate(actor, { scheduleId });
            const slot = { scheduleId, versionId: version.id, slotAt: now, claimedAt: now };
            const claims = await Promise.all([
                runs.claimRun({ ...slot, claimToken: randomUUID() }),
                runs.claimRun({ ...slot, claimToken: randomUUID() })
            ]);
            runId = claims.find((claim) => claim !== null)?.id;
            if (!runId) throw new Error('Missing claim');
            expect(claims.filter(Boolean)).toHaveLength(1);
            const runInput = { ...input, schedule, version, bodies, runId };
            const getDrafts = () =>
                db
                    .select()
                    .from(newsletterCampaigns)
                    .where(eq(newsletterCampaigns.runId, runInput.runId))
                    .orderBy(newsletterCampaigns.localeFilter);
            if (scenario === 'competing plans' || scenario === 'insert rollback') {
                const plan = await resolveRun(runInput);
                if (scenario === 'competing plans') {
                    const results = await Promise.all([
                        runs.commitRun({ plan, runId, now }),
                        runs.commitRun({ plan, runId, now })
                    ]);
                    expect(results.map(({ status }) => status).sort()).toEqual([
                        'generated',
                        'lost'
                    ]);
                    expect(await getDrafts()).toHaveLength(2);
                } else {
                    await expect(
                        runs.commitRun({
                            plan: { ...plan, campaigns: [...plan.campaigns, ...plan.campaigns] },
                            runId,
                            now
                        })
                    ).rejects.toThrow();
                    expect(await getDrafts()).toHaveLength(0);
                    const [run] = await db
                        .select()
                        .from(newsletterScheduleRuns)
                        .where(eq(newsletterScheduleRuns.id, runId));
                    expect(run?.status).toBe('claimed');
                    expect((await runs.commitRun({ plan, runId, now })).status).toBe('generated');
                }
                return;
            }
            if (scenario === 'snapshot read fails')
                vi.spyOn(runs, 'readSentSnapshot').mockRejectedValueOnce(new Error('private SQL'));
            const enqueueBatches = vi.fn(async () => {
                if (scenario === 'source changes') available.delete(ids[0] ?? '');
                if (emptyPt) available.clear();
                if (localeSwitch && enqueueBatches.mock.calls.length === 1) {
                    await db
                        .update(newsletterSubscribers)
                        .set({ locale: 'pt' })
                        .where(eq(newsletterSubscribers.id, subscriberId));
                }
                if (scenario === 'queue throws') throw new Error('private queue error');
                return { data: { jobsEnqueued: 1 } };
            });
            const addBulk = vi.fn().mockRejectedValue(new Error('private Redis error'));
            const realDelivery = new NewsletterDeliveryService({}, { queue: { addBulk } });
            if (scenario === 'queue rejects in delivery service')
                vi.spyOn(realDelivery, 'enqueueBatches');
            const campaignService = new NewsletterCampaignService(
                {},
                {
                    dynamicSourcePort: port,
                    deliveryService:
                        scenario === 'queue rejects in delivery service'
                            ? realDelivery
                            : {
                                  enqueueBatches,
                                  bulkSkipPending: vi.fn(),
                                  sendTestEmail: vi.fn(),
                                  sendTestEmailFromContent: vi.fn()
                              }
                }
            );
            if (
                scenario === 'bounded pool sends' ||
                scenario === 'pin is deleted during enrichment'
            ) {
                const plan = await resolveRun(runInput);
                const committed = await runs.commitRun({ plan, runId, now });
                expect(committed.status).toBe('generated');
                const drafts = await getDrafts();
                expect(drafts).toHaveLength(2);
                const engine = createSystemActor({
                    jobId: 'newsletter.schedule.tick',
                    permissions: [PermissionEnum.NEWSLETTER_CAMPAIGN_SEND]
                });
                if (scenario === 'pin is deleted during enrichment') {
                    const [draft] = drafts;
                    const [firstId] = ids;
                    if (!draft || !firstId) throw new Error('Missing dispatch fixture');
                    const loadCards = port.loadCards.getMockImplementation();
                    port.loadCards.mockImplementationOnce(async (input) => {
                        await db
                            .update(accommodations)
                            .set({ deletedAt: new Date() })
                            .where(eq(accommodations.id, firstId));
                        return loadCards?.(input) ?? new Map();
                    });
                    try {
                        const result = await campaignService.send(engine, { id: draft.id });
                        expect(result.error?.reason).toBe('DYNAMIC_SELECTION_STALE');
                        expect(enqueueBatches).not.toHaveBeenCalled();
                        expect((await getDrafts())[0]?.status).toBe('draft');
                    } finally {
                        await db
                            .update(accommodations)
                            .set({ deletedAt: null })
                            .where(eq(accommodations.id, firstId));
                    }
                    return;
                }
                const pool = new Pool({
                    connectionString: process.env.HOSPEDA_TEST_DATABASE_URL,
                    max: 1,
                    connectionTimeoutMillis: 500
                });
                const boundedDb = drizzle({ client: pool });
                const loadCards = port.loadCards.getMockImplementation();
                port.loadCards.mockImplementation(async (input) => {
                    // Like a production source, enrichment obtains its own pool connection.
                    await boundedDb.select({ id: users.id }).from(users).limit(1);
                    return loadCards?.(input) ?? new Map();
                });
                try {
                    setDb(boundedDb as unknown as typeof db);
                    const results = await Promise.allSettled(
                        drafts.map(({ id }) => campaignService.send(engine, { id }))
                    );
                    expect(
                        results.map((result) =>
                            result.status === 'fulfilled'
                                ? result.value.data?.enqueued
                                : result.status
                        )
                    ).toEqual([1, 1]);
                    expect(enqueueBatches).toHaveBeenCalledTimes(2);
                } finally {
                    setDb(db);
                    await pool.end();
                }
                return;
            }
            let competingActions: Promise<unknown[]> | undefined;

            const result = await executeRun({
                ...runInput,
                createCampaignService: () => {
                    if (scenario === 'success') available.delete(ids[0] ?? '');
                    if (scenario === 'admin competes') {
                        competingActions = getDrafts().then(([draft]) => {
                            if (!draft) throw new Error('Missing Spanish draft');
                            const admin = {
                                ...actor,
                                permissions: [
                                    PermissionEnum.NEWSLETTER_CAMPAIGN_SEND,
                                    PermissionEnum.NEWSLETTER_CAMPAIGN_WRITE
                                ]
                            };
                            return Promise.all([
                                campaignService.send(admin, { id: draft.id }),
                                campaignService.cancel(admin, { id: draft.id }),
                                campaignService.update(admin, {
                                    id: draft.id,
                                    data: { subject: 'Must not change' }
                                }),
                                campaignService.softDelete(admin, { id: draft.id })
                            ]);
                        });
                    }
                    return campaignService;
                }
            });

            if (scenario === 'admin competes') {
                expect(await competingActions).toEqual(
                    Array.from({ length: 4 }, () =>
                        expect.objectContaining({
                            error: expect.objectContaining({ reason: 'CAMPAIGN_OWNED_BY_SCHEDULE' })
                        })
                    )
                );
            }
            const success =
                scenario === 'success' ||
                scenario === 'source changes' ||
                emptyPt ||
                localeSwitch ||
                scenario === 'admin competes';
            const unconfirmed =
                scenario === 'queue throws' || scenario === 'queue rejects in delivery service';
            const failure = unconfirmed ? 'queue_handoff_unconfirmed' : 'failed';
            expect(result.status).toBe(allEmpty ? 'skipped_empty' : success ? 'sent' : failure);
            if (scenario === 'queue rejects in delivery service') {
                expect(addBulk).toHaveBeenCalledOnce();
                expect(
                    await vi.mocked(realDelivery.enqueueBatches).mock.results[0]?.value
                ).toMatchObject({ error: expect.any(Object) });
            } else {
                expect(enqueueBatches).toHaveBeenCalledTimes(
                    allEmpty ? 0 : success && !emptyPt ? 2 : 1
                );
            }
            const drafts = await getDrafts();
            expect(drafts.map(({ status }) => status)).toEqual([
                allEmpty ? 'cancelled' : 'sending',
                unconfirmed ? 'draft' : success && !emptyPt ? 'sending' : 'cancelled'
            ]);
            if (localeSwitch) {
                const rows = await db
                    .select()
                    .from(newsletterCampaignDeliveries)
                    .where(eq(newsletterCampaignDeliveries.subscriberId, subscriberId));
                expect(rows.map(({ campaignId }) => campaignId)).toEqual([drafts[0]?.id]);
            }
            const [run] = await db
                .select()
                .from(newsletterScheduleRuns)
                .where(eq(newsletterScheduleRuns.id, runId));
            expect(run?.warnings).toContain('locale_without_body:en');
            if (unconfirmed) {
                expect(run).toMatchObject({ status: 'generated', sentAt: null, finishedAt: null });
                expect(
                    await db
                        .select()
                        .from(newsletterCampaignDeliveries)
                        .where(eq(newsletterCampaignDeliveries.campaignId, drafts[0]?.id ?? ''))
                ).toEqual([expect.objectContaining({ status: 'pending' })]);
            }
            if (!success && !allEmpty && !unconfirmed)
                expect(run?.report).toMatchObject({ error: 'Newsletter schedule run failed' });
            if (scenario === 'source changes') {
                expect(run?.warnings).toContain('sent_items_mismatch:pt');
                expect(NewsletterScheduleRunReportSchema.parse(run?.report)).toMatchObject({
                    localeReports: {
                        es: { blocks: [expect.objectContaining({ candidates: ids.slice(0, 2) })] },
                        pt: {
                            blocks: [
                                expect.objectContaining({
                                    dropped: [expect.objectContaining({ id: ids[0] })]
                                })
                            ]
                        }
                    }
                });
                expect(
                    ResolvedNewsletterContentSchema.parse(drafts[1]?.resolvedBodyJson).blocks[0]
                        ?.itemIds
                ).toEqual(ids.slice(1));
            }
            if (emptyPt || allEmpty) {
                expect(run?.warnings).toContain('no_eligible_subscribers:pt');
                expect(run?.warnings).not.toContain('sent_items_mismatch:pt');
            }
            const items = await db
                .select()
                .from(newsletterScheduleRunItems)
                .where(eq(newsletterScheduleRunItems.runId, runId))
                .orderBy(newsletterScheduleRunItems.position);
            const expectedIds = scenario === 'success' ? ids.slice(1) : ids.slice(0, 2);
            if (scenario === 'success') {
                const snapshots = drafts.map(({ resolvedBodyJson }) =>
                    ResolvedNewsletterContentSchema.parse(resolvedBodyJson)
                );
                expect(snapshots.map(({ blocks }) => blocks[0]?.itemIds)).toEqual([
                    expectedIds,
                    expectedIds
                ]);
                const pt = snapshots[1];
                if (!pt) throw new Error('Missing Portuguese snapshot');
                expect(pt.blocks[0]?.cards).toMatchObject({
                    [expectedIds[0] ?? '']: { es: frozenCards.es, pt: frozenCards.pt },
                    [expectedIds[1] ?? '']: { es: fallback }
                });
            }
            expect(items.map(({ entityId }) => entityId)).toEqual(
                unconfirmed || allEmpty ? [] : expectedIds
            );
            const later = new Date(now.getTime() + 86_400_000);
            if (success) {
                await db.insert(newsletterScheduleRuns).values({
                    ...slot,
                    claimToken: randomUUID(),
                    slotAt: later,
                    status: 'failed',
                    sentAt: later
                });
            }
            const history = await loadBlockHistory({ scheduleId, maxEditions: 1 });
            const watermark = await getLastAcknowledgedSlotAt({ scheduleId, locale: 'es' });
            expect({ history, watermark }).toEqual({
                history: success ? [expect.objectContaining({ itemIds: expectedIds })] : [],
                // A run-level timestamp alone is not a locale's queue acknowledgement.
                watermark: success || scenario === 'snapshot read fails' ? now : null
            });
            if (success) {
                expect(
                    await getLastAcknowledgedSlotAt({
                        scheduleId,
                        locale: 'es',
                        beforeSlotAt: now
                    })
                ).toBeNull();
            }
            const [ended] = await db
                .select()
                .from(newsletterSchedules)
                .where(eq(newsletterSchedules.id, scheduleId));
            expect(ended).toMatchObject(
                success
                    ? {
                          state: 'ended',
                          editionsSent: 1,
                          endedReason: 'max_editions',
                          nextSlotAt: null
                      }
                    : { state: 'active', editionsSent: 0, endedReason: null }
            );
        } finally {
            vi.restoreAllMocks();
            if (scheduleId) {
                await db
                    .delete(newsletterCampaigns)
                    .where(eq(newsletterCampaigns.scheduleId, scheduleId));
                await db
                    .delete(newsletterScheduleRuns)
                    .where(eq(newsletterScheduleRuns.scheduleId, scheduleId));
                await db
                    .update(newsletterSchedules)
                    .set({ currentVersionId: null })
                    .where(eq(newsletterSchedules.id, scheduleId));
                await db
                    .delete(newsletterScheduleVersions)
                    .where(eq(newsletterScheduleVersions.scheduleId, scheduleId));
                await db.delete(newsletterSchedules).where(eq(newsletterSchedules.id, scheduleId));
            }
            await db
                .delete(newsletterSubscribers)
                .where(eq(newsletterSubscribers.id, subscriberId));
            await db
                .delete(newsletterSubscribers)
                .where(eq(newsletterSubscribers.id, secondSubscriberId));
            await db.delete(users).where(eq(users.id, creatorId));
        }
    });
});
