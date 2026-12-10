import {
    and,
    newsletterScheduleBodies as bodies,
    newsletterCampaigns as campaigns,
    newsletterCampaignDeliveries as deliveries,
    eq,
    NewsletterSubscriberModel,
    newsletterScheduleOptouts as optouts,
    newsletterSubscribers as subscribers,
    users
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, expect, it, vi } from 'vitest';
import type {
    DeliveryBatchPayload,
    RenderCampaignEmailFn
} from '../../../src/services/newsletter/newsletter-delivery.service.js';
import { NewsletterDeliveryService } from '../../../src/services/newsletter/newsletter-delivery.service.js';
import {
    generateScheduleOptOutToken,
    verifyScheduleOptOutToken,
    verifyUnsubscribeToken
} from '../../../src/services/newsletter/newsletter-token.helpers.js';
import { NewsletterScheduleOptOutService } from '../../../src/services/newsletter/schedule/newsletter-schedule-optout.service.js';
import { executeTick } from '../../../src/services/newsletter/schedule/schedule-tick.service.js';
import { createSystemActor } from '../../../src/utils/system-actor.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { audience, saved, scheduleFixture, tick } from './newsletter-schedule-run.fixtures.js';

afterAll(closeServiceTestPool);

it('keeps recipient IDs and counts consistent when a preference is reverted during reservation', async () => {
    const db = getServiceTestDb();
    const owner = crypto.randomUUID();
    const email = `${owner}@example.test`;
    await db.insert(users).values({ id: owner, email, displayName: 'Snapshot fixture' });
    const { schedule } = await scheduleFixture({ creatorId: owner, patch: { state: 'ended' } });
    const [excluded, eligible] = await db
        .insert(subscribers)
        .values([
            { userId: owner, email, locale: 'pt', status: 'active' },
            { email: `eligible-${email}`, locale: 'pt', status: 'active' }
        ])
        .returning();
    if (!excluded || !eligible) throw new Error('Missing audience');
    await db.insert(optouts).values({ subscriberId: excluded.id, scheduleId: schedule.id });
    const model = new NewsletterSubscriberModel();
    const filter = { localeFilter: 'pt', excludeOptedOutOfScheduleId: schedule.id } as const;

    try {
        const snapshot = await db.transaction(async (tx) => {
            // Commit the revert on a separate connection after the first real eligibility read.
            let reverted = false;
            const observed = new Proxy(tx, {
                get(target, property, receiver) {
                    if (property !== 'execute') return Reflect.get(target, property, receiver);
                    return async (query: Parameters<typeof tx.execute>[0]) => {
                        const result = await target.execute(query);
                        if (!reverted) {
                            reverted = true;
                            await db.delete(optouts).where(eq(optouts.subscriberId, excluded.id));
                        }
                        return result;
                    };
                }
            });
            return model.findEligibleForCampaign({ audience: filter, tx: observed });
        });

        expect(snapshot).toEqual({
            eligibleIds: [eligible.id],
            softCappedCount: 0,
            totalCandidates: 1
        });
        const next = await model.findEligibleForCampaign({ audience: filter });
        expect(next).toEqual({
            eligibleIds: expect.arrayContaining([eligible.id, excluded.id]),
            softCappedCount: 0,
            totalCandidates: 2
        });
    } finally {
        await db.delete(subscribers).where(eq(subscribers.id, excluded.id));
        await db.delete(subscribers).where(eq(subscribers.id, eligible.id));
    }
});

