/**
 * HOS-2780 spec 7.10: the integration catalog assembly, without a database. The
 * plan readers and the addon read are injected; the body shape, the vertical order,
 * the partner `trialDays` rule and the ETag byte format are pinned.
 */
import { createHash } from 'node:crypto';
import type { IntegrationCatalogModel } from '@repo/db';
import { describe, expect, it, vi } from 'vitest';
import {
    buildIntegrationCatalog,
    canonicalJson,
    type IntegrationCatalogPlanReaders,
    integrationCatalogEtag
} from '../../../src/services/integration/build-integration-catalog';

const PLAN_ID = '11111111-1111-4111-8111-111111111111';
const VERSION_ID = '22222222-2222-4222-8222-222222222222';
const OPTION_ID = '33333333-3333-4333-8333-333333333333';
const ADDON_ID = '44444444-4444-4444-8444-444444444444';

function readers(): IntegrationCatalogPlanReaders & {
    readonly readCurrentTrialPlanDays: ReturnType<typeof vi.fn>;
} {
    return {
        readSellablePlans: vi.fn(async ({ vertical }: { readonly vertical: string }) =>
            vertical === 'accommodation'
                ? [
                      {
                          planId: PLAN_ID,
                          planVersionId: VERSION_ID,
                          slug: 'basico',
                          name: 'Básico',
                          rank: 1,
                          family: 'COMPLEX' as const,
                          billingOptions: [
                              { id: OPTION_ID, cycle: 'monthly', amount: 150000, currency: 'ARS' }
                          ]
                      }
                  ]
                : []
        ),
        readCurrentTrialPlanDays: vi.fn(async () => 30)
    };
}

const catalogModel = {
    listLiveAddonProducts: vi.fn(async () => [
        {
            addonId: ADDON_ID,
            productId: 'p1',
            slug: 'destacado',
            name: 'Destacado',
            chargeKind: 'PERIODICO',
            cycle: 'monthly',
            price: 5000,
            currency: 'ARS',
            compatibleVerticals: ['accommodation']
        }
    ])
    // TYPE-WORKAROUND: a partial fake of the model class; only the method used is stubbed.
} as unknown as IntegrationCatalogModel;

describe('buildIntegrationCatalog', () => {
    it('assembles the contract body in vertical order, with null trial days for partner', async () => {
        // Arrange
        const planReaders = readers();

        // Act
        const { catalog, etag } = await buildIntegrationCatalog({
            now: new Date('2026-12-01T10:00:00.000Z'),
            readers: planReaders,
            catalogModel
        });

        // Assert
        expect(catalog).toEqual({
            generatedAt: '2026-12-01T10:00:00.000Z',
            verticals: [
                {
                    vertical: 'accommodation',
                    trialDays: 30,
                    plans: [
                        {
                            planId: PLAN_ID,
                            planSlug: 'basico',
                            planName: 'Básico',
                            planVersionId: VERSION_ID,
                            rank: 1,
                            family: 'COMPLEX',
                            options: [
                                {
                                    billingOptionId: OPTION_ID,
                                    billingCycle: 'monthly',
                                    cycleMonths: 1,
                                    amountMinor: 150000,
                                    currency: 'ARS'
                                }
                            ]
                        }
                    ]
                },
                { vertical: 'venue', trialDays: 30, plans: [] },
                { vertical: 'experience', trialDays: 30, plans: [] },
                { vertical: 'tourist', trialDays: 30, plans: [] },
                { vertical: 'partner', trialDays: null, plans: [] }
            ],
            addons: [
                {
                    addonId: ADDON_ID,
                    slug: 'destacado',
                    name: 'Destacado',
                    chargeKind: 'PERIODICO',
                    cycle: 'monthly',
                    priceMinor: 5000,
                    currency: 'ARS',
                    compatibleVerticals: ['accommodation']
                }
            ]
        });
        expect(planReaders.readCurrentTrialPlanDays).not.toHaveBeenCalledWith({
            vertical: 'partner'
        });
        expect(etag).toBe(integrationCatalogEtag({ catalog }));
    });

    it('omits the category of a plan without one (HOS-55)', async () => {
        // Arrange
        const base = readers();
        const planReaders: IntegrationCatalogPlanReaders = {
            ...base,
            readSellablePlans: async (input) =>
                (await base.readSellablePlans(input)).map((plan) => ({ ...plan, family: null }))
        };

        // Act
        const { catalog } = await buildIntegrationCatalog({
            now: new Date('2026-12-01T10:00:00.000Z'),
            readers: planReaders,
            catalogModel
        });

        // Assert
        expect(catalog.verticals[0]?.plans).toHaveLength(1);
        expect(catalog.verticals[0]?.plans[0]).not.toHaveProperty('family');
    });

    it('keeps the ETag when only generatedAt changes', async () => {
        // Act
        const first = await buildIntegrationCatalog({
            now: new Date('2026-12-01T10:00:00.000Z'),
            readers: readers(),
            catalogModel
        });
        const second = await buildIntegrationCatalog({
            now: new Date('2026-12-02T10:00:00.000Z'),
            readers: readers(),
            catalogModel
        });

        // Assert
        expect(second.etag).toBe(first.etag);
    });
});

describe('integrationCatalogEtag byte format', () => {
    it('hashes the key-sorted JSON without generatedAt', () => {
        // Arrange
        const catalog = { generatedAt: '2026-12-01T10:00:00.000Z', verticals: [], addons: [] };

        // Act
        const etag = integrationCatalogEtag({ catalog });

        // Assert
        expect(canonicalJson({ b: 1, a: [{ d: null, c: 'x' }] })).toBe(
            '{"a":[{"c":"x","d":null}],"b":1}'
        );
        expect(etag).toBe(
            `"${createHash('sha256').update('{"addons":[],"verticals":[]}').digest('hex')}"`
        );
    });
});
