/**
 * @file plan-comparison-addon-rows.test.ts
 * @description HOS-3196: capacity and feature add-ons read «con complemento» in the venue and
 * experience comparison tables, derived from the loaded catalog the same way «Solo VIP» is,
 * and the verified-seal row speaks of the vertical it belongs to.
 */

import billingEn from '@repo/i18n/locales/en/billing.json';
import billingEs from '@repo/i18n/locales/es/billing.json';
import billingPt from '@repo/i18n/locales/pt/billing.json';
import { describe, expect, it } from 'vitest';
import {
    type GroupConfig,
    hasLimitAddon,
    type PlanCellSource,
    resolveCell
} from '@/components/billing/plan-comparison-rows';
import { getComparisonGroups } from '@/components/billing/plan-comparison-table.helpers';

function findRow({ groups, id }: { readonly groups: readonly GroupConfig[]; readonly id: string }) {
    const row = groups.flatMap((group) => group.rows).find((candidate) => candidate.id === id);
    if (!row) throw new Error(`row ${id} not found`);
    return row;
}

const MENU_KEY = 'multilingual_venue_menu';
const DEPARTURES_KEY = 'manage_experience_departures';
const DEPARTURES_LIMIT = 'max_experience_departures';

describe('catalog rows are add-on capable', () => {
    it.each(['venue', 'experience'] as const)('every %s catalog row opts in', (audience) => {
        const group = getComparisonGroups(audience).find((g) => g.id === 'catalogSections');

        expect(group?.rows.length).toBeGreaterThan(0);
        for (const row of group?.rows ?? []) {
            expect(row.cell).toMatchObject({ kind: 'entitlement', addonOffered: true });
        }
    });

    it('shows «Carta en varios idiomas» as add-on on venue Basico and included where granted', () => {
        const row = findRow({ groups: getComparisonGroups('venue'), id: 'multilingualMenu' });
        const catalog = { addonEntitlements: [MENU_KEY] };
        const basico: PlanCellSource = { slug: 'basico', limits: {}, entitlements: [], ...catalog };
        const pro: PlanCellSource = { slug: 'pro', limits: {}, entitlements: [], ...catalog };
        const premium: PlanCellSource = {
            slug: 'premium',
            limits: {},
            entitlements: [MENU_KEY],
            ...catalog
        };

        expect([basico, pro, premium].map((plan) => resolveCell({ cell: row.cell, plan }))).toEqual(
            ['addon', 'addon', 'yes']
        );
    });

    it('keeps «no incluido» when the catalog sells no such add-on', () => {
        const row = findRow({ groups: getComparisonGroups('venue'), id: 'multilingualMenu' });
        const plan: PlanCellSource = { slug: 'pro', limits: {}, entitlements: [] };

        expect(resolveCell({ cell: row.cell, plan })).toBe('no');
    });

    it('shows «Salidas programadas» as add-on on experience Basico', () => {
        const row = findRow({
            groups: getComparisonGroups('experience'),
            id: 'experienceDepartures'
        });
        const basico: PlanCellSource = {
            slug: 'basico',
            limits: {},
            entitlements: [],
            addonEntitlements: [DEPARTURES_KEY]
        };

        expect(resolveCell({ cell: row.cell, plan: basico })).toBe('addon');
    });
});

describe('the departures cap mentions its add-on', () => {
    const row = findRow({
        groups: getComparisonGroups('experience'),
        id: 'experienceDepartureLimit'
    });
    const catalog = { addonLimits: [DEPARTURES_LIMIT] };

    it('flags the row as add-on capable', () => {
        expect(row.cell).toMatchObject({ kind: 'limit', addonOffered: true });
    });

    it('keeps the plan number and mentions the add-on when the catalog raises the limit', () => {
        const pro: PlanCellSource = {
            slug: 'pro',
            limits: { [DEPARTURES_LIMIT]: 10 },
            entitlements: [],
            ...catalog
        };

        expect(resolveCell({ cell: row.cell, plan: pro })).toBe(10);
        expect(hasLimitAddon({ cell: row.cell, plan: pro })).toBe(true);
    });

    it('reads «con complemento» for a plan with no cap of its own', () => {
        const basico: PlanCellSource = { slug: 'basico', limits: {}, entitlements: [], ...catalog };

        expect(resolveCell({ cell: row.cell, plan: basico })).toBe('addon');
    });

    it('says nothing when the catalog does not raise the limit', () => {
        const pro: PlanCellSource = {
            slug: 'pro',
            limits: { [DEPARTURES_LIMIT]: 10 },
            entitlements: []
        };

        expect(hasLimitAddon({ cell: row.cell, plan: pro })).toBe(false);
        expect(resolveCell({ cell: row.cell, plan: { ...pro, limits: {} } })).toBe('no');
    });
});

describe('verified seal row per vertical', () => {
    it.each([
        ['venue', 'venueVerificationBadge', ['local'], ['venue'], ['local']],
        [
            'experience',
            'experienceVerificationBadge',
            ['experiencia'],
            ['experience'],
            ['experiência']
        ]
    ] as const)('%s uses its own copy in es, en and pt', (audience, rowId, es, en, pt) => {
        const row = findRow({ groups: getComparisonGroups(audience), id: rowId });

        expect(row.labelKey).toBe(`billing.comparison.row.${rowId}`);
        for (const [bundle, words] of [
            [billingEs, es],
            [billingEn, en],
            [billingPt, pt]
        ] as const) {
            const label = (bundle.comparison.row as Record<string, string>)[rowId] ?? '';
            const desc = (bundle.comparison.rowDesc as Record<string, string>)[rowId] ?? '';
            for (const word of words) {
                expect(label.toLowerCase()).toContain(word);
                expect(desc.toLowerCase()).toContain(word);
            }
            expect(label.toLowerCase()).not.toMatch(/propiedad|property|propriedade/);
        }
    });
});
