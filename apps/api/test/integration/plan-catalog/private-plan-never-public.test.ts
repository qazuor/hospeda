import { CoverageSourceSchema } from '@repo/billing-verticals-contract';
import {
    and,
    billingOptions,
    eq,
    getDb,
    or,
    partners,
    permanentGrants,
    planCatalogModel,
    planMigrations,
    plans,
    planVersions
} from '@repo/db';
import { PermissionEnum, VerticalEnum } from '@repo/schemas';
import { evaluateTrialStart, resolveTrialValues } from '@repo/verticals';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { collectFoldableSources } from '../../../../../packages/verticals/src/effective-set/resolve-effective-set';
import { resolveSubscribeDestination } from '../../../../../packages/verticals/src/publication/subscribe-destination';
import { initApp } from '../../../src/app';
import {
    type GetPlanPricesResult,
    getPlanPricesTool
} from '../../../src/mcp/tools/plan/get-plan-prices';
import { runTool } from '../../../src/mcp/tools/run-tool';
import { readIntegrationCatalog } from '../../../src/routes/integration-machine/integration-catalog';
import { previewPartnerBillingSetup } from '../../../src/services/partner-billing-setup/partner-billing-setup.service';
import { validateApiEnv } from '../../../src/utils/env';
import { buildTrialStartReader } from '../../../src/utils/listing-publication/trial-start-reader';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    PRICE_PATH,
    previewPath,
    seedActor
} from '../billing-price/cycle-price-fixtures';
import {
    BASE_CONTENT,
    FIXTURE_PRICE,
    publishUrl
} from '../plan-publication/plan-publication.helpers';

let app: ReturnType<typeof initApp>;
let actorId: string;
const origin = crypto.randomUUID();
const privatePlan = crypto.randomUUID();
const privateVersion = crypto.randomUUID();

async function privateVersionFor(vertical: string) {
    const [base] = await getDb()
        .select()
        .from(plans)
        .where(and(eq(plans.vertical, vertical), eq(plans.visibility, 'PUBLIC')))
        .limit(1);
    if (!base) throw new Error('Missing public origin');
    const planId = crypto.randomUUID();
    const id = crypto.randomUUID();
    await getDb().insert(plans).values({
        id: planId,
        vertical,
        slug: planId,
        name: 'Private reader probe',
        visibility: 'PRIVATE',
        originPlanId: base.id
    });
    await getDb().insert(planVersions).values({
        id,
        planId,
        vertical,
        visibility: 'PRIVATE',
        rank: 0,
        sellable: true,
        current: true,
        trialDays: 0,
        allowsPause: false
    });
    return id;
}

/**
 * Other files of the same worker leave public venue plans without a current
 * version, and publishing refuses the whole vertical while one exists. Give each
 * of them a non-sellable one, so this file does not depend on the run order.
 */
async function completeVenueCatalog() {
    const db = getDb();
    const publicPlans = await db
        .select({ id: plans.id })
        .from(plans)
        .where(and(eq(plans.vertical, 'venue'), eq(plans.visibility, 'PUBLIC')));
    for (const { id: planId } of publicPlans) {
        if (await planCatalogModel.findCurrentPlanVersion({ planId })) continue;
        await db.insert(planVersions).values({
            planId,
            vertical: 'venue',
            rank: 912346,
            sellable: false,
            current: true,
            trialDays: 0,
            allowsPause: false
        });
    }
}

