/**
 * @file unit-group-form.schema.test.ts
 * @description How the form of a unit group reads numbers, and what the page of a group shows
 * (HOS-55, U7.6).
 */

import type { OwnerListedUnitGroup, OwnerUnits } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    parseNumber,
    UNIT_GROUP_TEXT_LIMITS
} from '@/components/host/editor/units/unit-group-form.schema';
import { resolveUnitGroupPage } from '@/components/host/editor/units/unit-pages';

describe('parseNumber', () => {
    it.each([
        ['es', '', null],
        ['es', '   ', null],
        ['es', '15.000', 15_000],
        ['es', '1.234.567,89', 1_234_567.89],
        ['es', '15000,5', 15_000.5],
        ['es', '15000.50', 15_000.5],
        ['es', '0.500', 0.5],
        ['es', '-5', -5],
        ['pt', '15.000', 15_000],
        ['en', '15,000.50', 15_000.5],
        ['en', '15.5', 15.5],
        ['es', '15.00.0', Number.NaN],
        ['es', '15,000,00', Number.NaN],
        ['es', '$ 15', Number.NaN],
        ['es', '1e3', Number.NaN]
    ] as const)('%s "%s"', (locale, text, expected) => {
        expect(parseNumber({ text, locale })).toBe(expected);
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
