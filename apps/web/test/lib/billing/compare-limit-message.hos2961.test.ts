/**
 * @file compare-limit-message.hos2961.test.ts
 * @description The shared limit message builder (HOS-2961): bigger plan named
 * from the catalog, unlimited said in words, plain message without an upgrade.
 */
import { describe, expect, it } from 'vitest';
import {
    buildCompareLimitMessage,
    compareUpgradeHint
} from '../../../src/lib/billing/compare-limit-message';

const t = (key: string, fallback?: string, params?: Record<string, unknown>): string =>
    key === 'accommodations.comparison.gate.upgradeHintUnlimited'
        ? `With ${String(params?.plan)} unlimited.`
        : (fallback ?? key);
const tPlural = (key: string, count: number, params?: Record<string, unknown>): string =>
    key === 'accommodations.comparison.gate.upgradeHint'
        ? `With ${String(params?.plan)} up to ${count}.`
        : `Limit ${String(params?.max)}.`;

const base = { t, tPlural, pricingHref: '/es/planes-turistas/' };

describe('buildCompareLimitMessage', () => {
    it('names the bigger plan and carries the plans action', () => {
        const result = buildCompareLimitMessage({
            ...base,
            maxItems: 2,
            upgrades: [{ name: 'Plan Mayor', capacity: 5 }]
        });

        expect(result.message).toBe('Limit 2. With Plan Mayor up to 5.');
        expect(result.upgrade?.name).toBe('Plan Mayor');
        expect(result.action).toEqual({ label: 'Ver planes', href: '/es/planes-turistas/' });
    });

    it('says an unlimited plan in words, never as a number', () => {
        const result = buildCompareLimitMessage({
            ...base,
            maxItems: 5,
            upgrades: [{ name: 'Plan Top', capacity: 'unlimited' }]
        });

        expect(result.message).toBe('Limit 5. With Plan Top unlimited.');
        expect(result.message).not.toMatch(/2147483647/);
    });

    it('skips plans that do not beat the viewer cap and picks the first that does', () => {
        const result = buildCompareLimitMessage({
            ...base,
            maxItems: 5,
            upgrades: [
                { name: 'Mid', capacity: 5 },
                { name: 'Big', capacity: 8 }
            ]
        });

        expect(result.upgrade?.name).toBe('Big');
    });

    it.each([
        ['no catalog read', undefined],
        ['an empty catalog', []],
        ['the viewer already on the top plan', [{ name: 'Top', capacity: 5 }]]
    ] as const)('keeps the plain message without action for %s', (_label, upgrades) => {
        const result = buildCompareLimitMessage({ ...base, maxItems: 5, upgrades });

        expect(result.message).toBe('Limit 5.');
        expect(result.upgrade).toBeUndefined();
        expect(result.action).toBeUndefined();
    });
});

describe('buildCompareLimitMessage with an unknown cap', () => {
    it.each([
        0,
        -1,
        Number.NaN
    ])('offers no upgrade and says no number for maxItems %s', (maxItems) => {
        const result = buildCompareLimitMessage({
            ...base,
            maxItems,
            upgrades: [{ name: 'Plan Mayor', capacity: 5 }]
        });

        expect(result.upgrade).toBeUndefined();
        expect(result.action).toBeUndefined();
        expect(result.message).not.toMatch(/Limit|Plan Mayor/);
    });
});

describe('compareUpgradeHint', () => {
    it('uses the counted form for a number', () => {
        expect(compareUpgradeHint({ t, tPlural, upgrade: { name: 'X', capacity: 3 } })).toBe(
            'With X up to 3.'
        );
    });
});
