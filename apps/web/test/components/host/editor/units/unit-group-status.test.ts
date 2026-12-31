/**
 * @file unit-group-status.test.ts
 * @description The status of a group of units in the owner's list (HOS-55, U7.5).
 */

import type { OwnerListedUnitGroup } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    resolvePlanUse,
    resolveUnitGroupStatus
} from '@/components/host/editor/units/unit-group-status';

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
    resolveUnitGroupStatus({
        group: { units: [...units], missing },
        publicationStatus: 'PUBLISHED'
    });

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
            shown: 1,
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

    it('counts a unit in repair only as in repair', () => {
        const units = [unit('a', 'PUBLISHED', true), unit('b', 'STORED', true), unit('c')];
        expect(statusOf(units)).toMatchObject({ kind: 'draft', shown: 0, stored: 0, inRepair: 2 });
    });

    it('shows nothing of a listing that is not published', () => {
        const group = { units: [unit('a', 'PUBLISHED')], missing: [] };
        expect(resolveUnitGroupStatus({ group, publicationStatus: 'DRAFT' })).toMatchObject({
            kind: 'draft',
            shown: 0
        });
    });
});

describe('resolvePlanUse', () => {
    const working = unit('a', 'PUBLISHED');
    const broken = unit('b', 'PUBLISHED', true);

    it.each([
        ['PUBLISHED', [working, broken, unit('c')], { total: 2, inRepair: 1 }],
        ['UNPUBLISHED_BY_BILLING', [working, broken], { total: 0, inRepair: 0 }],
        ['UNPUBLISHED_BY_BILLING', [broken], { total: 1, inRepair: 1 }],
        ['DRAFT', [broken], { total: 0, inRepair: 0 }]
    ] as const)('counts like the cap of the API (%s)', (publicationStatus, units, use) => {
        expect(resolvePlanUse({ units, publicationStatus })).toEqual(use);
    });
});