it('lists the current translated name and falls back to Spanish without hiding ended templates', async () => {
    const db = getServiceTestDb();
    const owner = crypto.randomUUID();
    const email = `${owner}@example.test`;
    await db.insert(users).values({ id: owner, email, displayName: 'Profile fixture' });
    const translated = await scheduleFixture({
        creatorId: owner,
        locales: ['es', 'en'],
        patch: { state: 'ended' }
    });
    const spanish = await scheduleFixture({ creatorId: owner, patch: { state: 'ended' } });
    const [subscriber] = await db
        .insert(subscribers)
        .values({ userId: owner, email, locale: 'en', status: 'active' })
        .returning();
    if (!subscriber) throw new Error('Missing subscriber');
    await db
        .update(bodies)
        .set({ publicName: 'English edition' })
        .where(and(eq(bodies.versionId, translated.version.id), eq(bodies.locale, 'en')));
    const secret = 'fixture-key';
    const service = new NewsletterScheduleOptOutService({ secret });
    for (const { schedule } of [translated, spanish]) {
        expect(
            (
                await service.optOutByToken({
                    token: generateScheduleOptOutToken({
                        secret,
                        subscriberId: subscriber.id,
                        scheduleId: schedule.id,
                        channel: 'email'
                    })
                })
            ).data?.status
        ).toBe('opted_out');
    }

    const actor = { id: owner, roles: [], permissions: [] };
    const result = await service.listOwn({ actor });

    expect(result.error).toBeUndefined();
    expect(result.data).toHaveLength(2);
    expect(result.data).toEqual(
        expect.arrayContaining([
            expect.objectContaining({
                scheduleId: translated.schedule.id,
                publicName: 'English edition',
                subscriberStatus: 'active'
            }),
            expect.objectContaining({
                scheduleId: spanish.schedule.id,
                publicName: 'Recurring edition'
            })
        ])
    );
    await db.delete(subscribers).where(eq(subscribers.id, subscriber.id));
    expect(await db.select().from(optouts).where(eq(optouts.subscriberId, subscriber.id))).toEqual(
        []
    );
});

