import { type CoverageSource, CoverageSourceSchema } from '@repo/billing-verticals-contract';
import { addonEligibilityCaseSet } from '@repo/billing-verticals-contract/testing';
import { VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { createAddonEligibility } from '../../src/addon-eligibility/create-addon-eligibility';
import { createInMemoryCatalog, planVersionRow } from '../plan-catalog/in-memory-catalog-reader';

const SINCE = new Date('2026-01-01T00:00:00.000Z');

function subscriptionSource(planVersionId: string): CoverageSource {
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

const EVENTS_PACK_ADDON = {
    addonId: 'events-pack',
    validity: 'WHILE_SUBSCRIPTION_ALIVE',
    validityDays: null,
    scopeType: 'VERTICAL_SUBSCRIPTION',
    entitlements: [],
    limits: [{ key: 'max_venue_active_events', value: 5 }]
} as const;

const EXPERIENCE_DEPARTURES_ADDON = {
    addonId: 'experience-departures',
    validity: 'WHILE_SUBSCRIPTION_ALIVE',
    validityDays: null,
    scopeType: 'VERTICAL_SUBSCRIPTION',
    entitlements: [{ key: 'manage_experience_departures' }],
    limits: [{ key: 'max_experience_departures', value: 5 }]
} as const;

const EXTRA_EXPERIENCE_DEPARTURES_ADDON = {
    addonId: 'extra-experience-departures-5',
    validity: 'WHILE_SUBSCRIPTION_ALIVE',
    validityDays: null,
    scopeType: 'VERTICAL_SUBSCRIPTION',
    entitlements: [],
    limits: [{ key: 'max_experience_departures', value: 5 }]
} as const;

function eligibilityWithSources(
    catalog: ReturnType<typeof createInMemoryCatalog>,
    sources: CoverageSource[]
) {
    return createAddonEligibility({
        reader: catalog.reader,
        billing: { coverage: async () => ({ covered: true, sources }) },
        trials: { findTrial: async () => null },
        businessLines: { findOwnerBusinessLines: async () => [] }
    }).addonEligibility;
}

describe('TEST:HOS-2292 — addonEligibility passes the inverse case set against the verticals implementation', () => {
    addonEligibilityCaseSet({
        describe,
        it,
        expect,
        makeHarness: async () => {
            const catalog = createInMemoryCatalog();
            const coverageByUser = new Map<
                string,
                { covered: boolean; sources: CoverageSource[] }
            >();
            const businessLinesByUser = new Map<string, readonly string[]>();
            let next = 0;
            const newId = () => {
                next += 1;
                return `u-${next}`;
            };
            const subject = createAddonEligibility({
                reader: catalog.reader,
                billing: {
                    coverage: async ({ userId }) =>
                        coverageByUser.get(userId) ?? { covered: false, sources: [] }
                },
                trials: { findTrial: async () => null },
                businessLines: {
                    findOwnerBusinessLines: async ({ userId }) =>
                        businessLinesByUser.get(userId) ?? []
                }
            });
            return {
                subject,
                arrangeEligible: async ({ vertical }) => {
                    const userId = newId();
                    const planVersionId = catalog.addPlanVersion(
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
                            limits: [
                                {
                                    key: 'max_venue_active_events',
                                    value: 1,
                                    aggregationStrategy: 'SUM'
                                }
                            ]
                        })
                    );
                    const addonVersionId = catalog.addAddonVersion(EVENTS_PACK_ADDON);
                    coverageByUser.set(userId, {
                        covered: true,
                        sources: [subscriptionSource(planVersionId)]
                    });
                    return { userId, addonVersionId };
                },
                arrangeNoCapacity: async ({ vertical }) => {
                    const userId = newId();
                    const planVersionId = catalog.addPlanVersion(planVersionRow({ vertical }));
                    const addonVersionId = catalog.addAddonVersion(EVENTS_PACK_ADDON);
                    coverageByUser.set(userId, {
                        covered: true,
                        sources: [subscriptionSource(planVersionId)]
                    });
                    return { userId, addonVersionId };
                }
            };
        }
    });
});

describe('createAddonEligibility (HOS-2738)', () => {
    it('uses addon-only departures capacity to make the extra pack eligible', async () => {
        // Arrange
        const catalog = createInMemoryCatalog();
        const planVersionId = catalog.addPlanVersion(planVersionRow({ vertical: 'experience' }));
        const baseAddonVersionId = catalog.addAddonVersion(EXPERIENCE_DEPARTURES_ADDON);
        const extraAddonVersionId = catalog.addAddonVersion(EXTRA_EXPERIENCE_DEPARTURES_ADDON);
        const addonEligibility = eligibilityWithSources(catalog, [
            subscriptionSource(planVersionId),
            addonSource(baseAddonVersionId)
        ]);

        // Act
        const result = await addonEligibility({
            userId: 'owner-with-base-addon',
            addonVersionId: extraAddonVersionId,
            vertical: VerticalEnum.EXPERIENCE
        });

        // Assert
        expect(result).toEqual({ eligible: true });
    });

    it('does not count addon-only bundle grants as already granted by the plan', async () => {
        // Arrange
        const catalog = createInMemoryCatalog();
        const planVersionId = catalog.addPlanVersion(planVersionRow({ vertical: 'experience' }));
        const baseAddonVersionId = catalog.addAddonVersion(EXPERIENCE_DEPARTURES_ADDON);
        const addonEligibility = eligibilityWithSources(catalog, [
            subscriptionSource(planVersionId),
            addonSource(baseAddonVersionId)
        ]);

        // Act
        const result = await addonEligibility({
            userId: 'owner-with-base-addon',
            addonVersionId: baseAddonVersionId,
            vertical: VerticalEnum.EXPERIENCE
        });

        // Assert
        expect(result).toEqual({ eligible: true });
    });
});
