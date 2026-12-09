/**
 * HOS-2909 (HOS-2922 AC-16) - `get_plan_prices`: the sellable plans of a vertical
 * with their list prices, read with `readSellablePlanCatalog` (mocked at its
 * module boundary), and always the plans page link.
 *
 * @module test/mcp/tools/plan/get-plan-prices
 */

import type { Actor } from '@repo/service-core';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const reader = vi.hoisted(() => ({ readSellablePlanCatalog: vi.fn() }));
vi.mock('../../../../src/routes/plan-catalog/public/read-sellable-catalog', () => reader);

import {
    GET_PLAN_PRICES_NOTE,
    type GetPlanPricesResult,
    getPlanPricesTool
} from '../../../../src/mcp/tools/plan/get-plan-prices';
import { MCP_TOOL_DEFINITIONS } from '../../../../src/mcp/tools/registry';
import { runTool } from '../../../../src/mcp/tools/run-tool';
import { env, validateApiEnv } from '../../../../src/utils/env';

const actor = {
    id: '1f2e3d4c-5b6a-4789-8abc-def012345678',
    roles: ['HOST'],
    permissions: [],
    emailVerified: true
} as unknown as Actor;

const plan = (name: string, slug: string, options: ReadonlyArray<[string, number]>) => ({
    name,
    slug,
    description: `${name} plan`,
    trialDays: 30,
    entitlements: ['a_key'],
    billingOptions: options.map(([cycle, amount], index) => ({
        id: `option-${index}`,
        cycle,
        amount,
        currency: 'ARS'
    }))
});

const run = async (input: Record<string, unknown>) =>
    runTool({ definition: getPlanPricesTool, actor, input, context: { channel: 'whatsapp' } });

describe('get_plan_prices', () => {
    beforeAll(() => {
        validateApiEnv();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        reader.readSellablePlanCatalog.mockResolvedValue({
            vertical: 'venue',
            plans: [
                plan('Básico', 'basico', [
                    ['monthly', 1500000],
                    ['annual', 15000000]
                ]),
                plan('Premium', 'premium', [['monthly', 4500000]])
            ],
            floor: null,
            trialOffer: null
        });
    });

    it('should be a registered read-only READ_OWN tool', () => {
        expect(getPlanPricesTool.isWrite).toBe(false);
        expect(getPlanPricesTool.emailUnverifiedOperation).toBe('READ_OWN');
        expect(MCP_TOOL_DEFINITIONS.map((tool) => tool.name)).toContain('get_plan_prices');
    });

    it('should answer the plans with their prices in centavos and pesos (AC-16)', async () => {
        const outcome = await run({ vertical: 'venue' });

        expect(reader.readSellablePlanCatalog).toHaveBeenCalledWith({ vertical: 'venue' });
        expect(outcome.ok).toBe(true);
        const data = (outcome.ok ? outcome.data : {}) as GetPlanPricesResult;
        expect(data.plans).toEqual([
            {
                name: 'Básico',
                slug: 'basico',
                description: 'Básico plan',
                prices: [
                    {
                        cycle: 'monthly',
                        amountCents: 1500000,
                        currency: 'ARS',
                        amountMajorUnits: 15000
                    },
                    {
                        cycle: 'annual',
                        amountCents: 15000000,
                        currency: 'ARS',
                        amountMajorUnits: 150000
                    }
                ]
            },
            {
                name: 'Premium',
                slug: 'premium',
                description: 'Premium plan',
                prices: [
                    {
                        cycle: 'monthly',
                        amountCents: 4500000,
                        currency: 'ARS',
                        amountMajorUnits: 45000
                    }
                ]
            }
        ]);
    });

    it('should always carry the plans page of the vertical and the list-price note (AC-16)', async () => {
        const outcome = await run({ vertical: 'venue' });
        const data = (outcome.ok ? outcome.data : {}) as GetPlanPricesResult;

        expect(data.action.url).toBe(
            `${env.HOSPEDA_SITE_URL.replace(/\/+$/, '')}/es/planes/comer-y-salir/`
        );
        expect(data.action.label).toBe('Ver los planes');
        expect(data.note).toBe(GET_PLAN_PRICES_NOTE);
        expect(data.note).toContain('promotional code');
    });

    it('should not leak the deprecated trial days or the entitlement keys', async () => {
        const outcome = await run({ vertical: 'venue' });

        expect(JSON.stringify(outcome)).not.toContain('trialDays');
        expect(JSON.stringify(outcome)).not.toContain('a_key');
    });

    it('should answer an empty list, still with the link, when nothing is sellable', async () => {
        reader.readSellablePlanCatalog.mockResolvedValue({ plans: [], floor: null });

        const outcome = await run({ vertical: 'accommodation' });
        const data = (outcome.ok ? outcome.data : {}) as GetPlanPricesResult;

        expect(data.plans).toEqual([]);
        expect(data.action.url).toMatch(/\/es\/planes\/anfitriones\/$/);
    });

    it('should reject a vertical that is not a listing vertical as data', async () => {
        const outcome = await run({ vertical: 'tourist' });

        expect(outcome.ok).toBe(false);
        expect(reader.readSellablePlanCatalog).not.toHaveBeenCalled();
    });
});
