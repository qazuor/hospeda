/**
 * @file unit-pages.test.ts
 * @description What the page of a unit group shows (HOS-55, U7.6).
 */

import type { OwnerListedUnitGroup, OwnerUnits } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    resolveUnitGroupCurrency,
    resolveUnitGroupPage
} from '@/components/host/editor/units/unit-pages';

describe('resolveUnitGroupPage', () => {
    const group = { id: 'mine' } as OwnerListedUnitGroup;
    const units = { ok: true, data: { groups: [group] } as unknown as OwnerUnits } as const;

    it('creates, or edits a group of this listing', () => {
        expect(resolveUnitGroupPage({ groupId: 'nueva', units })).toEqual({
            kind: 'create',
            groups: [group]
        });
        expect(resolveUnitGroupPage({ groupId: 'mine', units })).toMatchObject({
            kind: 'edit',
            group
        });
    });

    it.each(['of-another-listing', '', undefined])('does not know "%s"', (groupId) => {
        expect(resolveUnitGroupPage({ groupId, units })).toEqual({ kind: 'notFound' });
    });

    it('tells a listing that is not there from units that could not be read', () => {
        const failed = (status: number) =>
            resolveUnitGroupPage({
                groupId: 'nueva',
                units: { ok: false, error: { status, message: 'x' } }
            });
        expect(failed(404)).toEqual({ kind: 'notFound' });
        expect(failed(503)).toEqual({ kind: 'failed' });
    });
});

describe('resolveUnitGroupCurrency', () => {
    const withCurrency = (currency: string) => ({ currency }) as OwnerListedUnitGroup;
    const usd = withCurrency('USD');
    const ars = withCurrency('ARS');

    it.each([
        [
            'the group that is edited',
            { kind: 'edit', group: usd, groups: [ars, usd] },
            'ARS',
            'USD'
        ],
        ['the groups there are', { kind: 'create', groups: [usd] }, 'ARS', 'USD'],
        ['the listing, for the first group', { kind: 'create', groups: [] }, 'USD', 'USD'],
        ['pesos, when the listing has none', { kind: 'create', groups: [] }, null, 'ARS'],
        ['pesos, when it is not a currency', { kind: 'create', groups: [] }, 'XYZ', 'ARS']
    ] as const)('takes the one of %s', (_case, view, listingCurrency, expected) => {
        expect(resolveUnitGroupCurrency({ view, listingCurrency })).toBe(expected);
    });
});
