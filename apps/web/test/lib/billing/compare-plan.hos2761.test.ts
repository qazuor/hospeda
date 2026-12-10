/**
 * @file compare-plan.hos2761.test.ts
 * @description HOS-2761: the comparison facts the listing header advertises come
 * from the public tourist catalog, never from a hard-coded number. A guest
 * learns that a free account already compares (the floor's cap), and a capped
 * account learns which plan compares more (and how many).
 */

import { describe, expect, it, vi } from 'vitest';
import { readComparePlan, resolveComparePlan } from '../../../src/lib/billing/compare-plan';
import type { FetchPlansResult, PublicPlanData } from '../../../src/lib/billing/fetch-plans';

const fetchPublicPlans = vi.hoisted(() => vi.fn());
vi.mock('../../../src/lib/billing/fetch-plans', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/lib/billing/fetch-plans')>()),
    fetchPublicPlans
}));

const COMPARE = 'can_compare_accommodations';

function plan({
    name,
    compare,
    sortOrder = 1,
    floor = false
}: {
    readonly name: string;
    readonly compare?: number;
    readonly sortOrder?: number;
    readonly floor?: boolean;
}): PublicPlanData {
    return {
        id: name,
        vertical: 'tourist',
        slug: name.toLowerCase(),
        name,
        description: '',
        category: 'tourist',
        monthlyPriceArs: floor ? 0 : 1,
        annualPriceArs: null,
        hasTrial: false,
        trialDays: 0,
        sortOrder: floor ? Number.NEGATIVE_INFINITY : sortOrder,
        isActive: true,
        inheritsTouristVip: false,
        entitlements: compare === undefined ? ['save_favorites'] : [COMPARE],
        limits: compare === undefined ? {} : { max_compare_items: compare },
        ...(floor ? {} : { billingOptions: { monthly: `${name}-m`, annual: null } })
    };
}

const ok = (plans: PublicPlanData[]): FetchPlansResult => ({ ok: true, plans });

describe('resolveComparePlan (HOS-2761)', () => {
    it('today: the floor cannot compare, so the paid plan is both the gate and the upgrade', () => {
        const facts = resolveComparePlan({
            result: ok([plan({ name: 'Free', floor: true }), plan({ name: 'VIP', compare: 5 })])
        });

        expect(facts).toEqual({
            planName: 'VIP',
            planCapacity: 5,
            upgradeName: 'VIP',
            upgradeCapacity: 5
        });
        expect(facts.freeCapacity).toBeUndefined();
    });

    it('once the floor compares, it reports the free cap and the plan that compares more', () => {
        const facts = resolveComparePlan({
            result: ok([
                plan({ name: 'Free', floor: true, compare: 2 }),
                plan({ name: 'VIP', compare: 5 })
            ])
        });

        expect(facts).toEqual({
            planName: null,
            planCapacity: undefined,
            freeCapacity: 2,
            upgradeName: 'VIP',
            upgradeCapacity: 5
        });
    });

    it('skips a sellable plan that compares no more than the floor, in catalog order', () => {
        const facts = resolveComparePlan({
            result: ok([
                plan({ name: 'Free', floor: true, compare: 3 }),
                plan({ name: 'Top', compare: 8, sortOrder: 3 }),
                plan({ name: 'Plus', compare: 3, sortOrder: 1 }),
                plan({ name: 'Pro', compare: 6, sortOrder: 2 })
            ])
        });

        expect(facts.upgradeName).toBe('Pro');
        expect(facts.upgradeCapacity).toBe(6);
    });

    it.each([0, -1, 1.5, Number.POSITIVE_INFINITY])('advertises no cap of %s', (cap) => {
        const facts = resolveComparePlan({
            result: ok([
                plan({ name: 'Free', floor: true, compare: cap }),
                plan({ name: 'VIP', compare: cap })
            ])
        });

        expect(facts.freeCapacity).toBeUndefined();
        expect(facts.upgradeName).toBeUndefined();
        expect(facts.upgradeCapacity).toBeUndefined();
    });

    it('advertises nothing when the catalog read failed', () => {
        expect(resolveComparePlan({ result: { ok: false, error: 'down' } })).toEqual({
            planName: null,
            planCapacity: undefined
        });
    });
});

describe('readComparePlan (HOS-2761)', () => {
    it('reads the tourist catalog once and resolves it', async () => {
        fetchPublicPlans.mockResolvedValueOnce(
            ok([plan({ name: 'Free', floor: true, compare: 2 }), plan({ name: 'VIP', compare: 5 })])
        );

        await expect(readComparePlan()).resolves.toMatchObject({
            freeCapacity: 2,
            upgradeName: 'VIP',
            upgradeCapacity: 5
        });
        expect(fetchPublicPlans).toHaveBeenCalledWith({ vertical: 'tourist' });
    });
});
