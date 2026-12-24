/**
 * readPlanContext over a table fake (HOS-3205): Basico -> Pro right after the upgrade, before the
 * succession is closed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { rows, resolveDurablePlanSet, findPlanVersionEffects } = vi.hoisted(() => ({
    rows: [] as unknown[][],
    resolveDurablePlanSet: vi.fn(),
    findPlanVersionEffects: vi.fn()
}));

function query() {
    const node: Record<string, unknown> = {};
    for (const method of ['from', 'where', 'orderBy']) node[method] = () => node;
    node.limit = async () => rows.shift() ?? [];
    return node;
}

vi.mock('@repo/db', () => ({
    accommodations: {},
    addonInstances: {},
    addonProducts: {},
    addons: {},
    addonVersions: {},
    and: vi.fn(),
    asc: vi.fn(),
    desc: vi.fn(),
    eq: vi.fn(),
    experiences: {},
    getDb: () => ({ select: query }),
    inArray: vi.fn(),
    isNull: vi.fn(),
    LIVE_SUBSCRIPTION_STATUSES: ['ACTIVE'],
    planCatalogModel: { findPlanVersionEffects },
    subscriptions: {
        id: {},
        succeedsId: {},
        planVersionId: {},
        createdAt: {},
        userId: {},
        vertical: {},
        class: {},
        succeededById: {},
        status: {}
    },
    venues: {}
}));
vi.mock('@repo/verticals', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/verticals')>()),
    resolveDurablePlanSet
}));
vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ billing: {}, trials: {} })
}));
vi.mock('../../../src/utils/addon-eligibility', () => ({ ownerBusinessLines: vi.fn() }));

const { readPlanContext } = await import(
    '../../../src/services/billing-addon/redundant-addons.ports'
);
const { findRedundantPacks } = await import(
    '../../../src/services/billing-addon/redundant-addons.service'
);

const EVENTS = 'max_venue_active_events';
const upgradeCreatedAt = new Date('2026-12-20T10:00:00Z');

beforeEach(() => {
    rows.length = 0;
    vi.clearAllMocks();
    // Pro events limit 10 (the durable set), Basico limit 1.
    resolveDurablePlanSet.mockResolvedValue(new Map([[EVENTS, 10]]));
    findPlanVersionEffects.mockResolvedValue({
        entitlements: [],
        limits: [{ key: EVENTS, value: 1 }]
    });
});

describe('readPlanContext (HOS-3205)', () => {
    it('reads the predecessor through succeeds_id even though the succession is not closed yet', async () => {
        rows.push(
            [
                {
                    id: 'pro',
                    succeedsId: 'basico',
                    planVersionId: 'pro-v',
                    createdAt: upgradeCreatedAt
                }
            ],
            [{ planVersionId: 'basico-v' }]
        );

        const context = await readPlanContext({ userId: 'owner', vertical: 'venue' });

        expect(context?.previous?.limits.get(EVENTS)).toBe(1);
        expect(context?.previous?.changedAt).toEqual(upgradeCreatedAt);
    });

    it('flags a +5 pack bought on Basico as PLAN_COVERS right after the upgrade to Pro', async () => {
        rows.push(
            [
                {
                    id: 'pro',
                    succeedsId: 'basico',
                    planVersionId: 'pro-v',
                    createdAt: upgradeCreatedAt
                }
            ],
            [{ planVersionId: 'basico-v' }]
        );
        const context = await readPlanContext({ userId: 'owner', vertical: 'venue' });

        const packs = await findRedundantPacks({
            userId: 'owner',
            ports: {
                readLivePacks: async () => [
                    {
                        addonInstanceId: 'pack-1',
                        addonVersionId: 'v1',
                        slug: 'events-5',
                        name: 'Eventos +5',
                        targetName: null,
                        vertical: 'venue',
                        createdAt: new Date('2026-12-01T00:00:00Z'),
                        businessLines: ['nightlife']
                    }
                ],
                readPackEffects: async () => ({
                    entitlementKeys: [],
                    limits: [{ key: EVENTS, amount: 5 }]
                }),
                readPlanContext: async () => context
            }
        });

        // 10 >= 1 + 5: the Pro limit alone already covers what Basico plus the pack gave.
        expect(packs).toEqual([
            expect.objectContaining({ addonInstanceId: 'pack-1', reason: 'PLAN_COVERS' })
        ]);
    });

    it('a cycle change on the same plan version is not a plan change', async () => {
        rows.push(
            [{ id: 'b', succeedsId: 'a', planVersionId: 'same-v', createdAt: upgradeCreatedAt }],
            [{ planVersionId: 'same-v' }]
        );

        const context = await readPlanContext({ userId: 'owner', vertical: 'venue' });

        expect(context?.previous).toBeUndefined();
    });

    it('answers null when the owner has no live principal subscription', async () => {
        rows.push([]);
        expect(await readPlanContext({ userId: 'owner', vertical: 'venue' })).toBeNull();
    });
});
