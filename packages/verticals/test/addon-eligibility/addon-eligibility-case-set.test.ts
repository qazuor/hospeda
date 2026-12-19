import { type CoverageSource, CoverageSourceSchema } from '@repo/billing-verticals-contract';
import { addonEligibilityCaseSet } from '@repo/billing-verticals-contract/testing';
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

const EVENTS_PACK_ADDON = {
    addonId: 'events-pack',
    validity: 'WHILE_SUBSCRIPTION_ALIVE',
    validityDays: null,
    scopeType: 'VERTICAL_SUBSCRIPTION',
    entitlements: [],
    limits: [{ key: 'max_venue_active_events', value: 5 }]
} as const;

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
                                    aggregationStrategy: 'MAX'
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
