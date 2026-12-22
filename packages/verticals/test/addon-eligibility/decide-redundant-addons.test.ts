import { UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    decideRedundantAddons,
    type RedundantAddonCandidate
} from '../../src/addon-eligibility/decide-redundant-addons';

const EVENTS = 'max_venue_active_events';
const GUEST_LIST = 'max_venue_guest_list_size';

const pack = (overrides: Partial<RedundantAddonCandidate> = {}): RedundantAddonCandidate => ({
    addonInstanceId: 'pack-1',
    entitlementKeys: [],
    limits: [{ key: EVENTS, amount: 5 }],
    boughtBeforePlanChange: true,
    businessLines: ['nightlife'],
    ...overrides
});

describe('decideRedundantAddons (HOS-3205)', () => {
    it('PLAN_COVERS when the new plan limit reaches the previous limit plus the pack', () => {
        const result = decideRedundantAddons({
            vertical: 'venue',
            packs: [pack()],
            planOnly: new Map([[EVENTS, 10]]),
            previousPlanLimits: new Map([[EVENTS, 5]])
        });
        expect(result).toEqual([{ addonInstanceId: 'pack-1', reason: 'PLAN_COVERS' }]);
    });

    it('PLAN_COVERS when the new plan limit is unlimited, whatever the previous one was', () => {
        const result = decideRedundantAddons({
            vertical: 'venue',
            packs: [pack()],
            planOnly: new Map([[EVENTS, UNLIMITED_LIMIT_VALUE]])
        });
        expect(result).toEqual([{ addonInstanceId: 'pack-1', reason: 'PLAN_COVERS' }]);
    });

    it('keeps the pack when the new plan limit is below the previous limit plus the pack', () => {
        const result = decideRedundantAddons({
            vertical: 'venue',
            packs: [pack()],
            planOnly: new Map([[EVENTS, 9]]),
            previousPlanLimits: new Map([[EVENTS, 5]])
        });
        expect(result).toEqual([]);
    });

    it('never compares a pack bought after the change against the previous plan', () => {
        const result = decideRedundantAddons({
            vertical: 'venue',
            packs: [pack({ boughtBeforePlanChange: false })],
            planOnly: new Map([[EVENTS, 50]]),
            previousPlanLimits: new Map([[EVENTS, 5]])
        });
        expect(result).toEqual([]);
    });

    it('does not guess without a previous plan on a finite limit', () => {
        const result = decideRedundantAddons({
            vertical: 'venue',
            packs: [pack()],
            planOnly: new Map([[EVENTS, 50]])
        });
        expect(result).toEqual([]);
    });

    it('requires every limit of the pack to be covered', () => {
        const result = decideRedundantAddons({
            vertical: 'venue',
            packs: [
                pack({
                    limits: [
                        { key: EVENTS, amount: 5 },
                        { key: 'max_venue_promos', amount: 5 }
                    ]
                })
            ],
            planOnly: new Map([[EVENTS, 10]]),
            previousPlanLimits: new Map([[EVENTS, 5]])
        });
        expect(result).toEqual([]);
    });

    it('RUBRO_UNUSED when the rubro lacks the capability the pack extends', () => {
        const result = decideRedundantAddons({
            vertical: 'venue',
            packs: [
                pack({
                    addonInstanceId: 'guest-list',
                    limits: [{ key: GUEST_LIST, amount: 100 }],
                    businessLines: ['food']
                })
            ],
            planOnly: new Map([[GUEST_LIST, 100]]),
            previousPlanLimits: new Map([[GUEST_LIST, 100]])
        });
        expect(result).toEqual([{ addonInstanceId: 'guest-list', reason: 'RUBRO_UNUSED' }]);
    });

    it('keeps a guest-list pack on a nightlife venue', () => {
        const result = decideRedundantAddons({
            vertical: 'venue',
            packs: [
                pack({ limits: [{ key: GUEST_LIST, amount: 100 }], businessLines: ['nightlife'] })
            ],
            planOnly: new Map([[GUEST_LIST, 100]]),
            previousPlanLimits: new Map([[GUEST_LIST, 100]])
        });
        expect(result).toEqual([]);
    });

    it('an entitlement-only pack is covered when the plan grants the entitlement', () => {
        const result = decideRedundantAddons({
            vertical: 'venue',
            packs: [pack({ entitlementKeys: ['manage_venue_events'], limits: [] })],
            planOnly: new Map([['manage_venue_events', 1]])
        });
        expect(result).toEqual([{ addonInstanceId: 'pack-1', reason: 'PLAN_COVERS' }]);
    });

    it('a pack with no effects is never redundant', () => {
        const result = decideRedundantAddons({
            vertical: 'venue',
            packs: [pack({ limits: [] })],
            planOnly: new Map([[EVENTS, UNLIMITED_LIMIT_VALUE]])
        });
        expect(result).toEqual([]);
    });

    it('never flags the rubro of a pack whose business lines are unknown', () => {
        const result = decideRedundantAddons({
            vertical: 'venue',
            packs: [pack({ limits: [{ key: GUEST_LIST, amount: 100 }], businessLines: [] })],
            planOnly: new Map([[GUEST_LIST, 100]])
        });
        expect(result).toEqual([]);
    });
});
