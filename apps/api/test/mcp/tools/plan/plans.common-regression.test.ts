/**
 * HOS-4129 — what `get_my_plan` and `get_plan_prices` answer about plans without
 * units is byte for byte what they answered before they learned the unit caps,
 * with the function on or off for the account. The snapshots were written by the
 * code of that moment: never update them to make a change pass.
 *
 * @module test/mcp/tools/plan/plans.common-regression
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { arrangeSubscriptionAndTrial, mocks, NOW, ownerActor, resetWorld } from './my-plan.harness';

const flag = vi.hoisted(() => ({ enabled: false }));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    canUseAccommodationFamilies: async () => flag.enabled,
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

const context = { channel: 'mcp' } as const;

describe.each([false, true])('plans without units, function enabled: %s', (enabled) => {
    beforeAll(() => {
        validateApiEnv();
        env.HOSPEDA_SITE_URL = 'https://hospeda.test';
        injectClock({ clock: { now: () => NOW } });
    });

    beforeEach(() => {
        flag.enabled = enabled;
        resetWorld();
        arrangeSubscriptionAndTrial();
    });

    it('get_my_plan answers as before', async () => {
        const outcome = await runTool({
            definition: getMyPlanTool,
            actor: ownerActor(),
            input: {},
            context
        });
        expect(outcome.ok).toBe(true);
        expect(JSON.stringify(outcome)).toMatchSnapshot();
    });

    it.each([
        'venue',
        'experience'
    ] as const)('get_plan_prices of %s as before', async (vertical) => {
        mocks.readSellablePlanCatalog.mockResolvedValue({
            plans: [
                {
                    name: 'Básico',
                    slug: 'basico',
                    description: 'Para empezar',
                    family: null,
                    limits: { max_venues: 1 },
                    billingOptions: [
                        { id: 'o', cycle: 'monthly', amount: 1500000, currency: 'ARS' }
                    ]
                }
            ]
        });
        const outcome = await runTool({
            definition: getPlanPricesTool,
            actor: ownerActor(),
            input: { vertical },
            context
        });
        expect(outcome.ok).toBe(true);
        expect(JSON.stringify(outcome)).toMatchSnapshot();
    });
});

describe('the prices of a common accommodation plan, function off', () => {
    it('get_plan_prices answers as before', async () => {
        flag.enabled = false;
        resetWorld();
        mocks.readSellablePlanCatalog.mockResolvedValue({
            plans: [
                {
                    name: 'Básico',
                    slug: 'owner-basico',
                    description: null,
                    family: 'SINGLE',
                    limits: { max_accommodations: 1, max_photos_per_unit: 5 },
                    billingOptions: [
                        { id: 'o', cycle: 'monthly', amount: 1500000, currency: 'ARS' }
                    ]
                }
            ]
        });
        const outcome = await runTool({
            definition: getPlanPricesTool,
            actor: ownerActor(),
            input: { vertical: 'accommodation' },
            context
        });
        expect(outcome.ok).toBe(true);
        expect(JSON.stringify(outcome)).toMatchSnapshot();
    });
});
