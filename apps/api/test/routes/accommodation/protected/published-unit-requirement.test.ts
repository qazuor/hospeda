/**
 * How `PUBLISHED_UNIT_REQUIREMENT` reaches the owner (HOS-4483): the two routes that can take away
 * what a published unit needs answer the 409 with what would be missing. The rule itself is in
 * `packages/service-core/test/integration/services/published-unit-requirement.integration.test.ts`.
 */
import { AccommodationService } from '@repo/service-core';
import { ServiceError } from '@repo/service-core/types';
import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const LISTING = '33333333-3333-4333-8333-333333333333';
const GROUP = '44444444-4444-4444-8444-444444444444';
const MEDIA = '55555555-5555-4555-8555-555555555555';

vi.mock('../../../../src/utils/listing-access/ports', async () => {
    const { rehydrateEffectiveSet } = await import('@repo/verticals');
    return {
        getListingAccessPorts: () => ({
            loadFacts: async () => ({
                facts: {
                    ownerId: OWNER,
                    publicationStatus: 'PUBLISHED',
                    businessLines: ['standard']
                },
                ownerId: OWNER
            }),
            billing: { coverage: async () => ({ covered: true, sources: [{ type: 'BASE' }] }) },
            effectiveSet: async ({ userId, vertical }: { userId: string; vertical: never }) =>
                rehydrateEffectiveSet({
                    version: 1,
                    userId,
                    vertical,
                    hasLiveNonTrialTitle: true,
                    inheritsTouristVip: false,
                    entries: [{ key: 'edit_accommodation_info', value: 1, strategy: 'MAX' }]
                })
        })
    };
});
// One class for the source and the `/types` entry (see units.test.ts).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError
}));

const { createErrorHandler } = await import('../../../../src/middlewares/response.js');
const { registerEntityFetcher } = await import('../../../../src/middlewares/ownership.js');
const { protectedAccommodationRoutes } = await import(
    '../../../../src/routes/accommodation/protected/index.js'
);
const { unitGroupService } = await import(
    '../../../../src/routes/accommodation/protected/units/unit-routes.shared.js'
);
registerEntityFetcher('accommodation', async () => ({
    data: { id: LISTING, ownerId: OWNER }
}));

const patchGroup = vi.spyOn(unitGroupService, 'patch');
const removeMedia = vi.spyOn(AccommodationService.prototype, 'removeMedia');

it.each([
    {
        name: 'the edit of the group',
        spy: patchGroup,
        method: 'PATCH',
        path: `/${LISTING}/unit-groups/${GROUP}`,
        body: { version: 1, price: null },
        missing: ['price']
    },
    {
        name: 'the removal of a photo',
        spy: removeMedia,
        method: 'DELETE',
        path: `/${LISTING}/media/${MEDIA}`,
        body: undefined,
        missing: ['photo']
    }
])('$name answers 409 with what would be missing', async ({ spy, method, path, body, missing }) => {
    spy.mockResolvedValue({
        error: new ServiceError(
            'PUBLISHED_UNIT_REQUIREMENT' as never,
            'Refused',
            { missing },
            'PUBLISHED_UNIT_REQUIREMENT'
        )
    } as never);
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((ctx, next) => {
        ctx.set('actor', { id: OWNER, roles: [], permissions: [], emailVerified: true } as never);
        return next();
    });
    app.route('/', protectedAccommodationRoutes);

    const response = await app.request(path, {
        method,
        headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
        ...(body ? { body: JSON.stringify(body) } : {})
    });

    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatchObject({
        code: 'PUBLISHED_UNIT_REQUIREMENT',
        reason: 'PUBLISHED_UNIT_REQUIREMENT',
        details: { missing }
    });
});