it('isolates template reservations and rechecks opted-out subscribers before sending', async () => {
    const db = getServiceTestDb();
    const owner = crypto.randomUUID();
    await db
        .insert(users)
        .values({ id: owner, email: `${owner}@example.test`, displayName: 'Fixture' });
    const p = await scheduleFixture({ creatorId: owner });
    const q = await scheduleFixture({ creatorId: owner });
    const ended = await scheduleFixture({ creatorId: owner, patch: { state: 'ended' } });
    const [first, late] = await audience({ es: 2 });
    if (!first || !late) throw new Error('Missing audience');
    await db.update(subscribers).set({ userId: owner }).where(eq(subscribers.id, first.id));
    await db
        .update(bodies)
        .set({ publicName: 'Lo más visto de la semana' })
        .where(eq(bodies.versionId, p.version.id));

    const secret = 'fixture-key';
    const service = new NewsletterScheduleOptOutService({ secret });
    const optOut = (subscriberId: string, scheduleId: string) =>
        service.optOutByToken({
            token: generateScheduleOptOutToken({
                subscriberId,
                scheduleId,
                channel: 'email',
                secret
            })
        });
    const confirmations = await Promise.all([
        optOut(first.id, p.schedule.id),
        optOut(first.id, p.schedule.id)
    ]);
    expect(confirmations.map((result) => result.data?.status).sort()).toEqual([
        'already_opted_out',
        'opted_out'
    ]);
    expect(await optOut(first.id, ended.schedule.id)).toMatchObject({
        data: { status: 'opted_out' }
    });

    const { input } = tick();
    await executeTick(input);
    const [pEdition] = (await saved({ scheduleId: p.schedule.id })).campaigns;
    const [qEdition] = (await saved({ scheduleId: q.schedule.id })).campaigns;
    if (!pEdition || !qEdition) throw new Error('Missing editions');
    const rows = (campaignId: string) =>
        db.select().from(deliveries).where(eq(deliveries.campaignId, campaignId));
    expect((await rows(pEdition.id)).map(({ subscriberId }) => subscriberId)).toEqual([late.id]);
    expect((await rows(qEdition.id)).map(({ subscriberId }) => subscriberId)).toEqual(
        expect.arrayContaining([first.id, late.id])
    );

    const [manual] = await db
        .insert(campaigns)
        .values({
            createdBy: owner,
            title: 'Manual',
            subject: 'Manual',
            bodyJson: p.bodies[0]?.bodyJson ?? {}
        })
        .returning();
    if (!manual) throw new Error('Missing manual campaign');
    const admin = createSystemActor({
        jobId: 'test.newsletter.schedule',
        permissions: [
            PermissionEnum.NEWSLETTER_CAMPAIGN_SEND,
            PermissionEnum.NEWSLETTER_SCHEDULE_VIEW
        ]
    });
    const campaign = input.deps.createCampaignService({ port: input.deps.port, now: input.now });
    const sent = await campaign.send(admin, { id: manual.id, ignoreSoftCap: true });
    expect(sent.data?.enqueued).toBe(2);
    expect((await rows(manual.id)).map(({ subscriberId }) => subscriberId)).toContain(first.id);

    expect(await optOut(late.id, p.schedule.id)).toMatchObject({ data: { status: 'opted_out' } });
    const sendBatchFn = vi.fn(async () => ({ messageIds: [], statusCode: 200 }));
    const delivery = new NewsletterDeliveryService({}, { hmacSecret: secret, sendBatchFn });
    const batch = await delivery.processBatch({
        campaignId: pEdition.id,
        deliveryIds: (await rows(pEdition.id)).map(({ id }) => id)
    });
    expect(batch.data).toEqual({ skipped: 1, delivered: 0, failed: 0 });
    expect((await rows(pEdition.id))[0]?.status).toBe('skipped');
    expect(sendBatchFn).not.toHaveBeenCalled();

    const actor = { ...admin, id: owner, permissions: [] };
    expect(await service.listOwn({ actor })).toMatchObject({
        data: expect.arrayContaining([
            {
                scheduleId: p.schedule.id,
                publicName: 'Lo más visto de la semana',
                subscriberStatus: 'active',
                optedOutAt: expect.any(String)
            },
            {
                scheduleId: ended.schedule.id,
                publicName: 'Recurring edition',
                subscriberStatus: 'active',
                optedOutAt: expect.any(String)
            }
        ])
    });
    expect(await service.countBySchedule({ actor: admin, scheduleId: p.schedule.id })).toEqual({
        data: 2
    });
    expect(
        await service.revertOwn({
            actor: { ...actor, id: crypto.randomUUID() },
            scheduleId: p.schedule.id
        })
    ).toMatchObject({ error: { code: 'NOT_FOUND' } });
    expect(await service.revertOwn({ actor, scheduleId: p.schedule.id })).toEqual({
        data: { status: 'reverted' }
    });
    expect(
        await db
            .select()
            .from(optouts)
            .where(and(eq(optouts.scheduleId, p.schedule.id), eq(optouts.subscriberId, first.id)))
    ).toHaveLength(0);

    const live = await saved({ scheduleId: p.schedule.id });
    if (!live.schedule?.nextSlotAt) throw new Error('Missing next slot');
    await executeTick(tick({ now: live.schedule.nextSlotAt }).input);
    const next = (await saved({ scheduleId: p.schedule.id })).campaigns.find(
        (entry) => entry.id !== pEdition.id
    );
    if (!next) throw new Error('Missing next edition');
    expect((await rows(next.id)).map(({ subscriberId }) => subscriberId)).toEqual([first.id]);

    const render = vi.fn<RenderCampaignEmailFn>(() => '<p>Rendered</p>');
    const send = vi.fn(async ({ payload }: { payload: DeliveryBatchPayload }) => ({
        statusCode: 200,
        messageIds: payload.messageVersions.map(({ to }) => ({
            email: to.email,
            messageId: crypto.randomUUID()
        }))
    }));
    const worker = new NewsletterDeliveryService(
        {},
        {
            hmacSecret: secret,
            apiKey: 'fixture',
            apiUrl: 'https://api.example.test',
            renderCampaignEmailFn: render,
            sendBatchFn: send
        }
    );
    expect(
        (
            await worker.processBatch({
                campaignId: next.id,
                deliveryIds: (await rows(next.id)).map(({ id }) => id)
            })
        ).data?.delivered
    ).toBe(1);
    const footer = render.mock.calls[0]?.[0];
    expect(footer?.scheduleOptOut?.label).toBe('No recibir más «Lo más visto de la semana»');
    const scoped = new URL(footer?.scheduleOptOut?.url ?? '');
    expect(scoped.pathname).toBe('/es/newsletter/baja-resumen/');
    expect(
        verifyScheduleOptOutToken({ secret, token: scoped.searchParams.get('token') ?? '' })
    ).toMatchObject({ subscriberId: first.id, scheduleId: p.schedule.id });
    const header =
        send.mock.calls[0]?.[0].payload.messageVersions[0]?.headers?.['List-Unsubscribe'];
    const global = new URL(header?.slice(1, -1) ?? '');
    expect(global.pathname).toBe('/api/v1/public/newsletter/unsubscribe');
    expect(
        verifyUnsubscribeToken({ secret, token: global.searchParams.get('token') ?? '' })
    ).toMatchObject({ subscriberId: first.id });

    render.mockClear();
    expect(
        (
            await worker.processBatch({
                campaignId: manual.id,
                deliveryIds: (await rows(manual.id)).map(({ id }) => id)
            })
        ).data?.delivered
    ).toBe(2);
    expect(render.mock.calls.map(([message]) => message.scheduleOptOut)).toEqual([
        undefined,
        undefined
    ]);

    expect(await optOut(late.id, q.schedule.id)).toMatchObject({ data: { status: 'opted_out' } });
    const qBatch = {
        campaignId: qEdition.id,
        deliveryIds: (await rows(qEdition.id)).map(({ id }) => id)
    };
    const unavailableTransport = vi.fn().mockRejectedValue(new Error('Brevo unavailable'));
    const failingWorker = new NewsletterDeliveryService({}, { sendBatchFn: unavailableTransport });
    for (let attempt = 0; attempt < 3; attempt++) {
        expect((await failingWorker.processBatch(qBatch)).error?.message).toContain(
            'Brevo unavailable'
        );
    }
    expect(unavailableTransport).toHaveBeenCalledTimes(3);
    expect(await failingWorker.bulkMarkFailed({ ...qBatch, reason: 'Retries exhausted' })).toEqual({
        data: 1
    });
    expect(new Map((await rows(qEdition.id)).map((row) => [row.subscriberId, row.status]))).toEqual(
        new Map([
            [first.id, 'failed'],
            [late.id, 'skipped']
        ])
    );
});

it.each([
    'unsubscribed',
    'bounced',
    'complained'
] as const)('does not change global %s status on confirm or revert', async (status) => {
    const db = getServiceTestDb();
    const id = crypto.randomUUID();
    const email = `${id}@example.test`;
    await db.insert(users).values({ id, email, displayName: 'Terminal fixture' });
    const { schedule } = await scheduleFixture({ creatorId: id, patch: { state: 'ended' } });
    const subscriberId = crypto.randomUUID();
    await db.insert(subscribers).values({ id: subscriberId, userId: id, email, status });
    const secret = 'fixture-key';
    const service = new NewsletterScheduleOptOutService({ secret });
    const token = generateScheduleOptOutToken({
        subscriberId,
        scheduleId: schedule.id,
        channel: 'email',
        secret
    });
    const actor = { id, roles: [], permissions: [] };
    const read = () => db.select().from(subscribers).where(eq(subscribers.id, subscriberId));
    const before = await read();

    expect(await service.optOutByToken({ token })).toMatchObject({ data: { status: 'opted_out' } });
    expect(await read()).toEqual(before);
    expect(await service.revertOwn({ actor, scheduleId: schedule.id })).toEqual({
        data: { status: 'reverted' }
    });
    expect(await read()).toEqual(before);
});
