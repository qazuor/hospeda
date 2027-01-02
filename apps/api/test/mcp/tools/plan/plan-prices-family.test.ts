/**
 * HOS-4129 (AC-14.4) — the plans of complexes and hotels in `get_plan_prices` and
 * `get_my_plan`: unit caps only for an account with the function, unlimited as
 * `null`, nothing for a cap the plan does not store, and no plan the sellable
 * catalog does not return.
 *
 * @module test/mcp/tools/plan/plan-prices-family
 */

import { EntitlementKeyEnum, LimitKeyEnum, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    ACCOMMODATION_VERSION,
    arrangeSubscriptionAndTrial,
    catalog,
    mocks,
    NOW,
    OWNER_ID,
    ownerActor,
    resetWorld
} from './my-plan.harness';

const places = vi.hoisted(() => vi.fn());
const flag = vi.hoisted(() => ({ enabled: false, fails: false }));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    canUseAccommodationFamilies: async () => {
        if (flag.fails) throw new Error('flag store down');
        return flag.enabled;
    },
    readOwnPlanState: (...args: unknown[]) => mocks.readOwnPlanState(...args)
}));
vi.mock('../../../../src/services/billing-addon/owner-recurring-addons.service', () => ({
    readOwnerAddonHoldings: (...args: unknown[]) => mocks.readOwnerAddonHoldings(...args)
}));
vi.mock('../../../../src/services/listing-notices/listing-notices.service', () => ({
    readTrialSummary: (...args: unknown[]) => mocks.readTrialSummary(...args),
    readOwnTrialPlan: (...args: unknown[]) => mocks.readOwnTrialPlan(...args)
}));
vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        effectiveSet: (...args: unknown[]) => mocks.effectiveSet(...args),
        billing: { coverage: (...args: unknown[]) => mocks.coverage(...args) }
    })
}));
vi.mock('../../../../src/routes/plan-catalog/public/read-sellable-catalog', () => ({
    readSellablePlanCatalog: (...args: unknown[]) => mocks.readSellablePlanCatalog(...args)
}));
vi.mock('../../../../src/services/plan-catalog/plan-of-version.service', () => ({
    readPlanOfVersion: (...args: unknown[]) => mocks.readPlanOfVersion(...args)
}));

import { getMyPlanTool } from '../../../../src/mcp/tools/plan/get-my-plan';
import { getPlanPricesTool } from '../../../../src/mcp/tools/plan/get-plan-prices';
import { runTool } from '../../../../src/mcp/tools/run-tool';
import { injectClock } from '../../../../src/utils/clock';
import { env, validateApiEnv } from '../../../../src/utils/env';

vi.mock('../../../../src/utils/listing-publication/unit-ports', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('../../../../src/utils/listing-publication/unit-ports')
    >()),
    countPlacesInUse: places
}));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    getDb: () => ({ transaction: (work: (tx: object) => unknown) => work({}) })
}));

const plan = (slug: string, family: string, limits: Record<string, number>) => ({
    name: slug,
    slug,
    description: null,
    family,
    limits,
    billingOptions: [{ id: slug, cycle: 'monthly', amount: 1_500_000, currency: 'ARS' }]
});
const SINGLE = plan('owner-basico', 'SINGLE', {
    [LimitKeyEnum.MAX_ACCOMMODATIONS]: 1,
    [LimitKeyEnum.MAX_PHOTOS_PER_UNIT]: 5
});
const COMPLEX = plan('complejo-pro', 'COMPLEX', {
    [LimitKeyEnum.MAX_COMPLEX_UNITS]: 8,
    [LimitKeyEnum.MAX_PHOTOS_PER_UNIT]: 10
});
const HOTEL = plan('hotel-premium', 'HOTEL', {
    [LimitKeyEnum.MAX_HOTEL_ROOMS]: UNLIMITED_LIMIT_VALUE
});

interface PricedPlan {
    readonly slug: string;
    readonly family?: string;
    readonly unitCaps?: readonly { label: string; max: number | null; maxLabel?: string }[];
}

async function call(definition: typeof getPlanPricesTool | typeof getMyPlanTool, input: object) {
    const outcome = await runTool({
        definition: definition as typeof getMyPlanTool,
        actor: ownerActor(),
        input,
        context: { channel: 'mcp' }
    });
    if (!outcome.ok) throw new Error(JSON.stringify(outcome));
    return outcome.data as unknown;
}
const readPlans = async () =>
    ((await call(getPlanPricesTool, { vertical: 'accommodation' })) as { plans: PricedPlan[] })
        .plans;

beforeAll(() => {
    validateApiEnv();
    env.HOSPEDA_SITE_URL = 'https://hospeda.test';
    injectClock({ clock: { now: () => NOW } });
});
beforeEach(() => {
    resetWorld();
    flag.fails = false;
    places.mockReset().mockResolvedValue(6);
});

