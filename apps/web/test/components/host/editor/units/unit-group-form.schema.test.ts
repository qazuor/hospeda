/**
 * @file unit-group-form.schema.test.ts
 * @description How the form of a unit group reads numbers, and what the page of a group shows
 * (HOS-55, U7.6).
 */

import type { OwnerListedUnitGroup, OwnerUnits } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    isUnclearNumber,
    parseNumber,
    UNIT_GROUP_TEXT_LIMITS
} from '@/components/host/editor/units/unit-group-form.schema';
import {
    resolveUnitGroupCurrency,
    resolveUnitGroupPage
} from '@/components/host/editor/units/unit-pages';

describe('parseNumber', () => {
    it.each([
        ['es', '', null],
        ['es', '   ', null],
        ['es', '15.000', 15_000],
        ['es', '1.234.567,89', 1_234_567.89],
        ['es', '15000,5', 15_000.5],
        ['es', '15000.50', 15_000.5],
        ['es', '0,5', 0.5],
        ['es', '1.234.567', 1_234_567],
        ['es', '-5', -5],
        ['pt', '15.000', 15_000],
        ['en', '15,000.50', 15_000.5],
        ['en', '15.5', 15.5],
        ['pt', '15000,50', 15_000.5],
        ['es', '15.00.0', Number.NaN],
        ['es', '15,000,00', Number.NaN],
        ['es', '$ 15', Number.NaN],
        ['es', '1e3', Number.NaN]
    ] as const)('%s "%s"', (locale, text, expected) => {
        expect(parseNumber({ text, locale })).toBe(expected);
    });

    // A thousand times less, or more: nobody can tell which one the owner meant.
    it.each([
        ['es', '15,000'],
        ['es', '70,000'],
        ['es', '10,999'],
        ['es', '0.500'],
        ['es', '15000.500'],
        ['es', '15.0000'],
        ['es', '15,000.50'],
        ['es', '1,234,567'],
        ['pt', '15,000'],
        ['pt', '15,000.50'],
        ['en', '15.000'],
        ['en', '15.000,50'],
        ['en', '1.234.567']
    ] as const)('does not guess in %s what "%s" is', (locale, text) => {
        expect(parseNumber({ text, locale })).toBeNaN();
        expect(isUnclearNumber({ text, locale })).toBe(true);
    });

    it.each(['', '15.000', '15000,50', 'quince mil'])('has no doubt about "%s"', (text) => {
        expect(isUnclearNumber({ text, locale: 'es' })).toBe(false);
    });
});

it('takes the longest texts from the API', () => {
    expect(UNIT_GROUP_TEXT_LIMITS).toEqual({ name: 80, description: 1000 });
});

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
