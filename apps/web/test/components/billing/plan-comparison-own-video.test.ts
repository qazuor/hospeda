/**
 * @file plan-comparison-own-video.test.ts
 * @description HOS-3121: the «Video propio (MP4)» row of the plan comparison table in the
 * three listing verticals. Basico reads «con complemento» only while the catalog sells a
 * priced add-on granting the key; Pro and Premium read «incluido» from their own entitlements.
 */

import billingEn from '@repo/i18n/locales/en/billing.json';
import billingEs from '@repo/i18n/locales/es/billing.json';
import billingPt from '@repo/i18n/locales/pt/billing.json';
import { describe, expect, it } from 'vitest';
import {
    type GroupConfig,
    type PlanCellSource,
    resolveCell
} from '@/components/billing/plan-comparison-rows';
import { getComparisonGroups } from '@/components/billing/plan-comparison-table.helpers';
import { fetchPublicPlans } from '@/lib/billing/fetch-plans';

const AUDIENCES = [
    { audience: 'owner', key: 'can_upload_accommodation_video' },
    { audience: 'venue', key: 'can_upload_venue_video' },
    { audience: 'experience', key: 'can_upload_experience_video' }
] as const;

function findOwnVideoRow({ groups }: { readonly groups: readonly GroupConfig[] }) {
    return groups.flatMap((group) => group.rows).find((row) => row.id === 'ownVideo');
}

function plans({
    key,
    addonEntitlements
}: {
    readonly key: string;
    readonly addonEntitlements: readonly string[] | undefined;
}): readonly PlanCellSource[] {
    return [
        { slug: 'basico', limits: {}, entitlements: [], addonEntitlements },
        { slug: 'pro', limits: {}, entitlements: [key], addonEntitlements },
        { slug: 'premium', limits: {}, entitlements: [key], addonEntitlements }
    ];
}

describe.each(AUDIENCES)('own video row ($audience)', ({ audience, key }) => {
    const row = findOwnVideoRow({ groups: getComparisonGroups(audience) });

    it('exists and reads the vertical own-video entitlement, flagged as add-on capable', () => {
        expect(row?.cell).toEqual({ kind: 'entitlement', key, addonOffered: true });
        expect(row?.labelKey).toBe('billing.comparison.row.ownVideo');
    });

    it('shows Basico «con complemento» and Pro/Premium «incluido" when the add-on is priced', () => {
        // Arrange
        const columns = plans({ key, addonEntitlements: [key] });

        // Act
        const cells = columns.map((plan) => resolveCell({ cell: row!.cell, plan }));

        // Assert
        expect(cells).toEqual(['addon', 'yes', 'yes']);
    });

    it.each([
        ['an empty add-on list', [] as readonly string[]],
        ['an API that predates the field', undefined],
        ['an add-on of another vertical', ['can_upload_other_video']]
    ])('shows Basico «no incluido» with %s', (_label, addonEntitlements) => {
        const columns = plans({ key, addonEntitlements });

        const cells = columns.map((plan) => resolveCell({ cell: row!.cell, plan }));

        expect(cells).toEqual(['no', 'yes', 'yes']);
    });

    it('derives from the catalog: a plan that gains the key flips to «incluido»', () => {
        const basico: PlanCellSource = {
            slug: 'basico',
            limits: {},
            entitlements: [key],
            addonEntitlements: [key]
        };

        expect(resolveCell({ cell: row!.cell, plan: basico })).toBe('yes');
    });
});

describe('own video row copy', () => {
    it.each([
        ['es', billingEs, 'Video propio (MP4)', 'Con complemento'],
        ['en', billingEn, 'Own video (MP4)', 'With add-on'],
        ['pt', billingPt, 'Vídeo próprio (MP4)', 'Com complemento']
    ])('%s has the label, the description and the add-on text', (_locale, bundle, label, addon) => {
        expect(bundle.comparison.row.ownVideo).toBe(label);
        expect(bundle.comparison.rowDesc.ownVideo.length).toBeGreaterThan(0);
        expect(bundle.comparison.withAddon).toBe(addon);
    });
});

describe('fetchPublicPlans addonEntitlements', () => {
    const planPayload = {
        planId: '11111111-1111-4111-8111-111111111111',
        planVersionId: '22222222-2222-4222-8222-222222222222',
        slug: 'venue-basico',
        name: 'Basico',
        description: null,
        pricingOrder: 1,
        rank: 1,
        trialDays: 0,
        inheritsTouristVip: false,
        entitlements: [],
        limits: {},
        billingOptions: [
            {
                id: '33333333-3333-4333-8333-333333333333',
                cycle: 'monthly',
                amount: 100,
                currency: 'ARS'
            }
        ]
    };

    async function read({
        addonEntitlements,
        addonLimitIncrements,
        addonLimitsWithSeveralIncrements
    }: {
        readonly addonEntitlements?: string[];
        readonly addonLimitIncrements?: Record<string, number>;
        readonly addonLimitsWithSeveralIncrements?: string[];
    }) {
        const original = globalThis.fetch;
        globalThis.fetch = (async () =>
            new Response(
                JSON.stringify({
                    success: true,
                    data: {
                        vertical: 'venue',
                        plans: [planPayload],
                        floor: null,
                        ...(addonEntitlements ? { addonEntitlements } : {}),
                        ...(addonLimitIncrements ? { addonLimitIncrements } : {}),
                        ...(addonLimitsWithSeveralIncrements
                            ? { addonLimitsWithSeveralIncrements }
                            : {})
                    }
                })
            )) as typeof fetch;
        try {
            return await fetchPublicPlans({ vertical: 'venue', apiUrl: 'http://api.test' });
        } finally {
            globalThis.fetch = original;
        }
    }

    it('carries the catalog list onto every plan', async () => {
        const result = await read({ addonEntitlements: ['can_upload_venue_video'] });

        expect(result.ok && result.plans[0]?.addonEntitlements).toEqual(['can_upload_venue_video']);
    });

    it('promises nothing when the API sends no list', async () => {
        const result = await read({});

        expect(result.ok && result.plans[0]?.addonEntitlements).toEqual([]);
    });

    it('carries the add-on increments onto every plan (HOS-3204)', async () => {
        const result = await read({ addonLimitIncrements: { max_experience_departures: 5 } });

        expect(result.ok && result.plans[0]?.addonLimitIncrements).toEqual({
            max_experience_departures: 5
        });
    });

    it('sends no increments when the API predates the field', async () => {
        const result = await read({});

        expect(result.ok && result.plans[0]?.addonLimitIncrements).toEqual({});
    });

    it('carries the limits sold in several amounts onto every plan (HOS-3204)', async () => {
        const result = await read({
            addonLimitsWithSeveralIncrements: ['max_experience_departures']
        });

        expect(result.ok && result.plans[0]?.addonLimitsWithSeveralIncrements).toEqual([
            'max_experience_departures'
        ]);
    });
});
