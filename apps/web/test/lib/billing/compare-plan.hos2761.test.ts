/**
 * @file compare-plan.hos2761.test.ts
 * @description HOS-2761: the comparison facts the listing header advertises come
 * from the public tourist catalog, never from a hard-coded number. A guest
 * learns that a free account already compares (the floor's cap), and a capped
 * account learns which plan compares more (and how many).
 */

import { UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    readComparePlan,
    resetComparePlanCacheForTests,
    resolveComparePlan
} from '../../../src/lib/billing/compare-plan';
import { pickCompareUpgrade } from '../../../src/lib/billing/compare-upgrade';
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
            upgrades: [{ name: 'VIP', capacity: 5 }]
        });
        expect(facts.freeCapacity).toBeUndefined();
    });

    it('once the floor compares, it reports the free cap and the plans that compare more', () => {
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
            upgrades: [{ name: 'VIP', capacity: 5 }]
        });
    });

    it('lists every plan above the floor in catalog order, skipping one that compares no more', () => {
        const facts = resolveComparePlan({
            result: ok([
                plan({ name: 'Free', floor: true, compare: 3 }),
                plan({ name: 'Top', compare: 8, sortOrder: 3 }),
                plan({ name: 'Plus', compare: 3, sortOrder: 1 }),
                plan({ name: 'Pro', compare: 6, sortOrder: 2 })
            ])
        });

        expect(facts.upgrades).toEqual([
            { name: 'Pro', capacity: 6 },
            { name: 'Top', capacity: 8 }
        ]);
    });

    it.each([0, -1, 1.5, Number.NaN])('advertises no cap of %s', (cap) => {
        const facts = resolveComparePlan({
            result: ok([
                plan({ name: 'Free', floor: true, compare: cap }),
                plan({ name: 'VIP', compare: cap })
            ])
        });

        expect(facts.freeCapacity).toBeUndefined();
        expect(facts.upgrades).toBeUndefined();
    });

    it.each([
        UNLIMITED_LIMIT_VALUE,
        Number.POSITIVE_INFINITY
    ])('reads a limit of %s as unlimited, never as a number to render', (cap) => {
        const paid = resolveComparePlan({
            result: ok([plan({ name: 'Free', floor: true }), plan({ name: 'VIP', compare: cap })])
        });
        expect(paid.planName).toBe('VIP');
        expect(paid.planCapacity).toBeUndefined();
        expect(paid.upgrades).toEqual([{ name: 'VIP', capacity: 'unlimited' }]);

        const free = resolveComparePlan({
            result: ok([
                plan({ name: 'Free', floor: true, compare: cap }),
                plan({ name: 'VIP', compare: 10 })
            ])
        });
        expect(free.freeCapacity).toBe('unlimited');
        // Nothing compares more than an unlimited floor.
        expect(free.upgrades).toBeUndefined();
    });

    it('advertises nothing when the catalog read failed', () => {
        expect(resolveComparePlan({ result: { ok: false, error: 'down' } })).toEqual({
            planName: null,
            planCapacity: undefined
        });
    });
});

describe('pickCompareUpgrade (HOS-2761)', () => {
    const upgrades = [
        { name: 'Plus', capacity: 5 },
        { name: 'VIP', capacity: 10 },
        { name: 'Max', capacity: 'unlimited' }
    ] as const;

    it.each([
        [2, 'Plus'],
        [5, 'VIP'],
        [10, 'Max'],
        ['unlimited', undefined]
    ] as const)('a viewer capped at %s is offered %s', (current, expected) => {
        expect(pickCompareUpgrade({ upgrades, current })?.name).toBe(expected);
    });

    it('offers nothing without candidates', () => {
        expect(pickCompareUpgrade({ upgrades: undefined, current: 2 })).toBeUndefined();
    });
});

describe('readComparePlan (HOS-2761)', () => {
    beforeEach(() => {
        resetComparePlanCacheForTests();
        fetchPublicPlans.mockReset();
    });

    it('reads the tourist catalog once and resolves it', async () => {
        fetchPublicPlans.mockResolvedValueOnce(
            ok([plan({ name: 'Free', floor: true, compare: 2 }), plan({ name: 'VIP', compare: 5 })])
        );

        await expect(readComparePlan()).resolves.toMatchObject({
            freeCapacity: 2,
            upgrades: [{ name: 'VIP', capacity: 5 }]
        });
        expect(fetchPublicPlans).toHaveBeenCalledWith({ vertical: 'tourist' });
    });

    it('shares one fetch between concurrent calls (HOS-2961)', async () => {
        fetchPublicPlans.mockResolvedValue(ok([plan({ name: 'Free', floor: true, compare: 2 })]));

        await Promise.all([readComparePlan(), readComparePlan(), readComparePlan()]);

        expect(fetchPublicPlans).toHaveBeenCalledTimes(1);
    });

    describe('TTL', () => {
        beforeEach(() => {
            vi.useFakeTimers();
        });
        afterEach(() => {
            vi.useRealTimers();
        });

        it('refetches after the TTL and not before', async () => {
            fetchPublicPlans.mockResolvedValue(
                ok([plan({ name: 'Free', floor: true, compare: 2 })])
            );

            await readComparePlan();
            vi.advanceTimersByTime(59_000);
            await readComparePlan();
            expect(fetchPublicPlans).toHaveBeenCalledTimes(1);

            vi.advanceTimersByTime(2_000);
            await readComparePlan();
            expect(fetchPublicPlans).toHaveBeenCalledTimes(2);
        });
    });

    it('does not cache a failed read', async () => {
        fetchPublicPlans.mockResolvedValueOnce({ ok: false, error: 'boom' });
        await expect(readComparePlan()).resolves.toMatchObject({ planName: null });

        fetchPublicPlans.mockResolvedValueOnce(
            ok([plan({ name: 'Free', floor: true, compare: 2 })])
        );
        await expect(readComparePlan()).resolves.toMatchObject({ freeCapacity: 2 });
        expect(fetchPublicPlans).toHaveBeenCalledTimes(2);
    });

    it('does not cache a rejected read', async () => {
        fetchPublicPlans.mockRejectedValueOnce(new Error('network'));
        await expect(readComparePlan()).rejects.toThrow('network');

        fetchPublicPlans.mockResolvedValueOnce(
            ok([plan({ name: 'Free', floor: true, compare: 2 })])
        );
        await expect(readComparePlan()).resolves.toMatchObject({ freeCapacity: 2 });
    });
});