describe('private plans never leak through API readers (HOS-3528)', () => {
    beforeAll(async () => {
        await testDb.setup();
        validateApiEnv();
        app = initApp();
        actorId = await seedActor();
        await getDb()
            .insert(plans)
            .values({ id: origin, vertical: 'venue', slug: origin, name: 'Public control' });
        await getDb().insert(plans).values({
            id: privatePlan,
            vertical: 'venue',
            slug: privatePlan,
            name: 'Private probe',
            visibility: 'PRIVATE',
            originPlanId: origin
        });
        await getDb()
            .insert(planVersions)
            .values([
                {
                    planId: origin,
                    vertical: 'venue',
                    rank: 912345,
                    sellable: true,
                    current: true,
                    trialDays: 0,
                    allowsPause: false
                },
                {
                    id: privateVersion,
                    planId: privatePlan,
                    visibility: 'PRIVATE',
                    vertical: 'venue',
                    rank: 0,
                    sellable: true,
                    current: true,
                    trialDays: 0,
                    allowsPause: false
                }
            ]);
    });
    afterAll(async () => testDb.teardown());

    it('AC-2.2: the public HTTP catalog omits the private plan but by-ID coverage retains it', async () => {
        const response = await app.request('/api/v1/public/plan-catalog?vertical=venue', {
            headers: { 'User-Agent': 'vitest' }
        });
        const payload = await response.json();
        expect(response.status, JSON.stringify(payload)).toBe(200);
        const ids = payload.data.plans.map((plan: { planId: string }) => plan.planId);
        expect(ids).toContain(origin);
        expect(ids).not.toContain(privatePlan);
        // The shared reader carries it for the integration catalog only.
        expect(JSON.stringify(payload.data)).not.toContain('"visibility":');
        expect(await planCatalogModel.findPlanVersion({ id: privateVersion })).toMatchObject({
            id: privateVersion,
            visibility: 'PRIVATE'
        });
    });

    it('AC-2.12: price preview and act answer 422 with the stable reason and write nothing', async () => {
        for (const path of [previewPath, PRICE_PATH]) {
            const response = await app.request(path, {
                method: 'POST',
                headers: actorHeaders(actorId),
                body: JSON.stringify({
                    planVersionId: privateVersion,
                    cycle: 'monthly',
                    amount: 1500,
                    ...(path === PRICE_PATH
                        ? { confirmed: true, expectedPreviousAmount: null }
                        : {})
                })
            });
            const payload = await response.json();
            expect(response.status, JSON.stringify(payload)).toBe(422);
            expect(payload.error).toMatchObject({
                code: 'VALIDATION_ERROR',
                reason: 'PRIVATE_PLAN_VERSION_NOT_ALLOWED'
            });
        }
        expect(
            await getDb()
                .select()
                .from(billingOptions)
                .where(eq(billingOptions.planVersionId, privateVersion))
        ).toEqual([]);
    });

    it.each([
        ['source', '/api/v1/admin/plan-migrations/preview'],
        ['target', '/api/v1/admin/plan-migrations/preview'],
        ['source', '/api/v1/admin/plan-migrations'],
        ['target', '/api/v1/admin/plan-migrations']
    ])('I2: migration %s through %s answers the complete private refusal', async (side, path) => {
        const publicVersion = await planCatalogModel.findCurrentPlanVersion({ planId: origin });
        if (!publicVersion) throw new Error('Missing public fixture');
        const response = await app.request(path, {
            method: 'POST',
            headers: {
                ...actorHeaders(actorId),
                'x-mock-actor-permissions': JSON.stringify(Object.values(PermissionEnum))
            },
            body: JSON.stringify({
                sourcePlanVersionId: side === 'source' ? privateVersion : publicVersion.id,
                targetPlanVersionId: side === 'target' ? privateVersion : publicVersion.id,
                ...(path.endsWith('/preview') ? {} : { cohortFingerprint: '0'.repeat(64) })
            })
        });
        const payload = await response.json();
        expect(response.status, JSON.stringify(payload)).toBe(422);
        expect(payload.error).toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'PRIVATE_PLAN_VERSION_NOT_ALLOWED'
        });
        expect(
            await getDb()
                .select()
                .from(planMigrations)
                .where(
                    or(
                        eq(planMigrations.sourcePlanVersionId, privateVersion),
                        eq(planMigrations.targetPlanVersionId, privateVersion)
                    )
                )
        ).toEqual([]);
    });

    it.each([
        '/api/v1/admin/billing-permanent-grants/preview',
        '/api/v1/admin/billing-permanent-grants'
    ])('I2: grant %s answers the complete private refusal', async (path) => {
        const beneficiaryUserId = await seedActor();
        const response = await app.request(path, {
            method: 'POST',
            headers: {
                ...actorHeaders(actorId),
                'x-mock-actor-permissions': JSON.stringify(Object.values(PermissionEnum))
            },
            body: JSON.stringify({
                beneficiaryUserId,
                reason: 'Private floor regression',
                includesAddons: false,
                anchors: [
                    { vertical: 'venue', planId: privatePlan, floorPlanVersionId: privateVersion }
                ]
            })
        });
        const payload = await response.json();
        expect(response.status, JSON.stringify(payload)).toBe(422);
        expect(payload.error).toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'PRIVATE_PLAN_VERSION_NOT_ALLOWED'
        });
        expect(
            await getDb()
                .select()
                .from(permanentGrants)
                .where(eq(permanentGrants.beneficiaryUserId, beneficiaryUserId))
        ).toEqual([]);
    });

    it('AC-2.6: a public rank-zero publication ignores the private rank-zero version', async () => {
        await completeVenueCatalog();
        const response = await app.request(publishUrl({ planId: origin }), {
            method: 'POST',
            headers: actorHeaders(actorId),
            body: JSON.stringify({
                ...BASE_CONTENT,
                rank: 0,
                prices: [{ cycle: 'monthly', amount: FIXTURE_PRICE }],
                confirmed: true
            })
        });
        const payload = await response.json();
        expect(response.status, JSON.stringify(payload)).toBe(201);
        expect(payload.data).toMatchObject({ planId: origin, rank: 0 });
    });

    it('AC-2.9: publication uses 422 rather than the generic validation status', async () => {
        for (const path of [
            publishUrl({ planId: privatePlan }),
            `${publishUrl({ planId: privatePlan })}/preview`
        ]) {
            const response = await app.request(path, {
                method: 'POST',
                headers: actorHeaders(actorId),
                body: JSON.stringify({
                    ...BASE_CONTENT,
                    ...(path.endsWith('/preview') ? {} : { confirmed: true })
                })
            });
            const payload = await response.json();
            expect(response.status, JSON.stringify(payload)).toBe(422);
            expect(payload.error).toMatchObject({
                code: 'VALIDATION_ERROR',
                reason: 'PRIVATE_PLAN_VERSION_NOT_ALLOWED'
            });
        }
    });

    it('AC-2.2: trial start reads the role plan, never the private rank-zero plan', async () => {
        const reader = buildTrialStartReader({ client: getDb() });
        const selected = await reader.findTrialPlan({ vertical: VerticalEnum.VENUE });
        expect(selected).not.toBeNull();
        expect(selected?.planId).not.toBe(privatePlan);
        const publicVersion = await planCatalogModel.findPlanVersion({
            id: selected?.planVersionId as string
        });
        expect(publicVersion?.visibility).toBe('PUBLIC');
        const input = {
            userId: actorId,
            vertical: VerticalEnum.VENUE,
            event: 'listing_published' as const,
            emailPseudonym: 'a'.repeat(64)
        };
        const billing = { coverage: async () => ({ covered: false, sources: [] }) };
        const destination = await resolveSubscribeDestination({
            reader: buildTrialStartReader({ client: getDb() }),
            billing,
            input
        });
        expect(destination.destination).toBe('PUBLISH');
        const decision = await evaluateTrialStart({
            reader,
            billing,
            input
        });
        expect(decision.starts).toBe(true);
        if (!decision.starts) throw new Error('Trial start was refused');
        for (const id of [
            decision.plan.entitlementsVersionId,
            decision.plan.limitsVersionId,
            decision.plan.trialPlanVersionId
        ]) {
            expect(await planCatalogModel.findPlanVersion({ id })).toMatchObject({
                visibility: 'PUBLIC'
            });
        }
        const trial = {
            userId: actorId,
            vertical: 'venue',
            trialPlanId: decision.plan.trialPlanId,
            floor: {
                entitlementsVersionId: decision.plan.entitlementsVersionId,
                limitsVersionId: decision.plan.limitsVersionId,
                trialPlanVersionId: decision.plan.trialPlanVersionId
            }
        };
        const values = await resolveTrialValues({ reader: planCatalogModel, trial });
        expect(values.length).toBeGreaterThan(0);
    });

    it('AC-2.2: Partner setup offers only public versions with billing options', async () => {
        const privateId = await privateVersionFor('partner');
        // Its own public offer: suites of one worker share the database, and an earlier one can
        // leave the seeded partner plans off sale.
        const publicPlanId = crypto.randomUUID();
        const publicId = crypto.randomUUID();
        await getDb().insert(plans).values({
            id: publicPlanId,
            vertical: 'partner',
            slug: publicPlanId,
            name: 'Public partner control'
        });
        await getDb().insert(planVersions).values({
            id: publicId,
            planId: publicPlanId,
            vertical: 'partner',
            rank: 912346,
            sellable: true,
            current: true,
            trialDays: 0,
            allowsPause: false
        });
        await getDb().insert(billingOptions).values({
            planVersionId: publicId,
            cycle: 'monthly',
            amount: 100_000,
            currency: 'ARS'
        });
        const [partner] = await getDb()
            .insert(partners)
            .values({
                slug: crypto.randomUUID(),
                name: 'Private isolation',
                type: 'business',
                description: 'Reader isolation fixture',
                ownerUserId: actorId
            })
            .returning();
        if (!partner) throw new Error('Missing partner fixture');
        const preview = await previewPartnerBillingSetup({
            actor: { id: actorId, roles: [], permissions: Object.values(PermissionEnum) },
            partnerId: partner.id
        });
        const offered = preview.options.map(({ planVersionId }) => planVersionId);
        // Retired before asserting, so a failure does not leave it on sale for later suites.
        await getDb()
            .update(planVersions)
            .set({ current: false })
            .where(eq(planVersions.id, publicId));
        expect(offered).toContain(publicId);
        expect(offered).not.toContain(privateId);
    });

    it('AC-2.2: Tourist VIP inheritance selects a public catalog version', async () => {
        const privateId = await privateVersionFor('tourist');
        const titleId = crypto.randomUUID();
        await getDb().insert(planVersions).values({
            id: titleId,
            planId: origin,
            vertical: 'venue',
            rank: 0,
            current: false,
            sellable: true,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: true
        });
        const source = CoverageSourceSchema.parse({
            type: 'SUBSCRIPTION',
            reference: { kind: 'PLAN_VERSION', planVersionId: titleId },
            scope: 'VERTICAL',
            target: null,
            since: new Date('2026-12-01T00:00:00Z'),
            until: new Date('2027-01-01T00:00:00Z'),
            charged: true,
            floor: null
        });
        const result = await collectFoldableSources({
            reader: planCatalogModel,
            userId: actorId,
            vertical: VerticalEnum.TOURIST,
            trials: { findTrial: async () => null },
            billing: {
                coverage: async ({ vertical }) => ({
                    covered: vertical === 'venue',
                    sources: vertical === 'venue' ? [source] : []
                })
            }
        });
        expect(result.inheritsTouristVip).toBe(true);
        const inherited = result.foldable.filter(({ foreignVertical }) => foreignVertical);
        expect(inherited).toHaveLength(1);
        for (const { source } of inherited) {
            if (source.reference.kind !== 'PLAN_VERSION') throw new Error('Expected VIP version');
            expect(source.reference.planVersionId).not.toBe(privateId);
            expect(
                await planCatalogModel.findPlanVersion({ id: source.reference.planVersionId })
            ).toMatchObject({ visibility: 'PUBLIC' });
        }
    });

    it('AC-2.2: integration catalog and MCP prices use the public reader', async () => {
        const { catalog } = await readIntegrationCatalog({ now: new Date() });
        const slugs = catalog.verticals.flatMap(({ plans }) =>
            plans.map(({ planSlug }) => planSlug)
        );
        expect(slugs).toContain(origin);
        expect(slugs).not.toContain(privatePlan);
        const result = await runTool({
            definition: getPlanPricesTool,
            actor: {
                id: actorId,
                roles: [],
                permissions: Object.values(PermissionEnum),
                emailVerified: true
            },
            input: { vertical: 'venue' },
            context: { channel: 'whatsapp' }
        });
        expect(result.ok).toBe(true);
        if (!result.ok) throw new Error('MCP prices refused');
        const data = result.data as GetPlanPricesResult;
        expect(data.plans.map(({ slug }) => slug)).toContain(origin);
        expect(data.plans.map(({ slug }) => slug)).not.toContain(privatePlan);
    });
});
