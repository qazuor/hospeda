import {
    newsletterCampaignDeliveries,
    newsletterCampaigns,
    newsletterSubscribers,
    users
} from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { getDefaultCampaignService } from '../../../src/routes/newsletter/admin/_singletons';
import { adminSendCampaignRoute } from '../../../src/routes/newsletter/admin/campaign-actions';
import {
    adminCreateCampaignRoute,
    adminResolvePreviewCampaignRoute,
    adminUpdateCampaignRoute
} from '../../../src/routes/newsletter/admin/campaigns';
import type { AppBindings } from '../../../src/types';
import { testDb } from '../../e2e/setup/test-database';

const { enqueueBatches } = vi.hoisted(() => ({
    enqueueBatches: vi.fn(async () => ({ data: { jobsEnqueued: 1 } }))
}));
vi.mock('../../../src/services/newsletter/delivery-factory', () => ({
    getNewsletterDeliveryService: () => ({ enqueueBatches })
}));
vi.mock('../../../src/utils/env', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/utils/env')>();
    return {
        ...actual,
        env: {
            ...actual.env,
            HOSPEDA_NEWSLETTER_WEEKLY_CAP: 1,
            HOSPEDA_NEWSLETTER_HMAC_SECRET: 'manual-cap-test-hmac-secret-only'
        }
    };
});

beforeAll(async () => testDb.setup());
afterAll(async () => testDb.teardown());

it.each([
    'create',
    'update',
    'preview',
    'send'
] as const)('rejects What’s New in manual campaign %s with a specific HTTP 400', async (operation) => {
    const db = testDb.getDb();
    const [creator] = await db
        .insert(users)
        .values({
            displayName: 'Manual source fixture',
            email: `manual-source-${operation}@example.test`,
            emailVerified: true
        })
        .returning();
    if (!creator) throw new Error('Missing creator');
    const blockKey = 'news-block';
    const bodyJson = {
        type: 'doc',
        content: [
            {
                type: 'dynamicBlock',
                attrs: {
                    blockKey,
                    config: JSON.stringify({
                        blockKey,
                        entityType: 'WHATS_NEW',
                        source: 'published_since_last_edition',
                        count: 1,
                        params: {},
                        minItems: 1,
                        ifBelowMin: 'skip_run',
                        excludeRecentEditions: 0,
                        fillWithRepeats: false
                    })
                }
            }
        ]
    };
    const [draft] = await db
        .insert(newsletterCampaigns)
        .values({
            title: 'Draft',
            subject: 'Draft',
            createdBy: creator.id,
            localeFilter: 'es',
            bodyJson: operation === 'update' ? { type: 'doc', content: [] } : bodyJson
        })
        .returning();
    if (!draft) throw new Error('Missing draft');
    const app = new Hono<AppBindings>();
    app.use('*', async (c, next) => {
        c.set('actor', {
            id: creator.id,
            emailVerified: true,
            roles: [RoleEnum.ADMIN],
            permissions: [
                PermissionEnum.ACCESS_PANEL_ADMIN,
                PermissionEnum.NEWSLETTER_CAMPAIGN_WRITE,
                PermissionEnum.NEWSLETTER_CAMPAIGN_SEND
            ]
        });
        await next();
    });
    const routes = {
        create: adminCreateCampaignRoute,
        update: adminUpdateCampaignRoute,
        preview: adminResolvePreviewCampaignRoute,
        send: adminSendCampaignRoute
    };
    app.route('/', routes[operation]);
    const path = `/campaigns${operation === 'create' ? '' : `/${draft.id}`}${operation === 'preview' ? '/resolve-preview' : operation === 'send' ? '/send' : ''}`;

    const response = await app.request(path, {
        method: operation === 'update' ? 'PATCH' : 'POST',
        headers: { 'user-agent': 'vitest', 'content-type': 'application/json' },
        body: JSON.stringify(
            operation === 'create'
                ? { title: 'Manual', subject: 'Manual', localeFilter: 'es', bodyJson }
                : operation === 'update'
                  ? { bodyJson }
                  : {}
        )
    });

    expect.soft(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
        error: { code: 'WHATS_NEW_TEMPLATE_ONLY', reason: 'WHATS_NEW_TEMPLATE_ONLY' }
    });
});

it('uses the API weekly cap of one for both estimating and sending a manual draft', async () => {
    const db = testDb.getDb();
    const [creator] = await db
        .insert(users)
        .values({
            displayName: 'Manual cap fixture',
            email: 'manual-cap-creator@example.test',
            emailVerified: true
        })
        .returning();
    if (!creator) throw new Error('Missing creator');
    const [subscriber] = await db
        .insert(newsletterSubscribers)
        .values({
            email: 'manual-cap-reader@example.test',
            status: 'active',
            locale: 'es',
            channel: 'email'
        })
        .returning();
    const [prior, draft] = await db
        .insert(newsletterCampaigns)
        .values(
            ['Prior', 'Next'].map((title) => ({
                title,
                subject: title,
                bodyJson: { type: 'doc', content: [] },
                createdBy: creator.id,
                localeFilter: 'es' as const
            }))
        )
        .returning();
    if (!subscriber || !prior || !draft) throw new Error('Missing newsletter fixtures');
    await db.insert(newsletterCampaignDeliveries).values({
        subscriberId: subscriber.id,
        campaignId: prior.id,
        channel: 'email',
        status: 'delivered',
        deliveredAt: new Date()
    });
    const actor = {
        id: creator.id,
        roles: [RoleEnum.ADMIN],
        permissions: [
            PermissionEnum.NEWSLETTER_CAMPAIGN_VIEW,
            PermissionEnum.NEWSLETTER_CAMPAIGN_SEND
        ]
    };
    const service = await getDefaultCampaignService();

    const estimate = await service.getAudienceEstimate(actor, { id: draft.id });
    const result = await service.send(actor, { id: draft.id });

    expect.soft(estimate.data).toEqual({ eligible: 0, softCapped: 1, totalCandidates: 1 });
    expect(result.data).toMatchObject({ enqueued: 0, softcapped: 1 });
    expect(enqueueBatches).not.toHaveBeenCalled();
});
