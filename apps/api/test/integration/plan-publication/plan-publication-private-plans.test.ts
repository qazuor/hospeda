/**
 * HOS-3492 (AC-17.2, AC-17.3): publishing a public plan version carries what is new to the
 * private plans based on it. Every case rolls back, the emptied catalog included, but the one
 * that needs real commits, which restores the production catalog.
 */
import {
    addonProducts,
    addons,
    addonVersionLimits,
    addonVersions,
    asc,
    count,
    type DrizzleClient,
    eq,
    getDb,
    inArray,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions,
    subscriptions
} from '@repo/db';
import {
    type CreateAuditLogEntry,
    PermissionEnum,
    UNLIMITED_LIMIT_VALUE,
    VerticalEnum
} from '@repo/schemas';
import { createPrivatePlan } from '@repo/service-core';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { seedAgreement } from '../../../../../packages/service-core/test/integration/services/agreement-fixtures';
import { initApp } from '../../../src/app';
import {
    __resetAuditLogPersisterForTests,
    registerAuditLogPersister
} from '../../../src/utils/audit-logger';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders } from '../billing-subscription/revocation-route-fixtures';
import { withCompositionRollback } from '../billing-subscription/succession-wiring-fixtures';
import {
    insertPlan,
    insertVersion,
    previewBody,
    previewUrl,
    publishBody,
    publishUrl,
    restoreProductionPlanCatalog,
    superAdmin,
    truncatePlanCatalog
} from './plan-publication.helpers.js';

const PHOTOS = 'max_photos_per_venue';
const EVENTS = 'max_venue_active_events';
const NEW_FEATURE = 'venue_event_stats';
const REASON = 'The agreement was priced without this feature';
const metered = (planQuota: number) => ({ key: 'respond_reviews', planQuota, trialQuota: 3 });

/** One feature more, one quota and one limit up; one feature gone and one limit down. */
const NEXT = {
    rank: 11,
    entitlements: [{ key: 'publish_venue' }, metered(20), { key: NEW_FEATURE }],
    limits: [
        { key: PHOTOS, value: 25 },
        { key: EVENTS, value: 1 }
    ]
};
/** What the private plan stores before and after that launch. */
const PRIVATE_BEFORE = {
    entitlements: [
        { key: 'manage_venue_events', planQuota: null, trialQuota: null },
        { key: 'publish_venue', planQuota: null, trialQuota: null },
        { key: 'respond_reviews', planQuota: 8, trialQuota: 0 }
    ],
    limits: [
        { key: PHOTOS, value: 10 },
        { key: EVENTS, value: 2 }
    ]
};
const PRIVATE_AFTER = {
    entitlements: [
        ...PRIVATE_BEFORE.entitlements.slice(0, 2),
        { key: 'respond_reviews', planQuota: 20, trialQuota: 0 },
        { key: NEW_FEATURE, planQuota: null, trialQuota: null }
    ],
    limits: [
        { key: PHOTOS, value: 25 },
        { key: EVENTS, value: 2 }
    ]
};

let app: ReturnType<typeof initApp>;
const audits: CreateAuditLogEntry[] = [];
const seededAddons: string[] = [];

/** Run one case over an empty catalog, and undo all of it. */
const inCatalog = (run: (tx: DrizzleClient) => Promise<void>) =>
    withCompositionRollback(async (tx) => {
        await truncatePlanCatalog();
        await run(tx);
    });

/** An add-on version on sale for venues that sums photos. */
async function seedPhotosAddon(value: number): Promise<string> {
    const addonId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    seededAddons.push(addonId);
    await getDb()
        .insert(addons)
        .values({ id: addonId, slug: `launch-${addonId}`, name: 'Photos' });
    await getDb().transaction(async (tx) => {
        await tx.insert(addonVersions).values({
            id: versionId,
            addonId,
            validity: 'WHILE_SUBSCRIPTION_ALIVE',
            scopeType: 'LISTING'
        });
        await tx
            .insert(addonVersionLimits)
            .values({ addonVersionId: versionId, key: PHOTOS, value });
    });
    await getDb()
        .insert(addonProducts)
        .values({
            addonId,
            versionId,
            price: 1000,
            currency: 'ARS',
            chargeKind: 'UNA_VEZ',
            cycle: null,
            compatibleVerticals: ['venue']
        });
    return versionId;
}

