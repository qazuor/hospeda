/**
 * @file conversion-plan-context.test.ts
 * @description What the page of a proposal reads of the owner's plan (HOS-55, AC-18.4).
 */

import { LimitKeyEnum, PublicationStatusEnum, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    resolveConversionCoverage,
    resolvePlanOffer,
    scheduledPlanFits
} from '@/lib/units/conversion-plan';
import { loadConversionPlanContext } from '@/lib/units/conversion-plan-context';
import {
    NOT_COVERED,
    planContext,
    planNow,
    preview
} from '../../components/host/conversion-fixture';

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
        expect(await load()).toEqual({
            now: { state: 'UNREAD' },
            options: null,
            loaded: null,
            listings: null
        });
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
        expect((await load()).now).toEqual({
            state: 'LIVE',
            slug: 'gift',
            name: 'gift',
            change: { kind: 'GRANTED', date: null },
            scheduled: null
        });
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
            scheduled: {
                kind: 'CHANGE',
                date: '14 de enero de 2027',
                slug: 'second',
                name: 'second'
            }
        });
    });
});

describe('how the owner gets another plan', () => {
    const courtesy = { reason: 'COURTESY', expectedEndAt: null };
    it.each([
        [{}, 'OPEN', null],
        [{ paymentMethod: 'MANUAL' }, 'MANUAL', null],
        [{ status: 'GRACE_PERIOD' }, 'GRACE', null],
        [{ status: 'SUSPENDED' }, 'SUSPENDED', null],
        [{ status: 'CANCEL_SCHEDULED' }, 'ENDING', null],
        [{ succession: { checkoutOpen: true } }, 'CHECKOUT_OPEN', null],
        [
            { status: 'PAUSED', pause: { reason: 'CUSTOMER_REQUEST', expectedEndAt: null } },
            'PAUSED',
            null
        ],
        [{ status: 'PAUSED', pause: courtesy }, 'COURTESY', null],
        [
            {
                status: 'PAUSED',
                pause: { ...courtesy, planChangeFrom: '2027-03-01T15:00:00.000Z' }
            },
            'COURTESY',
            '1 de marzo de 2027'
        ]
    ])('with %o it is %s', async (changes, kind, date) => {
        owns([subscription(changes)]);
        expect((await load()).now).toMatchObject({ change: { kind, date } });
    });

    it('tells the day a cancelled plan ends, unless a permanent grant goes on', async () => {
        const cancelled = subscription({
            status: 'CANCEL_SCHEDULED',
            serviceEndsAt: '2027-01-20T15:00:00.000Z'
        });
        owns([cancelled]);
        expect((await load()).now).toMatchObject({
            scheduled: { kind: 'END', date: '20 de enero de 2027' }
        });
        owns([cancelled], {
            permanentGrants: [{ vertical: 'accommodation', plan: { slug: 'gift', name: 'gift' } }]
        });
        expect((await load()).now).toMatchObject({ name: 'gift', scheduled: null });
    });

    it('speaks of the active subscription, not of the one it replaces', async () => {
        owns([
            subscription({ status: 'CANCEL_SCHEDULED', plan: plan('old') }),
            subscription({ id: uuid(2), plan: plan('new') })
        ]);
        expect((await load()).now).toMatchObject({ slug: 'new', change: { kind: 'OPEN' } });
    });
});

describe('the listings of the owner', () => {
    it('reads which ones are a draft, and counts as published the one down for billing', async () => {
        const item = (n: number, publicationStatus: string) => ({
            listingId: uuid(n),
            name: `L${n}`,
            publicationStatus,
            activeRecurringAddonCount: 0,
            notices: []
        });
        listingNotices.mockResolvedValue({
            ok: true,
            data: {
                items: [
                    item(1, PublicationStatusEnum.DRAFT),
                    item(2, PublicationStatusEnum.PUBLISHED),
                    item(3, PublicationStatusEnum.UNPUBLISHED_BY_BILLING),
                    item(4, PublicationStatusEnum.ARCHIVED)
                ]
            }
        });
        expect((await load()).listings).toEqual([
            { id: uuid(1), name: 'L1', isDraft: true, isPublished: false },
            { id: uuid(2), name: 'L2', isDraft: false, isPublished: true },
            { id: uuid(3), name: 'L3', isDraft: false, isPublished: true },
            { id: uuid(4), name: 'L4', isDraft: false, isPublished: false }
        ]);
    });
});

describe('whether today is enough', () => {
    const coverage = (
        maxUnits: number | null,
        unitsInUse: number,
        statuses: readonly ('PUBLISHED' | 'STORED' | 'DRAFT')[]
    ) => {
        const units = statuses.map((status, n) => ({
            id: uuid(n),
            groupId: uuid(50),
            name: `U${n}`,
            status
        }));
        const storedUnitIds = units.filter(({ status }) => status === 'STORED').map(({ id }) => id);
        const { plan: answer } = preview({
            plan: { maxUnits, unitsInUse, units, storedUnitIds }
        });
        return resolveConversionCoverage({ plan: answer });
    };

    it.each([
        ['no cap', null, 0, ['STORED', 'STORED'], 'HELD'],
        ['room for all', 5, 3, ['STORED', 'STORED'], 'HELD'],
        ['the cap exceeded', 3, 2, ['PUBLISHED', 'STORED'], 'PARTIAL'],
        ['no place left', 3, 3, ['STORED'], 'PARTIAL'],
        ['both things', 3, 2, ['STORED', 'STORED'], 'PARTIAL_HELD'],
        ['drafts that use no place', 1, 0, ['PUBLISHED', 'DRAFT'], 'COVERED']
    ] as const)('with %s', (_, maxUnits, inUse, statuses, expected) => {
        expect(coverage(maxUnits, inUse, statuses)).toBe(expected);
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

    it('never offers the plan the owner already has', () => {
        const mine = { slug: 'complex-basico', name: 'Complejo Básico' };
        expect(slugs({ now: planNow(mine) })).toBe('NOT_ENOUGH');
        expect(slugs({ now: planNow({ ...mine, state: 'INACTIVE' }) })).toBe('CURRENT');
    });

    it('claims nothing when what the owner loaded is not known', () => {
        expect(slugs({ loaded: null })).toBe('UNREAD');
    });

    it('does not know whether a waiting plan that is not on sale is enough', () => {
        const scheduled = {
            kind: 'CHANGE',
            date: 'x',
            slug: 'retired',
            name: 'Retired'
        } as const;
        expect(
            scheduledPlanFits({
                preview: short,
                context: planContext({ now: planNow({ scheduled }) })
            })
        ).toBeNull();
    });
});
