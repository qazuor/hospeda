import { billingOptions, eq, getDb, planCatalogModel, plans, planVersions } from '@repo/db';
import { PermissionEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import {
    type GetPlanPricesResult,
    getPlanPricesTool
} from '../../../src/mcp/tools/plan/get-plan-prices';
import { runTool } from '../../../src/mcp/tools/run-tool';
import { readIntegrationCatalog } from '../../../src/routes/integration-machine/integration-catalog';
import { validateApiEnv } from '../../../src/utils/env';
import { getTrialMachinePorts } from '../../../src/utils/trial/trial-machine-ports';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    PRICE_PATH,
    previewPath,
    seedActor
} from '../billing-price/cycle-price-fixtures';
import { BASE_CONTENT, publishUrl } from '../plan-publication/plan-publication.helpers';

let app: ReturnType<typeof initApp>;
let actorId: string;
const origin = crypto.randomUUID();
const privatePlan = crypto.randomUUID();
const privateVersion = crypto.randomUUID();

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

    it('AC-2.6: a public rank-zero publication ignores the private rank-zero version', async () => {
        const response = await app.request(publishUrl({ planId: origin }), {
            method: 'POST',
            headers: actorHeaders(actorId),
            body: JSON.stringify({ ...BASE_CONTENT, rank: 0, confirmed: true })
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
        const selected = await getTrialMachinePorts().unitOfWork.runLocked(
            { userId: actorId, vertical: VerticalEnum.VENUE },
            (tx) => tx.findTrialPlan({ vertical: VerticalEnum.VENUE })
        );
        expect(selected).not.toBeNull();
        expect(selected?.planId).not.toBe(privatePlan);
        const publicVersion = await planCatalogModel.findPlanVersion({
            id: selected?.planVersionId as string
        });
        expect(publicVersion?.visibility).toBe('PUBLIC');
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
