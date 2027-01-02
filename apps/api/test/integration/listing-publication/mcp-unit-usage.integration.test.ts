/**
 * The use of the plan the assistant tools tell is the one publishing decides with (HOS-4129),
 * over the real routes, plan catalog and database: what `get_listing` says is left is exactly
 * what can still be published.
 */
import { LimitKeyEnum, PermissionEnum, PublicationStatusEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    // Before any import: the environment is validated once.
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
});

import { initApp } from '../../../src/app';
import { getListingTool } from '../../../src/mcp/tools/listing/get-listing';
import { getMyPlanTool } from '../../../src/mcp/tools/plan/get-my-plan';
import { runTool } from '../../../src/mcp/tools/run-tool';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { setFamiliesFlag } from './conversion-routes.helpers';
import { ensureAccommodationCatalog } from './publication-routes.helpers';
import { seedUnits } from './unit-publication.helpers';
import { callAs, UNIT_LIMIT, unitOwner } from './unit-visibility.helpers';

const app = initApp();
let ownerId: string;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
});
beforeEach(async () => {
    await testDb.clean();
    await ensureAccommodationCatalog();
    ownerId = await unitOwner();
});
afterAll(async () => testDb.teardown());

const actorOf = (id: string) =>
    ({
        id,
        roles: ['HOST'],
        permissions: [PermissionEnum.ACCOMMODATION_VIEW_OWN, PermissionEnum.BILLING_VIEW_OWN],
        emailVerified: true
    }) as unknown as Actor;

const getListing = (id: string, as = ownerId) =>
    runTool({
        definition: getListingTool,
        actor: actorOf(as),
        input: { vertical: 'accommodation', id },
        context: { channel: 'mcp' }
    });

async function usageOf(id: string) {
    const outcome = await getListing(id);
    if (!outcome.ok) throw new Error(JSON.stringify(outcome));
    return outcome.data;
}

it('tells as used exactly the places publishing counts', async () => {
    const seeded = await seedUnits({ ownerId, published: 2, drafts: 2 });
    // A hidden listing that cannot come back: its units are published and hold no place.
    await seedUnits({
        ownerId,
        published: 2,
        photo: false,
        status: PublicationStatusEnum.UNPUBLISHED_BY_BILLING
    });
    const publish = (unitId = '') =>
        callAs(app, { id: ownerId }, 'POST', `${seeded.listingId}/units/visibility`, {
            publish: [unitId],
            hide: []
        });

    const before = await usageOf(seeded.listingId);
    expect(before.unitUsage).toEqual({ used: 2, max: UNIT_LIMIT });
    expect(before.unitTotals).toMatchObject({ groups: 1, total: 4, published: 2, draft: 2 });
    expect(before.unitGroups).toMatchObject([{ price: 1000, capacity: 4, missing: [] }]);

    expect((await publish(seeded.drafts[0])).status).toBe(200);
    expect((await usageOf(seeded.listingId)).unitUsage).toEqual({
        used: UNIT_LIMIT,
        max: UNIT_LIMIT
    });
    const refused = await publish(seeded.drafts[1]);
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(refused.error)).toContain('LIMIT');
});

it('get_my_plan tells the same use, and nothing about units with the function off', async () => {
    await seedUnits({ ownerId, published: 2 });
    const readPlan = async () => {
        const outcome = await runTool({
            definition: getMyPlanTool,
            actor: actorOf(ownerId),
            input: {},
            context: { channel: 'mcp' }
        });
        if (!outcome.ok) throw new Error(JSON.stringify(outcome));
        return outcome.data;
    };

    await setFamiliesFlag(true);
    const shown = await readPlan();
    expect(shown.items[0]?.includes?.unitCaps).toMatchObject([{ used: 2, max: UNIT_LIMIT }]);

    await setFamiliesFlag(false);
    const hidden = await readPlan();
    expect(hidden.items).toHaveLength(1);
    expect(hidden.items[0]?.includes).not.toHaveProperty('unitCaps');
    expect(JSON.stringify(hidden)).not.toContain(LimitKeyEnum.MAX_COMPLEX_UNITS);
});

it('somebody else does not find the complex', async () => {
    const { listingId } = await seedUnits({ ownerId, published: 1 });
    expect(await getListing(listingId, await unitOwner())).toMatchObject({
        ok: false,
        failure: { code: 'NOT_FOUND' }
    });
});
