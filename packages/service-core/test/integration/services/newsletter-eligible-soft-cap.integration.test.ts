/**
 * `getEligibleForCampaign` soft-cap behaviour against a REAL PostgreSQL database (HOS-2613).
 *
 * Omitting the cap bypasses audience exclusion.
 *
 * Isolation: the service resolves its own client through `getDb()`, so rows written inside
 * a rolled-back test transaction would be invisible to it. Fixtures are seeded through the
 * shared client and removed in `afterAll`. The content-type filter keeps each eligibility
 * query and reservation inside its own audience, even when files run in parallel.
 */
import { randomUUID } from 'node:crypto';
import {
    and,
    eq,
    inArray,
    newsletterCampaignDeliveries,
    newsletterCampaigns,
    newsletterScheduleRuns,
    newsletterSchedules,
    newsletterScheduleVersions,
    sql,
    users
} from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NewsletterCampaignService } from '../../../src/services/newsletter/newsletter-campaign.service.js';
import { NewsletterSubscriberService } from '../../../src/services/newsletter/newsletter-subscriber.service';
import { createSystemActor } from '../../../src/utils/system-actor.js';
import {
    closeServiceTestPool,
    getServiceTestDb,
    isServiceTestDbAvailable,
    withServiceTestTransaction
} from './helpers';
import { fixtureContentTypes, fixturePreferences } from './newsletter-audience.fixtures';
import { scheduleFixture } from './newsletter-schedule-run.fixtures.js';

const dbAvailable = isServiceTestDbAvailable();

const HMAC_SECRET = 'newsletter-eligible-soft-cap-secret-0123456789';
const contentType = fixtureContentTypes.softCap;
const preferences = JSON.stringify(fixturePreferences({ contentType }));

let creatorId = '';
let campaignId = '';
let recentId = '';
let oldId = '';
let neverId = '';
let unrelatedId = '';

async function seedSubscriber({
    label,
    preferences: subscriberPreferences = preferences
}: {
    readonly label: string;
    readonly preferences?: string;
}): Promise<string> {
    const db = getServiceTestDb();
    const rows = await db.execute<{ id: string }>(sql`
        INSERT INTO newsletter_subscribers (email, status, channel, locale, preferences)
        VALUES (
            ${`${label}-${randomUUID()}@soft-cap-test.local`},
            'active'::newsletter_subscriber_status_enum,
            'email'::newsletter_channel_enum,
            'es',
            ${subscriberPreferences}::jsonb
        )
        RETURNING id
    `);
    const id = rows.rows?.[0]?.id;
    if (!id) throw new Error('seedSubscriber: insert returned no id');
    return id;
}

async function seedDelivery(subscriberId: string, daysAgo: number): Promise<void> {
    const db = getServiceTestDb();
    await db.execute(sql`
        INSERT INTO newsletter_campaign_deliveries (campaign_id, subscriber_id, channel, status, delivered_at)
        VALUES (
            ${campaignId}::uuid,
            ${subscriberId}::uuid,
            'email',
            'delivered'::newsletter_delivery_status_enum,
            NOW() - (${daysAgo} || ' days')::interval
        )
    `);
}

