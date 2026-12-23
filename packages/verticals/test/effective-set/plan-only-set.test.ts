import { type CoverageSource, CoverageSourceSchema } from '@repo/billing-verticals-contract';
import { VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { resolveDurablePlanSet, resolvePlanOnlySet } from '../../src/effective-set/plan-only-set';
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

describe('resolveDurablePlanSet (HOS-3205)', () => {
    function temporarySource(type: 'COURTESY' | 'TRIAL', planVersionId: string): CoverageSource {
        return CoverageSourceSchema.parse({
            type,
            reference: { kind: 'PLAN_VERSION', planVersionId },
            scope: 'VERTICAL',
            target: null,
            // A trial whose clock never started is the one a fixture can resolve without a trial reader.
            since: type === 'TRIAL' ? 'NOT_STARTED' : SINCE,
            until: type === 'TRIAL' ? 'NOT_STARTED' : new Date('2026-02-01T00:00:00.000Z'),
            charged: null,
            floor: null
        });
    }

    it('counts the paid subscription', async () => {
        const f = fixture();
        const billing = {
            coverage: async () => ({ covered: true, sources: [planSource(f.planId)] })
        };

        const set = await resolveDurablePlanSet({ ...f.args, reader: f.reader, billing });

        expect(set.get('max_venue_active_events')).toBe(1);
    });

    it('ignores a temporary courtesy plan, so it never marks a pack as covered', async () => {
        const f = fixture();
        const billing = {
            coverage: async () => ({
                covered: true,
                sources: [temporarySource('COURTESY', f.planId)]
            })
        };

        const set = await resolveDurablePlanSet({ ...f.args, reader: f.reader, billing });

        expect(set.get('max_venue_active_events')).toBeUndefined();
        expect(set.get('manage_venue_events')).toBeUndefined();
    });

    it('ignores a trial', async () => {
        const f = fixture();
        const billing = {
            coverage: async () => ({ covered: true, sources: [temporarySource('TRIAL', f.planId)] })
        };

        const set = await resolveDurablePlanSet({ ...f.args, reader: f.reader, billing });

        expect(set.get('max_venue_active_events')).toBeUndefined();
    });
});
