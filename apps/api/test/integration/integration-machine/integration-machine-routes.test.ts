/**
 * HOS-2780 PR 4: the machine tier against PostgreSQL through the real app.
 *
 * - AC-16 (feed): 401 without a key and with a wrong one, 403 for an inactive client
 *   and for a missing scope, 400 on bad params, only subscribed non-quarantined
 *   types, `after`/`limit`/`hasMore`/`nextAfter`, and the previous key accepted during
 *   its grace period and refused after it. The body is the contract shape, with no
 *   `{ success, data }` envelope.
 * - AC-18 (catalog): only sellable current plans, `plans: []` for a vertical that
 *   sells nothing, `trialDays` from the trial plan and null for partner, live addons
 *   only, and 304 on a matching `If-None-Match`.
 */
import { randomUUID } from 'node:crypto';
import {
    addonProducts,
    addons,
    addonVersions,
    eq,
    getDb,
    integrationClients,
    integrationEventModel
} from '@repo/db';
import {
    type IntegrationCatalog,
    IntegrationCatalogSchema,
    IntegrationFeedResponseSchema,
    PermissionEnum,
    RoleEnum,
    TRIAL_PLAN_ROLE
} from '@repo/schemas';
import {
    type Actor,
    createIntegrationClient,
    type IntegrationClientServiceDeps,
    type IntegrationEventDraft,
    insertIntegrationEvents,
    rotateIntegrationClientKey
} from '@repo/service-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { integrationVault } from '../../../src/utils/integration-vault';
import { testDb } from '../../e2e/setup/test-database';
import {
    FIXTURE_PRICE,
    insertPlan,
    insertVersion,
    restoreProductionPlanCatalog,
    truncatePlanCatalog
} from '../plan-publication/plan-publication.helpers.js';

const KEY_HEADER = 'x-hospeda-integration-key';
const baseHeaders = { 'User-Agent': 'vitest' };

const admin = {
    id: randomUUID(),
    roles: [RoleEnum.SUPER_ADMIN],
    permissions: [PermissionEnum.INTEGRATION_CLIENT_VIEW, PermissionEnum.INTEGRATION_CLIENT_MANAGE]
} as Actor;
const deps: IntegrationClientServiceDeps = {
    vault: integrationVault,
    clock: { now: () => new Date() },
    nodeEnv: 'test'
};
const suffix = randomUUID().slice(0, 8);
let app: ReturnType<typeof initApp>;
let previousMasterKey: string | undefined;

async function newClient(input: {
    readonly name: string;
    readonly scopes: readonly string[];
    readonly active?: boolean;
}) {
    return createIntegrationClient({
        actor: admin,
        deps,
        input: {
            slug: `machine-${input.name}-${suffix}`,
            name: input.name,
            webhookUrl: null,
            eventTypes: ['user.created'],
            scopes: input.scopes,
            active: input.active ?? true
        }
    });
}

function userDraft(input: {
    readonly type?: 'user.created' | 'user.updated';
    readonly email?: string;
}): IntegrationEventDraft {
    const userId = randomUUID();
    const type = input.type ?? 'user.created';
    const now = new Date();
    return {
        type,
        occurredAt: now,
        subject: { userId, vertical: null },
        naturalKey: `${type}:machine:${userId}`,
        data: {
            userId,
            email: input.email ?? `machine-${userId}@example.com`,
            displayName: null,
            firstName: null,
            lastName: null,
            phones: { mobile: null, whatsapp: null, work: null, home: null },
            city: null,
            region: null,
            createdAt: now.toISOString()
        }
    } as IntegrationEventDraft;
}

function get(path: string, key?: string, extra: Record<string, string> = {}) {
    return app.request(path, {
        headers: { ...baseHeaders, ...(key ? { [KEY_HEADER]: key } : {}), ...extra }
    });
}

beforeAll(async () => {
    previousMasterKey = process.env.HOSPEDA_INTEGRATION_VAULT_MASTER_KEY;
    process.env.HOSPEDA_INTEGRATION_VAULT_MASTER_KEY =
        'integration-machine-test-master-key-0123456789';
    validateApiEnv();
    await testDb.setup();
    app = initApp();
});

afterAll(async () => {
    if (previousMasterKey === undefined) delete process.env.HOSPEDA_INTEGRATION_VAULT_MASTER_KEY;
    else process.env.HOSPEDA_INTEGRATION_VAULT_MASTER_KEY = previousMasterKey;
    validateApiEnv();
    await testDb.teardown();
});