describe('get_plan_prices of complexes and hotels', () => {
    it('tells family and caps to an account with the function', async () => {
        flag.enabled = true;
        mocks.readSellablePlanCatalog.mockResolvedValue({ plans: [SINGLE, COMPLEX, HOTEL] });
        const [single, complex, hotel] = await readPlans();
        expect(single).toMatchObject({ family: 'SINGLE', unitCaps: [{ max: 5 }] });
        expect(complex).toMatchObject({ family: 'COMPLEX', unitCaps: [{ max: 8 }, { max: 10 }] });
        expect(hotel?.family).toBe('HOTEL');
        expect(hotel?.unitCaps).toEqual([
            { label: expect.any(String), max: null, maxLabel: 'sin límite' }
        ]);
    });

    it('labels every cap, never with its key', async () => {
        flag.enabled = true;
        mocks.readSellablePlanCatalog.mockResolvedValue({ plans: [COMPLEX, HOTEL] });
        const text = JSON.stringify(await readPlans());
        expect(text).not.toContain('max_');
        expect(text).not.toContain('MISSING');
        expect(text).not.toContain(String(UNLIMITED_LIMIT_VALUE));
    });

    it('hides every cap without the function, and still says what a sold plan is for', async () => {
        flag.enabled = false;
        mocks.readSellablePlanCatalog.mockResolvedValue({ plans: [SINGLE, COMPLEX] });
        const [single, complex] = await readPlans();
        expect(single).not.toHaveProperty('family');
        expect(single).not.toHaveProperty('unitCaps');
        expect(complex?.family).toBe('COMPLEX');
        expect(complex).not.toHaveProperty('unitCaps');
    });

    it('hides every cap when the function could not be read', async () => {
        flag.fails = true;
        mocks.readSellablePlanCatalog.mockResolvedValue({ plans: [COMPLEX] });
        expect((await readPlans())[0]).not.toHaveProperty('unitCaps');
    });

    it('never offers a family the answer does not sell (AC-14.4)', () => {
        expect(getPlanPricesTool.description).toContain(
            'never mention a family that no plan in the answer has'
        );
        expect(getMyPlanTool.description).toContain(
            'when it is absent, do not mention unit or room caps'
        );
    });

    it('names only what the sellable catalog returns', async () => {
        flag.enabled = true;
        mocks.readSellablePlanCatalog.mockResolvedValue({ plans: [SINGLE] });
        expect((await readPlans()).map(({ slug }) => slug)).toEqual(['owner-basico']);
        expect(mocks.readSellablePlanCatalog).toHaveBeenCalledWith({ vertical: 'accommodation' });
    });
});

describe('get_my_plan of complexes and hotels', () => {
    const arrangePlan = (limits: { key: string; value: number }[]) => {
        arrangeSubscriptionAndTrial();
        catalog.set(ACCOMMODATION_VERSION, {
            entitlements: [
                { key: 'view_basic_stats', planQuota: null },
                { key: EntitlementKeyEnum.VIEW_UNIT_STATS, planQuota: null }
            ],
            limits: [{ key: 'max_photos_per_accommodation', value: 15 }, ...limits]
        });
    };
    const includes = async () => {
        const { items } = (await call(getMyPlanTool, {})) as {
            items: { vertical: string; includes: Record<string, unknown[]> }[];
        };
        return items.find(({ vertical }) => vertical === 'accommodation')?.includes;
    };
    const UNIT_LIMITS = [
        { key: LimitKeyEnum.MAX_COMPLEX_UNITS, value: 8 },
        { key: LimitKeyEnum.MAX_HOTEL_ROOMS, value: UNLIMITED_LIMIT_VALUE },
        { key: LimitKeyEnum.MAX_PHOTOS_PER_UNIT, value: 10 }
    ];

    it('tells the caps with the places in use, apart from the other limits', async () => {
        flag.enabled = true;
        arrangePlan(UNIT_LIMITS);
        places.mockImplementation(async ({ family }) => (family === 'COMPLEX' ? 6 : 2));
        const result = await includes();
        expect(result?.limits).toHaveLength(1);
        expect(result?.entitlements).toHaveLength(2);
        expect(result?.unitCaps).toEqual([
            { label: expect.any(String), max: 8, used: 6 },
            { label: expect.any(String), max: null, maxLabel: 'sin límite', used: 2 },
            { label: expect.any(String), max: 10 }
        ]);
        expect(places).toHaveBeenCalledWith(expect.objectContaining({ ownerId: OWNER_ID }));
    });

    it('hides every unit key without the function, and counts nothing', async () => {
        flag.enabled = false;
        arrangePlan(UNIT_LIMITS);
        const result = await includes();
        expect(result?.limits).toHaveLength(1);
        expect(result?.entitlements).toHaveLength(1);
        expect(result).not.toHaveProperty('unitCaps');
        expect(places).not.toHaveBeenCalled();
    });

    it('hides every unit key when the function could not be read', async () => {
        flag.fails = true;
        arrangePlan(UNIT_LIMITS);
        const result = await includes();
        expect(result?.entitlements).toHaveLength(1);
        expect(result).not.toHaveProperty('unitCaps');
    });

    it('shows no cap the plan does not store', async () => {
        flag.enabled = true;
        arrangePlan([{ key: LimitKeyEnum.MAX_COMPLEX_UNITS, value: 8 }]);
        expect((await includes())?.unitCaps).toHaveLength(1);
    });

    it('says the use could not be read instead of zero', async () => {
        flag.enabled = true;
        arrangePlan([{ key: LimitKeyEnum.MAX_COMPLEX_UNITS, value: 8 }]);
        places.mockRejectedValue(new Error('db down'));
        expect((await includes())?.unitCaps).toEqual([
            { label: expect.any(String), max: 8, used: null }
        ]);
    });
});
