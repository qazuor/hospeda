/**
 * @file plan-comparison-accommodation-vip-row.test.ts
 * @description HOS-2262: the «Solo VIP» row of the accommodation plan table. It reads its
 * key from the catalog, reads «con complemento» on the tiers that buy the `solo-vip`
 * add-on (Basic and Pro), «incluido» on Premium, and has a real text in es, en and pt.
 */

import billingEn from '@repo/i18n/locales/en/billing.json';
import billingEs from '@repo/i18n/locales/es/billing.json';
import billingPt from '@repo/i18n/locales/pt/billing.json';
import { EntitlementKeyEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { type PlanCellSource, resolveCell } from '@/components/billing/plan-comparison-rows';
import { getComparisonGroups } from '@/components/billing/plan-comparison-table.helpers';

const KEY = EntitlementKeyEnum.VIP_ONLY_PROMOTIONS;

const row = getComparisonGroups('owner')
    .flatMap((group) => group.rows)
    .find((candidate) => candidate.id === 'vipOnlyPromotions');

describe('accommodation «Solo VIP» row', () => {
    it('exists, reads the catalog key and is flagged as add-on capable', () => {
        expect(row?.cell).toEqual({ kind: 'entitlement', key: KEY, addonOffered: true });
    });

    it('reads «con complemento» on Basic and Pro and «incluido» on Premium', () => {
        const addonEntitlements = [KEY];
        const columns = [
            { slug: 'basico', limits: {}, entitlements: [], addonEntitlements },
            { slug: 'pro', limits: {}, entitlements: [], addonEntitlements },
            { slug: 'premium', limits: {}, entitlements: [KEY], addonEntitlements }
        ] as unknown as readonly PlanCellSource[];

        const cells = columns.map((plan) => resolveCell({ cell: row!.cell, plan }));

        expect(cells).toEqual(['addon', 'addon', 'yes']);
    });

    it.each(['row', 'rowDesc'] as const)('has a translated %s text in es, en and pt', (kind) => {
        const es = (billingEs.comparison[kind] as Record<string, string>).vipOnlyPromotions;
        expect(es).toBeTruthy();
        for (const locale of [billingEn, billingPt]) {
            const text = (locale.comparison[kind] as Record<string, string>).vipOnlyPromotions;
            expect(text).toBeTruthy();
            expect(text).not.toBe(es);
        }
    });
});
