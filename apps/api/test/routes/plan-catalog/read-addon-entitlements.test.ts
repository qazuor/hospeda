/**
 * HOS-3121: the public catalog names the entitlement keys a vertical sells through a priced,
 * live add-on, so the comparison table can say «con complemento» without a map in code.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rowsHolder: {
    rows: { key: string; value?: number; compatibleVerticals: string[] }[];
} = { rows: [] };
const whereSpy = vi.fn();

vi.mock('@repo/db', () => {
    const chain = {
        from: () => chain,
        innerJoin: () => chain,
        where: (...args: unknown[]) => {
            whereSpy(...args);
            return Promise.resolve(rowsHolder.rows);
        }
    };
    return {
        getDb: () => ({ select: () => chain }),
        addonProducts: {
            versionId: 'versionId',
            retiredAt: 'retiredAt',
            price: 'price',
            compatibleVerticals: 'compatibleVerticals'
        },
        addonVersionEntitlements: { addonVersionId: 'addonVersionId', key: 'key' },
        addonVersionLimits: { addonVersionId: 'addonVersionId', key: 'key', value: 'value' }
    };
});

import {
    readPricedAddonEntitlements,
    readPricedAddonLimitIncrements
} from '../../../src/routes/plan-catalog/public/read-addon-entitlements';

describe('readPricedAddonEntitlements', () => {
    beforeEach(() => {
        rowsHolder.rows = [];
        whereSpy.mockClear();
    });

    it('keeps only the keys of add-ons compatible with the vertical, distinct and sorted', async () => {
        // Arrange
        rowsHolder.rows = [
            { key: 'can_upload_venue_video', compatibleVerticals: ['venue'] },
            { key: 'can_upload_accommodation_video', compatibleVerticals: ['accommodation'] },
            { key: 'view_advanced_stats', compatibleVerticals: ['venue'] },
            { key: 'can_upload_venue_video', compatibleVerticals: ['venue', 'experience'] }
        ];

        // Act
        const keys = await readPricedAddonEntitlements({ vertical: 'venue' });

        // Assert
        expect(keys).toEqual(['can_upload_venue_video', 'view_advanced_stats']);
        expect(whereSpy).toHaveBeenCalledTimes(1);
    });

    it('returns nothing when no priced add-on exists for the vertical', async () => {
        rowsHolder.rows = [
            { key: 'can_upload_accommodation_video', compatibleVerticals: ['accommodation'] }
        ];

        expect(await readPricedAddonEntitlements({ vertical: 'experience' })).toEqual([]);
    });
});

describe('readPricedAddonEntitlements source (the db mock cannot see the conditions)', () => {
    it('only counts live, priced products', () => {
        const source = readFileSync(
            join(__dirname, '../../../src/routes/plan-catalog/public/read-addon-entitlements.ts'),
            'utf8'
        );

        expect(source).toContain('isNull(addonProducts.retiredAt)');
        expect(source).toContain('gt(addonProducts.price, 0)');
    });
});

describe('readPricedAddonLimitIncrements (HOS-3204)', () => {
    beforeEach(() => {
        rowsHolder.rows = [];
    });

    it('maps each limit to the amount its add-on adds, for the vertical only', async () => {
        rowsHolder.rows = [
            { key: 'max_experience_departures', value: 5, compatibleVerticals: ['experience'] },
            { key: 'max_venue_photos', value: 9, compatibleVerticals: ['venue'] }
        ];

        expect(await readPricedAddonLimitIncrements({ vertical: 'experience' })).toEqual({
            addonLimitIncrements: { max_experience_departures: 5 },
            addonLimitsWithSeveralIncrements: []
        });
    });

    it('keeps the smallest positive amount when several add-ons raise one limit', async () => {
        rowsHolder.rows = [
            { key: 'max_experience_departures', value: 20, compatibleVerticals: ['experience'] },
            { key: 'max_experience_departures', value: 5, compatibleVerticals: ['experience'] },
            { key: 'max_experience_departures', value: 0, compatibleVerticals: ['experience'] }
        ];

        expect(await readPricedAddonLimitIncrements({ vertical: 'experience' })).toEqual({
            addonLimitIncrements: { max_experience_departures: 5 },
            addonLimitsWithSeveralIncrements: ['max_experience_departures']
        });
    });

    it('does not count two add-ons of the same amount as several', async () => {
        rowsHolder.rows = [
            { key: 'max_experience_departures', value: 5, compatibleVerticals: ['experience'] },
            { key: 'max_experience_departures', value: 5, compatibleVerticals: ['experience'] }
        ];

        expect(await readPricedAddonLimitIncrements({ vertical: 'experience' })).toEqual({
            addonLimitIncrements: { max_experience_departures: 5 },
            addonLimitsWithSeveralIncrements: []
        });
    });

    it('leaves out a limit whose rows carry no positive amount', async () => {
        rowsHolder.rows = [
            { key: 'max_experience_departures', value: 0, compatibleVerticals: ['experience'] }
        ];

        expect(await readPricedAddonLimitIncrements({ vertical: 'experience' })).toEqual({
            addonLimitIncrements: {},
            addonLimitsWithSeveralIncrements: []
        });
    });
});

describe('readPricedAddonLimitIncrements source (the db mock cannot see the conditions)', () => {
    it('only counts live, priced products', () => {
        const source = readFileSync(
            join(__dirname, '../../../src/routes/plan-catalog/public/read-addon-entitlements.ts'),
            'utf8'
        );
        const start = source.indexOf('export async function readPricedAddonLimitIncrements');
        const body = source.slice(start);

        expect(start).toBeGreaterThan(-1);
        expect(body).toContain('isNull(addonProducts.retiredAt)');
        expect(body).toContain('gt(addonProducts.price, 0)');
    });
});
