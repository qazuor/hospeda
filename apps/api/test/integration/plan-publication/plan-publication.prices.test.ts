import { billingOptions, domainEvent, eq, getDb, inArray, planVersions } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    BASE_CONTENT,
    FIXTURE_PRICE,
    headers,
    insertPlan,
    insertVersion,
    previewUrl,
    publishUrl,
    restoreProductionPlanCatalog,
    superAdmin,
    truncatePlanCatalog
} from './plan-publication.helpers.js';

/** HOS-4516: a version and its prices are published together. */
describe('HOS-4516 action 18 publishes the version with its prices', () => {
    beforeAll(async () => {
        await testDb.setup();
        validateApiEnv();
    });
    beforeEach(async () => truncatePlanCatalog());
    afterAll(async () => {
        await restoreProductionPlanCatalog();
        await testDb.teardown();
    });

    const NEW_PRICE = FIXTURE_PRICE + 50_000;

    async function send(input: {
        readonly url: string;
        readonly body: Record<string, unknown>;
        readonly requestHeaders?: Record<string, string>;
    }) {
        const response = await initApp().request(input.url, {
            method: 'POST',
            headers: input.requestHeaders ?? superAdmin,
            body: JSON.stringify({ ...BASE_CONTENT, ...input.body })
        });
        return { status: response.status, payload: await response.json() };
    }
    const publish = (
        planId: string,
        body: Record<string, unknown>,
        requestHeaders?: Record<string, string>
    ) => send({ url: publishUrl({ planId }), body: { ...body, confirmed: true }, requestHeaders });

    /** A plan on sale by month and by year, both at the fixture price. */
    async function pricedPlan() {
        const planId = await insertPlan({ vertical: 'accommodation', slug: 'priced' });
        const versionId = await insertVersion({
            planId,
            vertical: 'accommodation',
            rank: 10,
            sellable: true,
            current: true,
            billingCycles: ['monthly', 'annual']
        });
        return { planId, versionId };
    }
    async function pricesOf(versionId: string) {
        const rows = await getDb()
            .select()
            .from(billingOptions)
            .where(eq(billingOptions.planVersionId, versionId));
        return Object.fromEntries(rows.map(({ cycle, amount }) => [cycle, amount]));
    }
    async function priceEventsOf(versionId: string) {
        const options = await getDb()
            .select({ id: billingOptions.id })
            .from(billingOptions)
            .where(eq(billingOptions.planVersionId, versionId));
        return getDb()
            .select()
            .from(domainEvent)
            .where(
                inArray(
                    domainEvent.entityId,
                    options.map(({ id }) => id)
                )
            );
    }

    it('keeps the current prices of the cycles still offered, and records no change', async () => {
        const { planId, versionId } = await pricedPlan();

        const { status, payload } = await publish(planId, { cycles: ['monthly', 'annual'] });

        expect(status, JSON.stringify(payload)).toBe(201);
        expect(await pricesOf(payload.data.id)).toEqual({
            monthly: FIXTURE_PRICE,
            annual: FIXTURE_PRICE
        });
        expect(await priceEventsOf(payload.data.id)).toHaveLength(0);
        expect(await pricesOf(versionId)).toEqual({
            monthly: FIXTURE_PRICE,
            annual: FIXTURE_PRICE
        });
    });

    it('publishes the new price, drops the unchecked cycle and leaves the old version alone', async () => {
        const { planId, versionId } = await pricedPlan();
        const body = {
            cycles: ['monthly'],
            prices: [{ cycle: 'monthly', amount: NEW_PRICE }]
        };

        const preview = await send({ url: previewUrl({ planId }), body });
        expect(preview.payload.data.prices).toEqual([
            { cycle: 'monthly', previousAmount: FIXTURE_PRICE, newAmount: NEW_PRICE },
            { cycle: 'annual', previousAmount: FIXTURE_PRICE, newAmount: null }
        ]);
        const { status, payload } = await publish(planId, body);

        expect(status, JSON.stringify(payload)).toBe(201);
        expect(await pricesOf(payload.data.id)).toEqual({ monthly: NEW_PRICE });
        const events = await priceEventsOf(payload.data.id);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ eventType: 'billing_option.price_set' });
        expect(events[0]?.changes).toContainEqual({
            field: 'billing_option.amount',
            old: FIXTURE_PRICE,
            new: NEW_PRICE
        });
        expect(await pricesOf(versionId)).toEqual({
            monthly: FIXTURE_PRICE,
            annual: FIXTURE_PRICE
        });
    });

    it.each([
        ['a cycle without a price', { cycles: ['monthly', 'annual', 'quarterly'] }],
        ['no cycle at all', { cycles: [] }],
        [
            'a price for a cycle it does not offer',
            { cycles: ['monthly'], prices: [{ cycle: 'annual', amount: NEW_PRICE }] }
        ],
        [
            'a price Mercado Pago rejects',
            { cycles: ['monthly'], prices: [{ cycle: 'monthly', amount: 1 }] }
        ]
    ])('rejects a version on sale with %s, and the current one stays', async (_name, body) => {
        const { planId, versionId } = await pricedPlan();

        const preview = await send({ url: previewUrl({ planId }), body });
        const { status, payload } = await publish(planId, body);

        expect(preview.status).toBe(400);
        expect(status, JSON.stringify(payload)).toBe(400);
        const versions = await getDb()
            .select({ id: planVersions.id, current: planVersions.current })
            .from(planVersions)
            .where(eq(planVersions.planId, planId));
        expect(versions).toEqual([{ id: versionId, current: true }]);
    });

    it('keeps the prices when a plan is retired, so putting it back on sale restores them', async () => {
        const { planId } = await pricedPlan();

        const retired = await publish(planId, { sellable: false });
        expect(retired.status, JSON.stringify(retired.payload)).toBe(201);
        const back = await publish(planId, { sellable: true });

        expect(back.status, JSON.stringify(back.payload)).toBe(201);
        expect(await pricesOf(back.payload.data.id)).toEqual({
            monthly: FIXTURE_PRICE,
            annual: FIXTURE_PRICE
        });
    });

    it('inherits a price that is being set on the current version at the same time', async () => {
        const { planId, versionId } = await pricedPlan();
        let publishing: ReturnType<typeof publish> | undefined;

        await getDb().transaction(async (tx) => {
            // What action 19 does: lock the version, then write the price.
            await tx
                .select({ id: planVersions.id })
                .from(planVersions)
                .where(eq(planVersions.id, versionId))
                .for('update');
            publishing = publish(planId, {});
            await new Promise((resolve) => setTimeout(resolve, 1500));
            await tx
                .update(billingOptions)
                .set({ amount: NEW_PRICE })
                .where(eq(billingOptions.planVersionId, versionId));
        });
        const result = await publishing;

        expect(result?.status, JSON.stringify(result?.payload)).toBe(201);
        expect(await pricesOf(result?.payload.data.id)).toEqual({
            monthly: NEW_PRICE,
            annual: NEW_PRICE
        });
    });

    it('needs the price permission only when a price changes', async () => {
        const { planId } = await pricedPlan();
        const publisher = headers({
            role: RoleEnum.SUPER_ADMIN,
            permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.MAINTENANCE_MODE_WRITE]
        });

        const changed = await publish(
            planId,
            { prices: [{ cycle: 'monthly', amount: NEW_PRICE }] },
            publisher
        );
        expect(changed.status).toBe(403);
        const same = await publish(planId, {}, publisher);
        expect(same.status, JSON.stringify(same.payload)).toBe(201);
    });
});
