/**
 * HOS-3452 (AC-3.20): `get_my_plan` answers an agreed plan as its own title, with the payer's
 * state and no amount, note or email, and never ahead of a common subscription.
 */
import { VerticalEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    ACCOMMODATION_VERSION,
    courtesySource,
    extraSources,
    mocks,
    NOW,
    resetWorld,
    subscriptionRow
} from './tools/plan/my-plan.harness';

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    readOwnPlanState: (...args: unknown[]) => mocks.readOwnPlanState(...args),
    readOwnAgreementTitles: (...args: unknown[]) => mocks.readOwnAgreementTitles(...args)
}));
vi.mock('../../src/services/billing-addon/owner-recurring-addons.service', () => ({
    readOwnerAddonHoldings: (...args: unknown[]) => mocks.readOwnerAddonHoldings(...args)
}));
vi.mock('../../src/services/listing-notices/listing-notices.service', () => ({
    readTrialSummary: (...args: unknown[]) => mocks.readTrialSummary(...args),
    readOwnTrialPlan: (...args: unknown[]) => mocks.readOwnTrialPlan(...args)
}));
vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        effectiveSet: (...args: unknown[]) => mocks.effectiveSet(...args),
        billing: { coverage: (args: unknown) => mocks.coverage(args) }
    })
}));
vi.mock('../../src/routes/plan-catalog/public/read-sellable-catalog', () => ({
    readSellablePlanCatalog: (...args: unknown[]) => mocks.readSellablePlanCatalog(...args)
}));
vi.mock('../../src/services/plan-catalog/plan-of-version.service', () => ({
    readPlanOfVersion: (...args: unknown[]) => mocks.readPlanOfVersion(...args)
}));

import { readMyPlan } from '../../src/mcp/tools/plan/my-plan-reader';
import { validateApiEnv } from '../../src/utils/env';

const agreed = (status = 'ACTIVE') => ({
    agreementId: '00000000-0000-4000-8000-0000000000a1',
    vertical: 'accommodation',
    planSlug: 'private-accommodation',
    planName: 'Private accommodation',
    planVersionId: ACCOMMODATION_VERSION,
    status,
    nextChargeAt: new Date('2026-12-01T00:00:00.000Z'),
    graceEndsAt: status === 'GRACE_PERIOD' ? new Date('2026-11-25T00:00:00.000Z') : null,
    serviceEndsAt: null
});

const read = () => readMyPlan({ userId: 'u1', vertical: VerticalEnum.ACCOMMODATION, now: NOW });

beforeAll(() => validateApiEnv());
beforeEach(() => resetWorld());

describe('HOS-3452 get_my_plan with an agreed plan', () => {
    it('answers an active agreement with its private plan and the label', async () => {
        mocks.readOwnAgreementTitles.mockResolvedValue({ titles: [agreed()] });

        const { items, plans } = await read();

        expect(plans).toBeUndefined();
        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({
            plan: { slug: 'private-accommodation', name: 'Private accommodation' },
            status: 'ACTIVE',
            agreedPlanLabel: 'Plan acordado',
            nextChargeAt: '2026-12-01T00:00:00.000Z'
        });
        expect(JSON.stringify(items[0])).not.toMatch(/amount|note|email/i);
    });

    it('says the grace deadline and no next charge while in grace', async () => {
        mocks.readOwnAgreementTitles.mockResolvedValue({ titles: [agreed('GRACE_PERIOD')] });

        const [item] = (await read()).items;

        expect(item).toMatchObject({
            status: 'GRACE_PERIOD',
            graceEndsAt: '2026-11-25T00:00:00.000Z',
            nextChargeAt: null
        });
    });

    it('lets a common subscription win over the agreement', async () => {
        mocks.readOwnPlanState.mockResolvedValue({
            subscriptions: [subscriptionRow()],
            deferredCourtesies: []
        });
        mocks.readOwnAgreementTitles.mockResolvedValue({ titles: [agreed()] });

        const [item] = (await read()).items;

        expect(item?.plan?.slug).not.toBe('private-accommodation');
        expect(item?.agreedPlanLabel).toBeUndefined();
    });

    it('lets the agreement win over a courtesy', async () => {
        extraSources.set('accommodation', [
            courtesySource(ACCOMMODATION_VERSION, new Date('2026-12-01T00:00:00.000Z'))
        ]);
        mocks.readOwnAgreementTitles.mockResolvedValue({ titles: [agreed()] });

        const [item] = (await read()).items;

        expect(item?.plan?.slug).toBe('private-accommodation');
    });

    it('answers no plan and the plans pages with nothing', async () => {
        const result = await read();

        expect(result.items).toEqual([]);
        expect(result.plans?.length).toBeGreaterThan(0);
    });
});