describe('GET /api/v1/integrations/events (AC-16)', () => {
    it('authenticates, filters, paginates and honours the key grace period', async () => {
        // Arrange
        const feed = await newClient({ name: 'feed', scopes: ['events:read'] });
        const inactive = await newClient({ name: 'off', scopes: ['events:read'], active: false });
        const catalogOnly = await newClient({ name: 'cat', scopes: ['catalog:read'] });
        const base = await integrationEventModel.readMaxSeq();
        await insertIntegrationEvents({
            drafts: [
                userDraft({}),
                userDraft({ type: 'user.updated' }),
                userDraft({ email: '' }),
                userDraft({}),
                userDraft({})
            ]
        });
        const url = (query: string) => `/api/v1/integrations/events?${query}`;

        // Act + Assert: authentication and authorization.
        expect((await get(url('after=0'))).status).toBe(401);
        expect((await get(url('after=0'), 'not-a-real-key')).status).toBe(401);
        const off = await get(url('after=0'), inactive.apiKey);
        expect(off.status).toBe(403);
        expect(((await off.json()) as { error: { code: string } }).error.code).toBe('FORBIDDEN');
        expect((await get(url('after=0'), catalogOnly.apiKey)).status).toBe(403);

        // Act + Assert: bad params.
        for (const query of ['limit=0', 'limit=501', 'after=-1', 'after=abc']) {
            expect((await get(url(query), feed.apiKey)).status, query).toBe(400);
        }

        // Act: two pages of two.
        const first = await get(url(`after=${base}&limit=2`), feed.apiKey);
        expect(first.status).toBe(200);
        const page1 = IntegrationFeedResponseSchema.parse(await first.json());
        const page2 = IntegrationFeedResponseSchema.parse(
            await (await get(url(`after=${page1.nextAfter}&limit=2`), feed.apiKey)).json()
        );

        // Assert: three live user.created events, ascending; no user.updated, no quarantined.
        const served = [...page1.events, ...page2.events];
        expect(page1.events).toHaveLength(2);
        expect(page1.hasMore).toBe(true);
        expect(page1.nextAfter).toBe(page1.events[1]?.seq);
        expect(page2.events).toHaveLength(1);
        expect(page2.hasMore).toBe(false);
        expect(served.map((event) => event.type)).toEqual([
            'user.created',
            'user.created',
            'user.created'
        ]);
        const seqs = served.map((event) => event.seq);
        expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
        expect(seqs.every((seq) => seq > base)).toBe(true);
        // An empty page sends `after` back as is.
        const empty = IntegrationFeedResponseSchema.parse(
            await (await get(url(`after=${page2.nextAfter}`), feed.apiKey)).json()
        );
        expect(empty).toEqual({ events: [], nextAfter: page2.nextAfter, hasMore: false });

        // Act: rotate the key with a grace period.
        const rotated = await rotateIntegrationClientKey({
            actor: admin,
            deps,
            id: feed.client.id,
            input: { graceHours: 1 }
        });

        // Assert: both keys work during the grace period.
        expect((await get(url('after=0&limit=1'), feed.apiKey)).status).toBe(200);
        expect((await get(url('after=0&limit=1'), rotated.apiKey)).status).toBe(200);

        // Act: the grace period ends.
        await getDb()
            .update(integrationClients)
            .set({ previousApiKeyExpiresAt: new Date(Date.now() - 1000) })
            .where(eq(integrationClients.id, feed.client.id));

        // Assert: only the new key works.
        expect((await get(url('after=0&limit=1'), feed.apiKey)).status).toBe(401);
        expect((await get(url('after=0&limit=1'), rotated.apiKey)).status).toBe(200);
    });
});