/** A public venue plan and a private one based on its current version. */
async function seedPlans(
    input: {
        readonly photos?: number;
        readonly complementPhotos?: number;
        readonly rank?: number;
    } = {}
) {
    const planId = await insertPlan({ vertical: 'venue', slug: `base-${crypto.randomUUID()}` });
    const versionId = await insertVersion({
        planId,
        vertical: 'venue',
        rank: input.rank ?? 10,
        sellable: true,
        current: true,
        entitlements: [{ key: 'manage_venue_events' }, { key: 'publish_venue' }, metered(4)],
        limits: [
            { key: PHOTOS, value: 10 },
            { key: EVENTS, value: 2 }
        ]
    });
    const complements =
        input.complementPhotos === undefined
            ? []
            : [{ addonVersionId: await seedPhotosAddon(input.complementPhotos), quantity: 1 }];
    const created = await createPrivatePlan({
        actor: {
            id: crypto.randomUUID(),
            roles: [],
            permissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS]
        },
        input: {
            vertical: VerticalEnum.VENUE,
            name: 'Hotel group',
            slug: `private-${crypto.randomUUID().slice(0, 8)}`,
            basePlanVersionId: versionId,
            entitlements: [
                { key: 'manage_venue_events' },
                { key: 'publish_venue' },
                { key: 'respond_reviews', planQuota: 8 }
            ],
            limits: [
                { key: PHOTOS, value: input.photos ?? 10 },
                { key: EVENTS, value: 2 }
            ],
            inheritsTouristVip: false,
            complements
        }
    });
    return { planId, privatePlanId: created.planId, privateVersionId: created.planVersionId };
}

async function stored(planVersionId: string) {
    const db = getDb();
    return {
        entitlements: await db
            .select({
                key: planVersionEntitlements.key,
                planQuota: planVersionEntitlements.planQuota,
                trialQuota: planVersionEntitlements.trialQuota
            })
            .from(planVersionEntitlements)
            .where(eq(planVersionEntitlements.planVersionId, planVersionId))
            .orderBy(asc(planVersionEntitlements.key)),
        limits: await db
            .select({ key: planVersionLimits.key, value: planVersionLimits.value })
            .from(planVersionLimits)
            .where(eq(planVersionLimits.planVersionId, planVersionId))
            .orderBy(asc(planVersionLimits.key))
    };
}

async function versionsOf(planId: string): Promise<number> {
    const [row] = await getDb()
        .select({ total: count() })
        .from(planVersions)
        .where(eq(planVersions.planId, planId));
    return row?.total ?? 0;
}

async function post(url: string, body: string) {
    const response = await app.request(url, { method: 'POST', headers: superAdmin, body });
    return { status: response.status, json: await response.json() };
}
const publish = (planId: string, overrides: Record<string, unknown> = {}) =>
    post(publishUrl({ planId }), publishBody({ overrides: { ...NEXT, ...overrides } }));

beforeAll(async () => {
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    await testDb.setup();
    validateApiEnv();
    app = initApp();
});
afterEach(() => {
    audits.length = 0;
    __resetAuditLogPersisterForTests();
});
afterAll(async () => {
    await testDb.teardown();
    vi.unstubAllEnvs();
});

