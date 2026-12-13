import { describe, expect, it } from 'vitest';
import {
    describeAutoTarget,
    resolveAutoSelectedTarget,
    stripVerticalFromPlanName
} from '@/lib/billing/addon-auto-target';

const sub = (id: string, vertical = 'accommodation') => ({ id, vertical, planName: 'Básico' });
const listing = (listingId: string) => ({
    listingId,
    name: `Ficha ${listingId}`,
    vertical: 'venue'
});
const base = { slug: 'pack', activeInstances: [] as never[] };

describe('resolveAutoSelectedTarget (D-2)', () => {
    it('auto-selects the only eligible subscription', () => {
        const result = resolveAutoSelectedTarget({
            ...base,
            scopeType: 'VERTICAL_SUBSCRIPTION',
            subscriptionTargets: [sub('s1')],
            listingTargets: []
        });
        expect(result).toEqual({ auto: true, kind: 'subscription', target: sub('s1') });
    });

    it('auto-selects the only eligible listing', () => {
        const result = resolveAutoSelectedTarget({
            ...base,
            scopeType: 'LISTING',
            subscriptionTargets: [],
            listingTargets: [listing('l1')]
        });
        expect(result).toEqual({ auto: true, kind: 'listing', target: listing('l1') });
    });

    it.each([
        ['VERTICAL_SUBSCRIPTION', [], []],
        ['VERTICAL_SUBSCRIPTION', [sub('s1'), sub('s2')], []],
        ['LISTING', [], []],
        ['LISTING', [], [listing('l1'), listing('l2')]]
    ] as const)('leaves %s to the owner with %j / %j targets', (scopeType, subs, listings) => {
        expect(
            resolveAutoSelectedTarget({
                ...base,
                scopeType,
                subscriptionTargets: subs,
                listingTargets: listings
            })
        ).toEqual({ auto: false });
    });

    it('does not auto-select a destination that already has the add-on active (AC-3.4)', () => {
        const active = [{ slug: 'pack', status: 'ACTIVE', targetId: 's1' }];
        expect(
            resolveAutoSelectedTarget({
                slug: 'pack',
                activeInstances: active,
                scopeType: 'VERTICAL_SUBSCRIPTION',
                subscriptionTargets: [sub('s1')],
                listingTargets: []
            })
        ).toEqual({ auto: false });
        expect(
            resolveAutoSelectedTarget({
                slug: 'pack',
                activeInstances: [{ slug: 'pack', status: 'ACTIVE', targetId: 'l1' }],
                scopeType: 'LISTING',
                subscriptionTargets: [],
                listingTargets: [listing('l1')]
            })
        ).toEqual({ auto: false });
    });

    it('still auto-selects when only ANOTHER add-on is active on the destination', () => {
        expect(
            resolveAutoSelectedTarget({
                slug: 'pack',
                activeInstances: [{ slug: 'other', status: 'ACTIVE', targetId: 's1' }],
                scopeType: 'VERTICAL_SUBSCRIPTION',
                subscriptionTargets: [sub('s1')],
                listingTargets: []
            }).auto
        ).toBe(true);
    });

    it.each(['USER', 'GLOBAL'] as const)('resolves a %s add-on to the account', (scopeType) => {
        expect(
            resolveAutoSelectedTarget({
                ...base,
                scopeType,
                subscriptionTargets: [],
                listingTargets: []
            })
        ).toEqual({ auto: true, kind: 'account' });
    });
});

describe('describeAutoTarget', () => {
    it('carries the plan name and vertical of a subscription from the read', () => {
        expect(
            describeAutoTarget({
                selected: { kind: 'subscription', target: sub('s1', 'venue') }
            })
        ).toEqual({ kind: 'subscription', vertical: 'venue', planName: 'Básico' });
    });

    it('carries the name and vertical of a listing', () => {
        expect(
            describeAutoTarget({ selected: { kind: 'listing', target: listing('l1') } })
        ).toEqual({ kind: 'listing', name: 'Ficha l1', vertical: 'venue' });
    });

    it('says the account for an account destination', () => {
        expect(describeAutoTarget({ selected: { kind: 'account' } })).toEqual({ kind: 'account' });
    });
});

describe('stripVerticalFromPlanName (HOS-3000)', () => {
    it.each([
        ['Comer y salir Básico', 'Comer y salir', 'Básico'],
        ['comer y salir Básico', 'Comer y salir', 'Básico'],
        ['COMER Y SALIR Pro', 'Comer y salir', 'Pro'],
        ['Alojamiento Premium', 'Alojamiento', 'Premium'],
        ['Hospedagem Básico', 'Hospedagem', 'Básico'],
        ['Food & nightlife Basic', 'Food & nightlife', 'Basic'],
        ['Experiencias Pro', 'Experiências', 'Pro'],
        ['Comer y salir   Básico', 'Comer y salir', 'Básico']
    ])('drops the leading label of %j given %j', (planName, verticalLabel, expected) => {
        expect(stripVerticalFromPlanName({ planName, verticalLabel })).toBe(expected);
    });

    it.each([
        ['Plan Comer y salir', 'Comer y salir'],
        ['Comer y salirBásico', 'Comer y salir'],
        ['Básico', 'Comer y salir'],
        ['Comer y sal', 'Comer y salir']
    ])('keeps %j when the label is not a prefix followed by a space', (planName, verticalLabel) => {
        expect(stripVerticalFromPlanName({ planName, verticalLabel })).toBe(planName);
    });

    it('never produces an empty name', () => {
        expect(
            stripVerticalFromPlanName({ planName: 'Comer y salir', verticalLabel: 'Comer y salir' })
        ).toBe('Comer y salir');
        expect(
            stripVerticalFromPlanName({
                planName: 'Comer y salir ',
                verticalLabel: 'Comer y salir'
            })
        ).toBe('Comer y salir ');
        expect(stripVerticalFromPlanName({ planName: '', verticalLabel: 'Comer y salir' })).toBe(
            ''
        );
    });

    it('keeps the plan name when the label is empty', () => {
        expect(stripVerticalFromPlanName({ planName: 'Básico', verticalLabel: '  ' })).toBe(
            'Básico'
        );
    });
});
