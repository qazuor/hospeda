/**
 * HOS-55, U10.10 (AC-14.7, AC-14.15): when each of the 81 pairs of accommodation plans applies.
 * The direction is the catalog's own verdict; the limits are the ones the plans are born with.
 */
import type { AccommodationFamily } from '@repo/schemas';
import { decideChangeDirection } from '@repo/verticals';
import { describe, expect, it } from 'vitest';
import {
    isCommonToUnitsChange,
    resolvePlanChangeTiming
} from '../../../../src/services/billing/subscription/resolve-plan-change-timing.js';

const UNLIMITED = 1_000_000;
const TIERS = ['BASIC', 'PRO', 'PREMIUM'] as const;
/** What each tier grants, in its order: common listings, units of complexes, rooms of hotels. */
const LISTINGS = [1, 3, 10] as const;
const UNITS = [2, 8, UNLIMITED] as const;
const ROOMS = [8, 15, UNLIMITED] as const;

const limit = (key: string, value: number) => ({
    key,
    value,
    aggregationStrategy: 'SUM' as const
});

const PLANS = (['SINGLE', 'COMPLEX', 'HOTEL'] as const).flatMap((family) =>
    TIERS.map((tier, index) => ({
        name: `${family} ${tier}`,
        family: family as AccommodationFamily,
        effects: {
            entitlements: [],
            limits: [
                limit('max_accommodations', LISTINGS[index] ?? 0),
                ...(family === 'SINGLE' ? [] : [limit('max_complex_units', UNITS[index] ?? 0)]),
                ...(family === 'HOTEL' ? [limit('max_hotel_rooms', ROOMS[index] ?? 0)] : [])
            ]
        }
    }))
);
type Plan = (typeof PLANS)[number];
const PAIRS = PLANS.flatMap((from) => PLANS.map((to) => ({ from, to })));

const directionOf = ({ from, to }: { readonly from: Plan; readonly to: Plan }) =>
    from === to
        ? ('CYCLE' as const)
        : decideChangeDirection({ from: from.effects, to: to.effects } as never).direction;
const timingOf = (pair: { readonly from: Plan; readonly to: Plan }, crossesCycle: boolean) =>
    resolvePlanChangeTiming({
        direction: directionOf(pair),
        crossesCycle,
        fromFamily: pair.from.family,
        toFamily: pair.to.family
    });

/** The only same-cycle downgrades that do not wait. */
const IMMEDIATE_DOWN = [
    'SINGLE PRO > COMPLEX BASIC',
    'SINGLE PRO > HOTEL BASIC',
    'SINGLE PREMIUM > COMPLEX BASIC',
    'SINGLE PREMIUM > COMPLEX PRO',
    'SINGLE PREMIUM > HOTEL BASIC',
    'SINGLE PREMIUM > HOTEL PRO'
];

describe('the 81 pairs of plans, without changing the cycle', () => {
    it('covers every pair', () => {
        expect(PAIRS).toHaveLength(81);
    });

    it('only six downgrades are immediate', () => {
        const immediate = PAIRS.filter(
            (pair) => directionOf(pair) === 'DOWN' && timingOf(pair, false) === 'IMMEDIATE'
        ).map(({ from, to }) => `${from.name} > ${to.name}`);

        expect(immediate.sort()).toEqual([...IMMEDIATE_DOWN].sort());
    });

    it('from a common plan to one for complexes or hotels, all eighteen are immediate', () => {
        const pairs = PAIRS.filter(
            ({ from, to }) => from.family === 'SINGLE' && to.family !== 'SINGLE'
        );

        expect(pairs).toHaveLength(18);
        for (const pair of pairs) expect(timingOf(pair, false)).toBe('IMMEDIATE');
    });

    it.each(PAIRS)('$from.name > $to.name waits only for a downgrade', ({ from, to }) => {
        const pair = { from, to };
        const waits =
            directionOf(pair) === 'DOWN' && !IMMEDIATE_DOWN.includes(`${from.name} > ${to.name}`);

        expect(timingOf(pair, false)).toBe(waits ? 'PERIOD_END' : 'IMMEDIATE');
        // Another cycle is another checkout, for every pair.
        expect(timingOf(pair, true)).toBe('IMMEDIATE');
    });
});

describe('plans without a family', () => {
    it.each([
        { fromFamily: null, toFamily: null },
        { fromFamily: 'SINGLE', toFamily: null },
        { fromFamily: null, toFamily: 'COMPLEX' },
        { fromFamily: null, toFamily: 'HOTEL' }
    ] as const)('$fromFamily > $toFamily never makes a downgrade immediate', (families) => {
        expect(isCommonToUnitsChange(families)).toBe(false);
        expect(
            resolvePlanChangeTiming({ direction: 'DOWN', crossesCycle: false, ...families })
        ).toBe('PERIOD_END');
    });
});