describe('publishing a public plan with private plans based on it (HOS-2211, D45)', () => {
    it('AC-17.2: carries the additions and the raises, and never takes anything away', async () => {
        await inCatalog(async () => {
            const { planId, privatePlanId, privateVersionId } = await seedPlans();
            expect(await stored(privateVersionId)).toEqual(PRIVATE_BEFORE);
            registerAuditLogPersister((record) => audits.push(record));

            const result = await publish(planId);

            expect(result.status, JSON.stringify(result.json)).toBe(201);
            expect(await stored(privateVersionId)).toEqual(PRIVATE_AFTER);
            // In place: the private plan gains no version.
            expect(await versionsOf(privatePlanId)).toBe(1);
            const audit = audits.find(({ eventType }) => eventType === 'billing.mutation');
            expect(audit?.data).toMatchObject({ metadata: { includePrivatePlans: true } });
        });
    });

    it("AC-17.2: the customer's next request sees what was added", async () => {
        await inCatalog(async (tx) => {
            const { childIds, userId } = await seedAgreement({ tx });
            const [child] = await tx
                .select({ originPlanId: plans.originPlanId })
                .from(subscriptions)
                .innerJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
                .innerJoin(plans, eq(plans.id, planVersions.planId))
                .where(eq(subscriptions.id, childIds[0] as string));
            const planId = child?.originPlanId as string;
            await insertVersion({
                planId,
                vertical: 'venue',
                rank: 10,
                sellable: true,
                current: true
            });
            // The two bootstrap plans every effective set reads.
            for (const role of ['floor', 'pre_trial']) {
                await insertVersion({
                    planId: await insertPlan({ vertical: 'venue', slug: role, role }),
                    vertical: 'venue',
                    rank: 0,
                    sellable: false,
                    current: true
                });
            }
            const seen = async () => {
                const response = await app.request(
                    '/api/v1/protected/users/me/effective-set?vertical=venue',
                    { headers: actorHeaders({ id: userId, role: 'HOST', permissions: [] }) }
                );
                expect(response.status).toBe(200);
                return JSON.stringify((await response.json()).data);
            };
            expect(await seen()).not.toContain(NEW_FEATURE);
            const preview = await post(previewUrl({ planId }), previewBody({ overrides: NEXT }));
            expect(preview.json.data.privatePlans.agreementsToNotify).toBe(1);

            expect((await publish(planId)).status).toBe(201);

            expect(await seen()).toContain(NEW_FEATURE);
        });
    });

    it('AC-17.2: publishes nothing when a private plan cannot take the launch', async () => {
        await inCatalog(async () => {
            // 10 of its own plus this stays below "unlimited"; 25 plus this does not.
            const { planId, privateVersionId } = await seedPlans({
                complementPhotos: UNLIMITED_LIMIT_VALUE - 20
            });
            const before = await stored(privateVersionId);

            const result = await publish(planId);

            expect(result.json.error?.reason).toBe('PRIVATE_PLAN_INVALID_VALUES');
            expect(result.status).toBeLessThan(500);
            expect(await versionsOf(planId)).toBe(1);
            const [current] = await getDb()
                .select({ rank: planVersions.rank, current: planVersions.current })
                .from(planVersions)
                .where(eq(planVersions.planId, planId));
            expect(current).toEqual({ rank: 10, current: true });
            expect(await stored(privateVersionId)).toEqual(before);
        });
    });

    it('AC-17.2: the failed launch and the publication are one real transaction', async () => {
        await truncatePlanCatalog();
        try {
            const reached = await seedPlans({ complementPhotos: UNLIMITED_LIMIT_VALUE - 20 });
            const before = await stored(reached.privateVersionId);

            const result = await publish(reached.planId);

            expect(result.json.error?.reason).toBe('PRIVATE_PLAN_INVALID_VALUES');
            expect(await versionsOf(reached.planId)).toBe(1);
            expect(await stored(reached.privateVersionId)).toEqual(before);

            const { planId, privateVersionId } = await seedPlans({ rank: 12 });
            expect((await publish(planId, { rank: 13 })).status).toBe(201);
            expect(await versionsOf(planId)).toBe(2);
            expect(await stored(privateVersionId)).toEqual(PRIVATE_AFTER);
        } finally {
            await getDb().delete(addonProducts).where(inArray(addonProducts.addonId, seededAddons));
            await restoreProductionPlanCatalog();
        }
    });

    it('AC-17.3: leaves the private plans out with a reason, which is audited', async () => {
        await inCatalog(async () => {
            const { planId, privateVersionId } = await seedPlans();
            registerAuditLogPersister((record) => audits.push(record));

            const result = await publish(planId, {
                includePrivatePlans: false,
                excludePrivatePlansReason: `  ${REASON}  `
            });

            expect(result.status, JSON.stringify(result.json)).toBe(201);
            expect(await versionsOf(planId)).toBe(2);
            expect(await stored(privateVersionId)).toEqual(PRIVATE_BEFORE);
            const audit = audits.find(({ eventType }) => eventType === 'billing.mutation');
            expect(audit?.data).toMatchObject({
                metadata: { includePrivatePlans: false, excludePrivatePlansReason: REASON }
            });
        });
    });

    it.each([
        ['no reason', undefined],
        ['a blank reason', '            '],
        ['a reason that is too short', 'too short']
    ])('AC-17.3: answers 400 and publishes nothing with %s', async (_name, reason) => {
        await inCatalog(async () => {
            const { planId, privateVersionId } = await seedPlans();

            const result = await publish(planId, {
                includePrivatePlans: false,
                excludePrivatePlansReason: reason
            });

            expect(result.status).toBe(400);
            expect(result.json.error.code).toBe('VALIDATION_ERROR');
            expect(await versionsOf(planId)).toBe(1);
            expect(await stored(privateVersionId)).toEqual(PRIVATE_BEFORE);
        });
    });

    it('respects an own limit of 0, which does not rise (owner decision, 2026-12-26)', async () => {
        await inCatalog(async () => {
            const { planId, privateVersionId } = await seedPlans({ photos: 0 });

            expect((await publish(planId)).status).toBe(201);

            const { limits } = await stored(privateVersionId);
            expect(limits.find(({ key }) => key === PHOTOS)).toEqual({ key: PHOTOS, value: 0 });
        });
    });

    it('previews who is reached and what is added, and writes nothing', async () => {
        await inCatalog(async () => {
            const { planId, privatePlanId, privateVersionId } = await seedPlans({
                complementPhotos: 40
            });
            // A private plan of another public plan is not reached.
            await seedPlans({ rank: 12 });
            const before = await stored(privateVersionId);

            const result = await post(previewUrl({ planId }), previewBody({ overrides: NEXT }));

            expect(result.status, JSON.stringify(result.json)).toBe(201);
            expect(result.json.data.privatePlans).toEqual({
                affectedPlans: [{ planId: privatePlanId, name: 'Hotel group' }],
                // The public value: this plan stores 65 photos with its complement.
                additions: [
                    { kind: 'FEATURE', key: 'respond_reviews', value: 20 },
                    { kind: 'FEATURE', key: NEW_FEATURE, value: null },
                    { kind: 'LIMIT', key: PHOTOS, value: 25 }
                ],
                agreementsToNotify: 0
            });
            expect(await stored(privateVersionId)).toEqual(before);
            expect(await versionsOf(planId)).toBe(1);
        });
    });

    it('previews no addition a private plan already has, and nobody without additions', async () => {
        await inCatalog(async () => {
            // 30 photos of its own: the public raise to 25 leaves it as it is.
            const { planId } = await seedPlans({ photos: 30 });
            const preview = async (overrides: Record<string, unknown>) =>
                (await post(previewUrl({ planId }), previewBody({ overrides }))).json.data
                    .privatePlans;

            expect((await preview(NEXT)).additions.map(({ key }: { key: string }) => key)).toEqual([
                'respond_reviews',
                NEW_FEATURE
            ]);
            const onlyPhotos = { rank: 11, limits: [{ key: PHOTOS, value: 25 }] };
            const nobody = { affectedPlans: [], additions: [], agreementsToNotify: 0 };
            expect(await preview(onlyPhotos)).toEqual(nobody);
            expect(await preview({ rank: 11 })).toEqual(nobody);
        });
    });
});