describe('GET /api/v1/integrations/catalog (AC-18)', () => {
    afterAll(async () => {
        await restoreProductionPlanCatalog();
    });

    it('serves sellable current plans, trial days, live addons and a 304 on a matching ETag', async () => {
        // Arrange
        await truncatePlanCatalog();
        const lodging = await insertPlan({ vertical: 'accommodation', slug: `lodging-${suffix}` });
        const lodgingVersion = await insertVersion({
            planId: lodging,
            vertical: 'accommodation',
            rank: 1,
            sellable: true,
            current: true,
            billingCycles: ['monthly', 'annual']
        });
        const hidden = await insertPlan({ vertical: 'accommodation', slug: `hidden-${suffix}` });
        await insertVersion({
            planId: hidden,
            vertical: 'accommodation',
            rank: 2,
            sellable: false,
            current: true
        });
        const lodgingTrial = await insertPlan({
            vertical: 'accommodation',
            slug: `lodging-trial-${suffix}`,
            role: TRIAL_PLAN_ROLE
        });
        await insertVersion({
            planId: lodgingTrial,
            vertical: 'accommodation',
            rank: 0,
            sellable: false,
            current: true,
            trialDays: 14
        });
        const partner = await insertPlan({ vertical: 'partner', slug: `partner-${suffix}` });
        await insertVersion({
            planId: partner,
            vertical: 'partner',
            rank: 1,
            sellable: true,
            current: true,
            billingCycles: ['annual']
        });
        const partnerTrial = await insertPlan({
            vertical: 'partner',
            slug: `partner-trial-${suffix}`,
            role: TRIAL_PLAN_ROLE
        });
        await insertVersion({
            planId: partnerTrial,
            vertical: 'partner',
            rank: 0,
            sellable: false,
            current: true,
            trialDays: 30
        });
        const db = getDb();
        const [addon] = await db
            .insert(addons)
            .values({ slug: `boost-${suffix}`, name: 'Boost' })
            .returning({ id: addons.id });
        if (!addon) throw new Error('no addon');
        const [version] = await db
            .insert(addonVersions)
            .values({
                addonId: addon.id,
                validity: 'WHILE_SUBSCRIPTION_ALIVE',
                scopeType: 'LISTING'
            })
            .returning({ id: addonVersions.id });
        if (!version) throw new Error('no addon version');
        await db.insert(addonProducts).values([
            {
                versionId: version.id,
                addonId: addon.id,
                price: 5000,
                currency: 'ARS',
                chargeKind: 'PERIODICO',
                cycle: 'monthly',
                compatibleVerticals: ['accommodation']
            },
            {
                versionId: version.id,
                addonId: addon.id,
                price: 9000,
                currency: 'ARS',
                chargeKind: 'UNA_VEZ',
                cycle: null,
                compatibleVerticals: ['accommodation'],
                retiredAt: new Date()
            }
        ]);
        const client = await newClient({ name: 'catalog', scopes: ['catalog:read'] });
        const eventsOnly = await newClient({ name: 'events', scopes: ['events:read'] });

        // Act
        const response = await get('/api/v1/integrations/catalog', client.apiKey);
        const forbidden = await get('/api/v1/integrations/catalog', eventsOnly.apiKey);

        // Assert
        expect(forbidden.status).toBe(403);
        expect(response.status).toBe(200);
        const etag = response.headers.get('etag');
        expect(etag).toMatch(/^"[0-9a-f]{64}"$/);
        const catalog: IntegrationCatalog = IntegrationCatalogSchema.parse(await response.json());
        const byVertical = new Map<string, (typeof catalog.verticals)[number]>(
            catalog.verticals.map((entry) => [entry.vertical, entry])
        );
        expect([...byVertical.keys()]).toEqual([
            'accommodation',
            'venue',
            'experience',
            'tourist',
            'partner'
        ]);
        const lodgingEntry = byVertical.get('accommodation');
        expect(lodgingEntry?.trialDays).toBe(14);
        expect(lodgingEntry?.plans.map((plan) => plan.planVersionId)).toEqual([lodgingVersion]);
        expect(lodgingEntry?.plans[0]?.options).toEqual([
            expect.objectContaining({
                billingCycle: 'monthly',
                cycleMonths: 1,
                amountMinor: FIXTURE_PRICE,
                currency: 'ARS'
            }),
            expect.objectContaining({
                billingCycle: 'annual',
                cycleMonths: 12,
                amountMinor: FIXTURE_PRICE,
                currency: 'ARS'
            })
        ]);
        expect(byVertical.get('venue')?.plans).toEqual([]);
        expect(byVertical.get('partner')?.trialDays).toBeNull();
        expect(byVertical.get('partner')?.plans).toHaveLength(1);
        const boost = catalog.addons.filter((entry) => entry.slug === `boost-${suffix}`);
        expect(boost).toEqual([
            {
                addonId: addon.id,
                slug: `boost-${suffix}`,
                name: 'Boost',
                chargeKind: 'PERIODICO',
                cycle: 'monthly',
                priceMinor: 5000,
                currency: 'ARS',
                compatibleVerticals: ['accommodation']
            }
        ]);

        // Act + Assert: conditional request.
        const notModified = await get('/api/v1/integrations/catalog', client.apiKey, {
            'If-None-Match': etag ?? ''
        });
        expect(notModified.status).toBe(304);
        expect(await notModified.text()).toBe('');
        const stale = await get('/api/v1/integrations/catalog', client.apiKey, {
            'If-None-Match': '"stale"'
        });
        expect(stale.status).toBe(200);
        expect(stale.headers.get('etag')).toBe(etag);
    });
});
