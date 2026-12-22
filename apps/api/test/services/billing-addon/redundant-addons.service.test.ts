import { UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    findRedundantPacks,
    type LivePack,
    type RedundantAddonsPorts
} from '../../../src/services/billing-addon/redundant-addons.service';

const EVENTS = 'max_venue_active_events';
const upgradedAt = new Date('2026-12-01T00:00:00Z');

const livePack = (overrides: Partial<LivePack> = {}): LivePack => ({
    addonInstanceId: 'pack-1',
    addonVersionId: 'version-1',
    slug: 'venue-events-5',
    name: 'Eventos +5',
    targetName: 'La Barra',
    vertical: 'venue',
    createdAt: new Date('2026-11-01T00:00:00Z'),
    businessLines: ['nightlife'],
    ...overrides
});

const ports = (input: {
    packs: readonly LivePack[];
    planOnly?: ReadonlyMap<string, number>;
    previous?: ReadonlyMap<string, number>;
    noPlan?: boolean;
}): RedundantAddonsPorts => ({
    readLivePacks: async () => input.packs,
    readPackEffects: async () => ({
        entitlementKeys: [],
        limits: [{ key: EVENTS, amount: 5 }]
    }),
    readPlanContext: async () =>
        input.noPlan
            ? null
            : {
                  planOnly: input.planOnly ?? new Map(),
                  ...(input.previous
                      ? { previous: { limits: input.previous, changedAt: upgradedAt } }
                      : {})
              }
});

describe('findRedundantPacks (HOS-3205)', () => {
    it('reports a pack bought before the upgrade that the new plan covers', async () => {
        const result = await findRedundantPacks({
            userId: 'owner',
            ports: ports({
                packs: [livePack()],
                planOnly: new Map([[EVENTS, 10]]),
                previous: new Map([[EVENTS, 5]])
            })
        });
        expect(result).toEqual([
            expect.objectContaining({ addonInstanceId: 'pack-1', reason: 'PLAN_COVERS' })
        ]);
    });

    it('treats a pack bought after the upgrade as deliberate', async () => {
        const result = await findRedundantPacks({
            userId: 'owner',
            ports: ports({
                packs: [livePack({ createdAt: new Date('2026-12-10T00:00:00Z') })],
                planOnly: new Map([[EVENTS, 10]]),
                previous: new Map([[EVENTS, 5]])
            })
        });
        expect(result).toEqual([]);
    });

    it('keeps a pack that still helps', async () => {
        const result = await findRedundantPacks({
            userId: 'owner',
            ports: ports({
                packs: [livePack()],
                planOnly: new Map([[EVENTS, 8]]),
                previous: new Map([[EVENTS, 5]])
            })
        });
        expect(result).toEqual([]);
    });

    it('covers an unlimited plan without a previous plan', async () => {
        const result = await findRedundantPacks({
            userId: 'owner',
            ports: ports({
                packs: [livePack()],
                planOnly: new Map([[EVENTS, UNLIMITED_LIMIT_VALUE]])
            })
        });
        expect(result.map(({ reason }) => reason)).toEqual(['PLAN_COVERS']);
    });

    it('skips a vertical where the owner has no live plan', async () => {
        const result = await findRedundantPacks({
            userId: 'owner',
            ports: ports({ packs: [livePack()], noPlan: true })
        });
        expect(result).toEqual([]);
    });
});
