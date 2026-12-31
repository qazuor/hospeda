/**
 * @file unit-group-status.test.ts
 * @description The status of a group of units in the owner's list (HOS-55, U7.5).
 */

import type { OwnerListedUnitGroup } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { resolveUnitGroupStatus } from '@/components/host/editor/units/unit-group-status';

type Unit = OwnerListedUnitGroup['units'][number];

const unit = (id: string, status: Unit['status'] = 'DRAFT', outOfService = false): Unit => ({
    id,
    unitGroupId: 'group',
    name: id,
    status,
    outOfService,
    sortOrder: 0
});

const statusOf = (units: readonly Unit[], missing: OwnerListedUnitGroup['missing'] = []) =>
    resolveUnitGroupStatus({ group: { units: [...units], missing } });

describe('resolveUnitGroupStatus', () => {
    it.each([
        ['draft', [unit('a'), unit('b')]],
        ['published', [unit('a', 'PUBLISHED'), unit('b')]],
        ['published', [unit('a', 'PUBLISHED'), unit('b', 'STORED')]],
        ['stored', [unit('a', 'STORED'), unit('b')]],
        ['repair', [unit('a', 'PUBLISHED', true), unit('b', 'DRAFT', true)]],
        ['draft', []]
    ] as const)('is %s', (kind, units) => {
        expect(statusOf(units).kind).toBe(kind);
    });

    it('puts what is missing first, and then offers nothing to publish', () => {
        expect(statusOf([unit('a'), unit('b', 'PUBLISHED')], ['photo'])).toMatchObject({
            kind: 'incomplete',
            published: 1,
            publishableIds: []
        });
    });

    it('offers only the drafts in service', () => {
        const units = [
            unit('draft'),
            unit('broken', 'DRAFT', true),
            unit('stored', 'STORED'),
            unit('published', 'PUBLISHED')
        ];
        expect(statusOf(units).publishableIds).toEqual(['draft']);
    });

    it('takes a place in the plan only with a published unit in repair', () => {
        expect(statusOf([unit('a', 'PUBLISHED', true)]).repairUsesPlan).toBe(true);
        expect(statusOf([unit('a', 'DRAFT', true)]).repairUsesPlan).toBe(false);
    });
});
