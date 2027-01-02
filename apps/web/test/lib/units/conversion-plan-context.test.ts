/**
 * @file conversion-plan-context.test.ts
 * @description What the page of a proposal reads of the owner's plan (HOS-55, AC-18.4).
 */

import { LimitKeyEnum, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolvePlanOffer, scheduledPlanFits } from '@/lib/units/conversion-plan';
import { loadConversionPlanContext } from '@/lib/units/conversion-plan-context';
import { NOT_COVERED, planContext, preview } from '../../components/host/conversion-fixture';

const { get, listMine, listingNotices } = vi.hoisted(() => ({
    get: vi.fn(),
    listMine: vi.fn(),
    listingNotices: vi.fn()
}));
vi.mock('@/lib/api/client', () => ({ apiClient: { get } }));
vi.mock('@/lib/api/endpoints-protected', () => ({
    billingSubscriptionApi: { listMine },
    publishApi: { listingNotices }
}));

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A plan of the public catalog. */
const catalogPlan = (slug: string, pricingOrder: number, limits: Record<string, number>) => ({
    planId: uuid(pricingOrder),
    planVersionId: uuid(100 + pricingOrder),
    slug,
    name: slug,
    description: null,
    pricingOrder,
    rank: pricingOrder,
    trialDays: 0,
    inheritsTouristVip: false,
    entitlements: [],
    limits,
    billingOptions: [
        { id: uuid(200 + pricingOrder), cycle: 'monthly', amount: 100, currency: 'ARS' }
    ]
});

const plan = (slug: string) => ({
    slug,
    name: slug,
    amount: 100,
    currency: 'ARS',
    cycle: 'monthly'
});

/** A subscription of the owner. */
const subscription = (changes: Record<string, unknown> = {}) => ({
    id: uuid(1),
    vertical: 'accommodation',
    status: 'ACTIVE',
    paymentMethod: 'CARD',
    serviceEndsAt: null,
    graceEndsAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    paidAfterCancellation: null,
    pause: null,
    promo: null,
    succession: null,
    plan: plan('plan-of-today'),
    nextCharge: null,
    ...changes
});

const owns = (subscriptions: readonly unknown[], rest: Record<string, unknown> = {}) =>
    listMine.mockResolvedValue({
        ok: true,
        data: { subscriptions, deferredCourtesies: [], ...rest }
    });

beforeEach(() => {
    owns([subscription()]);
    listingNotices.mockResolvedValue({ ok: true, data: { items: [] } });
    get.mockResolvedValue({
        ok: true,
        data: {
            vertical: 'accommodation',
            plans: [
                catalogPlan('second', 2, {
                    [LimitKeyEnum.MAX_COMPLEX_UNITS]: UNLIMITED_LIMIT_VALUE,
                    [LimitKeyEnum.MAX_PHOTOS_PER_UNIT]: 12
                }),
                catalogPlan('first', 1, {})
            ],
            floor: null,
            trialOffer: null
        }
    });
});
afterEach(() => vi.resetAllMocks());

const load = () => loadConversionPlanContext({ cookieHeader: 'a=b', locale: 'es' });

describe('the plans on sale', () => {
    it('reads the caps of the catalog, in the order they are sold', async () => {
        const { options, loaded } = await load();
        expect(options).toEqual([
            { slug: 'first', name: 'first', complexUnits: 0, hotelRooms: 0, photosPerUnit: 0 },
            {
                slug: 'second',
                name: 'second',
                complexUnits: UNLIMITED_LIMIT_VALUE,
                hotelRooms: 0,
                photosPerUnit: 12
            }
        ]);
        expect(loaded).toEqual({ complexUnits: 0, hotelRooms: 0 });
    });

    it('marks what it could not read, and never throws', async () => {
        get.mockRejectedValue(new Error('x'));
        listMine.mockRejectedValue(new Error('x'));
        listingNotices.mockRejectedValue(new Error('x'));
        expect(await load()).toEqual({ now: { state: 'UNREAD' }, options: null, loaded: null });
    });
});

describe('what the owner has today', () => {
    it.each([
        ['ACTIVE', null, 'LIVE'],
        ['GRACE_PERIOD', null, 'LIVE'],
        ['CANCEL_SCHEDULED', null, 'LIVE'],
        ['SUSPENDED', null, 'INACTIVE'],
        ['PAUSED', { reason: 'CUSTOMER_REQUEST', expectedEndAt: null }, 'INACTIVE'],
        ['PAUSED', { reason: 'COURTESY', expectedEndAt: null }, 'LIVE']
    ])('%s with pause %o is %s', async (status, pause, state) => {
        owns([subscription({ status, pause })]);
        expect((await load()).now).toMatchObject({ state, name: 'plan-of-today' });
    });

    it('has no plan with a payment that never ended, or with one of another vertical', async () => {
        owns([
            subscription({ status: 'PENDING_AUTHORIZATION' }),
            subscription({ vertical: 'venue' })
        ]);
        expect((await load()).now).toEqual({ state: 'NONE' });
    });

    it('counts a permanent grant as a plan', async () => {
        owns([], {
            permanentGrants: [{ vertical: 'accommodation', plan: { slug: 'gift', name: 'gift' } }]
        });
        expect((await load()).now).toEqual({ state: 'LIVE', name: 'gift', scheduled: null });
    });

    it('tells the change that waits with its day in Argentina', async () => {
        owns([
            subscription({
                scheduledChange: {
                    effectiveAt: '2027-01-15T01:00:00.000Z',
                    target: plan('second')
                }
            })
        ]);
        expect((await load()).now).toMatchObject({
            scheduled: { date: '14 de enero de 2027', slug: 'second', name: 'second' }
        });
    });
});

describe('which plans are enough', () => {
    const short = preview({ plan: NOT_COVERED });
    const slugs = (context: Parameters<typeof planContext>[0]) => {
        const offer = resolvePlanOffer({ preview: short, context: planContext(context) });
        return offer.state === 'FITS' ? offer.options.map(({ slug }) => slug) : offer.state;
    };

    it('adds the new units to the ones already loaded', () => {
        expect(slugs({ loaded: { complexUnits: 3, hotelRooms: 0 } })).toEqual(['complex-basico']);
        expect(slugs({ loaded: { complexUnits: 4, hotelRooms: 0 } })).toBe('NOT_ENOUGH');
    });

    it('does not offer one that leaves out the rooms the owner also has', () => {
        expect(slugs({ loaded: { complexUnits: 0, hotelRooms: 1 } })).toBe('NOT_ENOUGH');
    });

    it('claims nothing when what the owner loaded is not known', () => {
        expect(slugs({ loaded: null })).toBe('UNREAD');
    });

    it('does not know whether a waiting plan that is not on sale is enough', () => {
        const scheduled = { date: 'x', slug: 'retired', name: 'Retired' };
        expect(
            scheduledPlanFits({
                preview: short,
                context: planContext({ now: { state: 'LIVE', name: 'Pro', scheduled } })
            })
        ).toBeNull();
    });
});
