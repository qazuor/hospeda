/**
 * `PUT /:id/family` (HOS-4474): who reaches it, what it accepts and what it answers. What the change
 * does to the listing is in
 * `packages/service-core/test/integration/services/accommodation-family.integration.test.ts`.
 */
import { ServiceError } from '@repo/service-core/types';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const STRANGER = '22222222-2222-4222-8222-222222222222';
const LISTING = '33333333-3333-4333-8333-333333333333';

const state = vi.hoisted(() => {
    // Before any import: the shared setup validates the environment once.
    vi.stubEnv('HOSPEDA_CLOUDINARY_CLOUD_NAME', 'hospeda');
    return {
        owner: '' as string | null,
        status: 'DRAFT',
        entries: [] as { key: string; value: number; strategy: 'MAX' | 'SUM' }[]
    };
});
vi.mock('../../../../src/utils/listing-access/ports', async () => {
    const { rehydrateEffectiveSet } = await import('@repo/verticals');
    return {
        getListingAccessPorts: () => ({
            loadFacts: async () => ({
                facts: state.owner
                    ? {
                          ownerId: state.owner,
                          publicationStatus: state.status,
                          businessLines: ['standard']
                      }
                    : null,
                ownerId: state.owner
            }),
            billing: { coverage: async () => ({ covered: false, sources: [{ type: 'BASE' }] }) },
            listingLimitDelta: async () => [],
            preTrialDraftLimits: async () => new Map(),
            effectiveSet: async ({ userId, vertical }: { userId: string; vertical: never }) => {
                return rehydrateEffectiveSet({
                    version: 1,
                    userId,
                    vertical,
                    hasLiveNonTrialTitle: false,
                    inheritsTouristVip: false,
                    entries: state.entries
                });
            }
        })
    };
});
// One `ServiceError` for the source and the `/types` entry (see units.test.ts).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError
}));

const { createErrorHandler } = await import('../../../../src/middlewares/response.js');
const { protectedAccommodationRoutes } = await import(
    '../../../../src/routes/accommodation/protected/index.js'
);
const { familyService } = await import(
    '../../../../src/routes/accommodation/protected/units/unit-routes.shared.js'
);

const change = vi.spyOn(familyService, 'change');
const body = { family: 'COMPLEX', type: 'CABIN', unitNoun: 'CABIN', plannedUnitCount: 4 };
const changed = { ...body, slug: 'cabin-los-pinos' };

function put(body: unknown, listing = LISTING) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((ctx, next) => {
        ctx.set('actor', {
            id: OWNER,
            roles: [],
            permissions: [],
            emailVerified: true
        } as never);
        return next();
    });
    app.route('/', protectedAccommodationRoutes);
    return app.request(`/${listing}/family`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
        body: JSON.stringify(body)
    });
}

beforeEach(() => {
    vi.clearAllMocks();
    state.owner = OWNER;
    state.status = 'DRAFT';
    state.entries = [{ key: 'edit_accommodation_info', value: 1, strategy: 'MAX' }];
    // Whatever else the service brings must not reach the owner.
    change.mockResolvedValue({ data: { ...changed, ownerId: OWNER } as never });
});

describe('PUT /:id/family', () => {
    it('reaches the service with the listing of the path, and answers what it is now', async () => {
        const response = await put({ ...body, confirmDiscard: true });

        expect(response.status).toBe(200);
        expect(((await response.json()) as { data: unknown }).data).toEqual(changed);
        expect(change).toHaveBeenCalledExactlyOnceWith({
            actor: expect.objectContaining({ id: OWNER }),
            accommodationId: LISTING,
            data: { ...body, confirmDiscard: true }
        });
    });

    it('answers 404 for a listing of somebody else or that does not exist', async () => {
        for (const listingOwner of [STRANGER, null]) {
            state.owner = listingOwner;
            expect((await put(body)).status).toBe(404);
        }
        expect(change).not.toHaveBeenCalled();
    });

    it('needs a plan that lets the owner edit', async () => {
        state.entries = [];
        state.status = 'PUBLISHED';
        expect((await put(body)).status).toBe(403);
        expect(change).not.toHaveBeenCalled();
    });

    it.each([
        ['UNITS_WOULD_BE_DISCARDED', 409, { unitCount: 3 }],
        ['FAMILY_INCOMPATIBLE_GROUPS', 409, { groupNames: ['Dormi'] }],
        ['FAMILY_LOCKED', 409, undefined],
        ['FAMILY_NOT_AVAILABLE', 422, undefined],
        ['TYPE_NOT_ALLOWED_FOR_FAMILY', 422, { allowed: ['CABIN'] }],
        ['NOT_FOUND', 404, undefined],
        ['VALIDATION_ERROR', 400, undefined]
    ])('keeps the refusal %s as %i with its details', async (code, status, details) => {
        change.mockResolvedValue({
            error: new ServiceError(code as never, 'refused', details, code)
        } as never);

        const response = await put(body);

        expect(response.status).toBe(status);
        const { error } = (await response.json()) as { error: Record<string, unknown> };
        expect(error.code).toBe(code);
        if (details) expect(error.details).toEqual(details);
    });

    it('answers 400 to a body that is not a family', async () => {
        for (const wrong of [
            { ...body, family: 'CASTLE' },
            { ...body, type: 'CASTLE' },
            { ...body, price: 100 },
            // A complex needs the word for its units, and a common listing has none.
            { family: 'COMPLEX', type: 'CABIN' },
            { family: 'SINGLE', type: 'CABIN', unitNoun: 'CABIN' },
            { family: 'SINGLE', type: 'CABIN', plannedUnitCount: 4 }
        ]) {
            expect((await put(wrong)).status).toBe(400);
        }
        expect((await put(body, 'not-a-uuid')).status).toBe(400);
        expect(change).not.toHaveBeenCalled();
    });
});
