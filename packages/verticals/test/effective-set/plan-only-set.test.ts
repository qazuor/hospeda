import { type CoverageSource, CoverageSourceSchema } from '@repo/billing-verticals-contract';
import { VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { resolvePlanOnlySet } from '../../src/effective-set/plan-only-set';
import { createInMemoryCatalog, planVersionRow } from '../plan-catalog/in-memory-catalog-reader';

const vertical = VerticalEnum.VENUE;
const userId = 'owner-1';
const SINCE = new Date('2026-01-01T00:00:00.000Z');

function planSource(planVersionId: string): CoverageSource {
    return CoverageSourceSchema.parse({
        type: 'SUBSCRIPTION',
        reference: { kind: 'PLAN_VERSION', planVersionId },
        scope: 'VERTICAL',
        target: null,
        since: SINCE,
        until: 'NO_KNOWN_DATE',
        charged: true,
        floor: null
    });
}

function addonSource(addonVersionId: string): CoverageSource {
    return CoverageSourceSchema.parse({
        type: 'ADDON',
        reference: { kind: 'ADDON_VERSION', addonVersionId },
        scope: 'VERTICAL',
        target: null,
        since: SINCE,
        until: 'NO_KNOWN_DATE',
        charged: null,
        floor: null
    });
}

function fixture() {
    const catalog = createInMemoryCatalog();
    const planId = catalog.addPlanVersion(
        planVersionRow({
            vertical,
            entitlements: [
                {
                    key: 'manage_venue_events',
                    planQuota: null,
                    trialQuota: null,
                    aggregationStrategy: 'MAX'
                }
            ],
            limits: [{ key: 'max_venue_active_events', value: 1, aggregationStrategy: 'SUM' }]
        })
    );
    const addonId = catalog.addAddonVersion({
        addonId: 'menu-languages',
        validity: 'WHILE_SUBSCRIPTION_ALIVE',
        validityDays: null,
        scopeType: 'VERTICAL_SUBSCRIPTION',
        entitlements: [{ key: 'multilingual_venue_menu' }],
        limits: []
    });
    return {
        reader: catalog.reader,
        planId,
        addonId,
        args: {
            userId,
            vertical,
            trials: {
                findTrial: async () => null
            }
        }
    };
}

describe('resolvePlanOnlySet (HOS-2292)', () => {
    it('keeps the plan keys and drops a key granted only by the add-on', async () => {
        // Arrange
        const f = fixture();
        const billing = {
            coverage: async () => ({
                covered: true,
                sources: [planSource(f.planId), addonSource(f.addonId)]
            })
        };

        // Act
        const planOnly = await resolvePlanOnlySet({ ...f.args, reader: f.reader, billing });

        // Assert
        expect(planOnly.get('manage_venue_events')).toBeGreaterThan(0);
        expect(planOnly.get('max_venue_active_events')).toBe(1);
        expect(planOnly.get('multilingual_venue_menu')).toBeUndefined();
    });

    it('returns an empty set for an owner covered only by an add-on (orphan complement discarded)', async () => {
        // Arrange
        const f = fixture();
        const billing = {
            coverage: async () => ({ covered: false, sources: [addonSource(f.addonId)] })
        };

        // Act
        const planOnly = await resolvePlanOnlySet({ ...f.args, reader: f.reader, billing });

        // Assert
        expect(planOnly.size).toBe(0);
    });

    it('folds the plan-only set exactly like the effective set, minus ADDON', async () => {
        // Arrange
        const f = fixture();
        const billing = {
            coverage: async () => ({
                covered: true,
                sources: [planSource(f.planId)]
            })
        };

        // Act
        const planOnly = await resolvePlanOnlySet({ ...f.args, reader: f.reader, billing });

        // Assert: the MAX entitlement folds to a positive value, the limit to its base.
        expect(planOnly.get('manage_venue_events')).toBe(Number.POSITIVE_INFINITY);
        expect(planOnly.get('max_venue_active_events')).toBe(1);
    });
});
