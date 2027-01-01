import { UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    complementHasCapabilities,
    privatePlanContent,
    privatePlanDraft,
    privatePlanResult
} from '@/features/billing-agreements/lib/private-plan-draft';
import { ADDON, options, privatePlan } from './private-plan-fixture';

describe('private plan own values', () => {
    it('keeps unlimited and MAX values, with a removal warning, instead of subtracting them', () => {
        const plan = {
            ...privatePlan,
            currentVersion: {
                ...privatePlan.currentVersion,
                ownLimits: [
                    {
                        key: 'max_photos_per_venue',
                        value: UNLIMITED_LIMIT_VALUE,
                        alsoFromComplement: false
                    },
                    { key: 'max_search_history_entries', value: 50, alsoFromComplement: true }
                ]
            }
        };
        const draft = privatePlanDraft({
            base: { ...plan, ...plan.currentVersion, visibility: 'PRIVATE' },
            privatePlan: plan
        })!;
        draft.complements = [];
        expect(privatePlanContent({ draft }).limits).toEqual([
            { key: 'max_photos_per_venue', value: UNLIMITED_LIMIT_VALUE },
            { key: 'max_search_history_entries', value: 50 }
        ]);
        expect(draft.retainedKeys).toEqual(
            expect.arrayContaining(['max_photos_per_venue', 'max_search_history_entries'])
        );
    });
    it('folds 10 + 20 × 2 to 50 but sends only 10', () => {
        const draft = privatePlanDraft({ base: options.basePlans[0]! })!;
        draft.complements = [{ addonVersionId: ADDON, quantity: 2 }];
        expect(privatePlanResult({ draft, options })).toMatchObject({
            ok: true,
            limits: [{ key: 'max_photos_per_venue', value: 50 }]
        });
        expect(privatePlanContent({ draft }).limits).toEqual([
            { key: 'max_photos_per_venue', value: 10 }
        ]);
    });
    it('reopens private versions from own values and keeps inseparable entitlements after removal', () => {
        const draft = privatePlanDraft({
            base: { ...privatePlan, ...privatePlan.currentVersion, visibility: 'PRIVATE' },
            privatePlan
        })!;
        expect(privatePlanResult({ draft, options })).toMatchObject({
            ok: true,
            limits: privatePlan.currentVersion.limits
        });
        expect(privatePlanContent({ draft }).entitlements).toEqual([
            { key: 'featured_listing', planQuota: null }
        ]);
        expect(draft.retainedKeys).toContain('featured_listing');
        draft.complements = [];
        expect(privatePlanResult({ draft, options })).toMatchObject({
            ok: true,
            limits: [{ key: 'max_photos_per_venue', value: 10 }],
            entitlements: [{ key: 'featured_listing', planQuota: null }]
        });
    });
    it('offers a complement only when the plan or a chosen complement grants the capability it needs', () => {
        const draft = privatePlanDraft({ base: options.basePlans[0]! })!;
        const candidate = {
            ...options.complements[0]!,
            grants: {
                entitlements: [],
                limits: [{ key: 'max_active_promotions' as const, value: 20 }]
            }
        };
        const granting = {
            ...options.complements[1]!,
            grants: { entitlements: ['create_promotions' as const], limits: [] }
        };
        const all = { ...options, complements: [candidate, granting] };
        const can = (value: typeof draft) =>
            complementHasCapabilities({ draft: value, options: all, candidate });
        expect(can(draft)).toBe(false);
        expect(
            can({
                ...draft,
                entitlements: [
                    { rowId: 'x', key: 'create_promotions', planQuota: '', trialQuota: '' }
                ]
            })
        ).toBe(true);
        expect(
            can({
                ...draft,
                complements: [{ addonVersionId: granting.addonVersionId, quantity: 1 }]
            })
        ).toBe(true);
    });
    it('never guesses private own values from options when the private read is missing', () => {
        expect(
            privatePlanDraft({ base: { ...options.basePlans[0]!, visibility: 'PRIVATE' } })
        ).toBeNull();
    });
});