describe.skipIf(!dbAvailable)(
    'NewsletterSubscriberService.getEligibleForCampaign soft cap (real DB)',
    () => {
        const svc = new NewsletterSubscriberService({}, { hmacSecret: HMAC_SECRET });

        beforeAll(async () => {
            const db = getServiceTestDb();
            const created = await db
                .insert(users)
                .values({
                    email: `creator-${randomUUID()}@soft-cap-test.local`,
                    displayName: 'Soft cap fixture',
                    emailVerified: true,
                    lifecycleState: 'ACTIVE'
                } as typeof users.$inferInsert)
                .returning({ id: users.id });
            creatorId = created[0]?.id ?? '';
            if (!creatorId) throw new Error('beforeAll: user insert returned no id');
            const rows = await db.execute<{ id: string }>(sql`
            INSERT INTO newsletter_campaigns (title, subject, body_json, created_by)
            VALUES ('soft cap fixture', 'soft cap fixture', '{}'::jsonb, ${creatorId}::uuid)
            RETURNING id
        `);
            campaignId = rows.rows?.[0]?.id ?? '';
            if (!campaignId) throw new Error('beforeAll: campaign insert returned no id');

            recentId = await seedSubscriber({ label: 'recent' });
            oldId = await seedSubscriber({ label: 'old' });
            neverId = await seedSubscriber({ label: 'never' });
            unrelatedId = await seedSubscriber({
                label: 'another-audience',
                preferences: JSON.stringify(fixturePreferences())
            });
            await seedDelivery(recentId, 1);
            await seedDelivery(oldId, 400);
        });

        afterAll(async () => {
            const db = getServiceTestDb();
            // Deliveries and subscribers cascade from the campaign / subscriber rows.
            if (campaignId) {
                await db.execute(
                    sql`DELETE FROM newsletter_campaigns WHERE id = ${campaignId}::uuid`
                );
            }
            for (const id of [recentId, oldId, neverId, unrelatedId]) {
                if (id)
                    await db.execute(
                        sql`DELETE FROM newsletter_subscribers WHERE id = ${id}::uuid`
                    );
            }
            if (creatorId) await db.delete(users).where(eq(users.id, creatorId));
            await closeServiceTestPool();
        });

        it('allows one counted delivery in the rolling seven days at cap two', async () => {
            const result = await svc.getEligibleForCampaign({
                localeFilter: 'es',
                contentType,
                weeklyCap: 2
            });

            expect(result.error).toBeUndefined();
            const ids = result.data?.eligibleIds ?? [];
            expect(ids).toContain(recentId);
            expect(ids).toContain(oldId);
            expect(ids).toContain(neverId);
        });

        it('keeps a subscriber mailed yesterday eligible when no window is given (ignore soft cap)', async () => {
            const result = await svc.getEligibleForCampaign({ localeFilter: 'es', contentType });

            expect(result.error).toBeUndefined();
            const ids = result.data?.eligibleIds ?? [];
            expect(ids).toContain(recentId);
            expect(ids).toContain(oldId);
            expect(ids).toContain(neverId);
            expect(result.data?.softCappedCount).toBe(0);
        });

        it('counts two deliveries at cap two but excludes a delivery seven days plus one second old', async () => {
            await withServiceTestTransaction(async (tx) => {
                const [clock] = (
                    await tx.execute<{ slot: string }>(
                        sql`SELECT (date_trunc('second', NOW()) - interval '3 minutes')::text AS slot`
                    )
                ).rows;
                if (!clock) throw new Error('Missing test clock');
                const fixtures = [
                    { age: sql`interval '7 days'`, label: 'exact' },
                    { age: sql`interval '7 days 1 second'`, label: 'outside' }
                ];
                const [exact, outside] = await Promise.all(
                    fixtures.map(async ({ age, label }) => {
                        const [subscriber] = (
                            await tx.execute<{ id: string }>(sql`
                         INSERT INTO newsletter_subscribers (email, status, channel, locale, preferences)
                         VALUES (${`${label}-${randomUUID()}@soft-cap-test.local`}, 'active', 'email', 'es', ${preferences}::jsonb) RETURNING id
                    `)
                        ).rows;
                        if (!subscriber) throw new Error('Missing subscriber fixture');
                        const [manual] = (
                            await tx.execute<{ id: string }>(sql`
                        INSERT INTO newsletter_campaigns (title, subject, body_json, created_by)
                        VALUES ('manual', 'manual', '{}'::jsonb, ${creatorId}) RETURNING id
                    `)
                        ).rows;
                        await tx.execute(sql`
                        INSERT INTO newsletter_campaign_deliveries (campaign_id, subscriber_id, channel, status, delivered_at)
                        VALUES (${manual?.id}, ${subscriber.id}, 'email', 'delivered', ${clock.slot}::timestamptz - ${age}),
                               (${campaignId}, ${subscriber.id}, 'email', 'delivered', ${clock.slot}::timestamptz - interval '1 day')
                    `);
                        return subscriber.id;
                    })
                );

                const result = await svc.getEligibleForCampaign(
                    {
                        localeFilter: 'es',
                        contentType,
                        weeklyCap: 2,
                        deliveredReferenceAt: new Date(clock.slot)
                    },
                    { tx }
                );

                expect(result.data?.eligibleIds).not.toContain(exact);
                expect(result.data?.eligibleIds).toContain(outside);
                expect(result.data?.eligibleIds).toContain(recentId);
            });
        });

        it('blocks fresh pending deliveries for manual sends, but not an old stuck delivery', async () => {
            await withServiceTestTransaction(async (tx) => {
                await tx.execute(sql`
                    UPDATE newsletter_campaign_deliveries
                    SET status = 'pending', delivered_at = NULL,
                        created_at = CASE WHEN subscriber_id = ${recentId} THEN NOW() - interval '2 seconds' ELSE NOW() - interval '24 hours 1 second' END
                    WHERE campaign_id = ${campaignId}
                `);

                const result = await svc.getEligibleForCampaign(
                    { localeFilter: 'es', contentType, weeklyCap: 1 },
                    { tx }
                );

                expect(result.data?.eligibleIds).not.toContain(recentId);
                expect(result.data?.eligibleIds).toContain(oldId);
            });
        });

        it.each([
            true,
            false
        ])('counts manual sends in a respect edition only without bypass (%s)', async (ignoreSoftCap) => {
            const db = getServiceTestDb();
            const { schedule, version } = await scheduleFixture({
                creatorId,
                softCapPolicy: 'respect'
            });
            const runId = randomUUID();
            const manualId = randomUUID();
            const respectId = randomUUID();
            const campaigns = new NewsletterCampaignService(
                {},
                {
                    subscriberService: svc,
                    weeklyCap: 2,
                    deliveryService: {
                        enqueueBatches: vi.fn(async () => ({ data: { jobsEnqueued: 1 } })),
                        sendTestEmail: vi.fn(),
                        sendTestEmailFromContent: vi.fn(),
                        bulkSkipPending: vi.fn()
                    }
                }
            );
            const admin = {
                id: creatorId,
                roles: [RoleEnum.ADMIN],
                permissions: [PermissionEnum.NEWSLETTER_CAMPAIGN_SEND]
            };
            const engine = createSystemActor({
                jobId: 'newsletter.schedule.tick',
                permissions: [PermissionEnum.NEWSLETTER_CAMPAIGN_SEND]
            });
            try {
                await db.insert(newsletterScheduleRuns).values({
                    id: runId,
                    scheduleId: schedule.id,
                    versionId: version.id,
                    slotAt: new Date(),
                    status: 'generated',
                    claimToken: randomUUID()
                });
                const draft = {
                    createdBy: creatorId,
                    title: 'Cap regression',
                    subject: 'Cap regression',
                    bodyJson: { type: 'doc', content: [] },
                    localeFilter: 'es' as const,
                    contentType
                };
                await db.insert(newsletterCampaigns).values([
                    { ...draft, id: manualId },
                    { ...draft, id: respectId, scheduleId: schedule.id, runId }
                ]);
                const manualSend = await campaigns.send(admin, { id: manualId, ignoreSoftCap });
                expect(manualSend.data?.enqueued).toBe(3);
                const pending = await campaigns.getAudienceEstimate(engine, { id: respectId });
                await db
                    .update(newsletterCampaignDeliveries)
                    .set({ status: 'delivered', deliveredAt: sql`NOW() - interval '1 day'` })
                    .where(eq(newsletterCampaignDeliveries.campaignId, manualId));

                const respectSend = await campaigns.send(engine, { id: respectId });

                const recentDelivery = await db
                    .select({ id: newsletterCampaignDeliveries.id })
                    .from(newsletterCampaignDeliveries)
                    .where(
                        and(
                            eq(newsletterCampaignDeliveries.campaignId, respectId),
                            eq(newsletterCampaignDeliveries.subscriberId, recentId)
                        )
                    );
                expect(respectSend.data?.enqueued).toBe(ignoreSoftCap ? 3 : 2);
                expect(recentDelivery).toHaveLength(ignoreSoftCap ? 1 : 0);
                expect(pending.data?.eligible).toBe(ignoreSoftCap ? 3 : 2);
            } finally {
                await db
                    .delete(newsletterCampaigns)
                    .where(inArray(newsletterCampaigns.id, [manualId, respectId]));
                await db.delete(newsletterScheduleRuns).where(eq(newsletterScheduleRuns.id, runId));
                await db
                    .update(newsletterSchedules)
                    .set({ currentVersionId: null })
                    .where(eq(newsletterSchedules.id, schedule.id));
                await db
                    .delete(newsletterScheduleVersions)
                    .where(eq(newsletterScheduleVersions.id, version.id));
                await db.delete(newsletterSchedules).where(eq(newsletterSchedules.id, schedule.id));
            }
        });

        it('does not reserve the same subscriber in overlapping manual sends', async () => {
            const db = getServiceTestDb();
            const drafts = await db
                .insert(newsletterCampaigns)
                .values(
                    ['First', 'Second'].map((title) => ({
                        title,
                        subject: title,
                        bodyJson: { type: 'doc', content: [] },
                        createdBy: creatorId,
                        localeFilter: 'es',
                        contentType
                    }))
                )
                .returning({ id: newsletterCampaigns.id });
            const actor = {
                id: creatorId,
                roles: [RoleEnum.ADMIN],
                permissions: [PermissionEnum.NEWSLETTER_CAMPAIGN_SEND]
            };
            const campaigns = new NewsletterCampaignService(
                {},
                {
                    subscriberService: svc,
                    weeklyCap: 1,
                    deliveryService: {
                        enqueueBatches: vi.fn(async () => ({ data: { jobsEnqueued: 1 } })),
                        sendTestEmail: vi.fn(),
                        sendTestEmailFromContent: vi.fn(),
                        bulkSkipPending: vi.fn()
                    }
                }
            );
            const [first, second] = drafts;
            if (!first || !second) throw new Error('Missing campaigns');
            const original = svc.getEligibleForCampaign.bind(svc);
            let signalFirstRead = () => {};
            let releaseFirstSend = () => {};
            const firstRead = new Promise<void>((resolve) => {
                signalFirstRead = resolve;
            });
            const release = new Promise<void>((resolve) => {
                releaseFirstSend = resolve;
            });
            const spy = vi
                .spyOn(svc, 'getEligibleForCampaign')
                .mockImplementationOnce(async (...args) => {
                    const result = await original(...args);
                    signalFirstRead();
                    await release;
                    return result;
                });
            try {
                const firstSend = campaigns.send(actor, { id: first.id });
                await Promise.race([
                    firstRead,
                    firstSend.then(() => {
                        throw new Error('First send did not reach eligibility');
                    })
                ]);
                const secondSend = campaigns.send(actor, { id: second.id });
                // Observe the second send either finishing (without serialization) or waiting on PostgreSQL.
                let finished = false;
                void secondSend.then(() => {
                    finished = true;
                });
                try {
                    for (let i = 0; i < 100; i++) {
                        const [waiting] = (
                            await db.execute<{ blocked: boolean }>(sql`
                            SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                                WHERE datname = current_database() AND wait_event = 'advisory') AS blocked
                        `)
                        ).rows;
                        if (waiting?.blocked || finished) break;
                        await new Promise((resolve) => setTimeout(resolve, 10));
                    }
                } finally {
                    releaseFirstSend();
                }
                expect((await firstSend).error).toBeUndefined();
                expect((await secondSend).error).toBeUndefined();
                const deliveries = await db
                    .select({
                        campaignId: newsletterCampaignDeliveries.campaignId,
                        subscriberId: newsletterCampaignDeliveries.subscriberId
                    })
                    .from(newsletterCampaignDeliveries)
                    .where(inArray(newsletterCampaignDeliveries.campaignId, [first.id, second.id]))
                    .orderBy(newsletterCampaignDeliveries.subscriberId);
                expect(deliveries).toEqual(
                    [neverId, oldId].sort().map((subscriberId) => ({
                        campaignId: first.id,
                        subscriberId
                    }))
                );
                const retry = await campaigns.send(actor, { id: second.id, ignoreSoftCap: true });
                expect(retry.data?.enqueued).toBe(3);
            } finally {
                spy.mockRestore();
                await db.delete(newsletterCampaigns).where(
                    inArray(
                        newsletterCampaigns.id,
                        drafts.map(({ id }) => id)
                    )
                );
            }
        });
    }
);
