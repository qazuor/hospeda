/**
 * HOS-55 U3.10: what the owner's edit routes let through before knowing the family of the listing,
 * and the 400 a common listing gets for it. The real edit, with its database, is in
 * `test/integration/accommodation/derived-fields-edit.test.ts`.
 */
import {
    AccommodationIdSchema,
    AccommodationProtectedSchema,
    AccommodationUpdateHttpSchema,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import { AccommodationService, UNIT_ONLY_VALUES_REASON } from '@repo/service-core';
import { ServiceError } from '@repo/service-core/types';
import { rehydrateEffectiveSet } from '@repo/verticals';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearEntityFetchers, registerEntityFetcher } from '../../../../src/middlewares/ownership';
import { protectedPatchAccommodationRoute } from '../../../../src/routes/accommodation/protected/patch';
import { protectedUpdateAccommodationRoute } from '../../../../src/routes/accommodation/protected/update';
import type { AppBindings } from '../../../../src/types';
import { createApp } from '../../../../src/utils/create-app';
import { createProtectedRoute } from '../../../../src/utils/route-factory';

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: async () => ({
            facts: { ownerId: OWNER_ID, publicationStatus: PublicationStatusEnum.PUBLISHED },
            ownerId: OWNER_ID
        }),
        billing: { coverage: async () => ({ covered: true, sources: [{ type: 'BASE' }] }) },
        effectiveSet: async ({ userId }: { userId: string }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical: VerticalEnum.ACCOMMODATION,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [{ key: 'edit_accommodation_info', value: 1, strategy: 'MAX' }]
            })
    })
}));

type HookState = { hasUnitOnlyValues?: boolean; isPriceCurrencyDefaulted?: boolean };

let update: ReturnType<typeof vi.spyOn>;

/** The routes as they were before HOS-55: the strict body, refused by the request validator. */
const strictRouteOf = (method: 'patch' | 'put') =>
    createProtectedRoute({
        method,
        actAs: 'ALLOW',
        path: '/{id}',
        summary: 'before',
        description: 'before',
        tags: ['Accommodations'],
        requestParams: { id: AccommodationIdSchema },
        requestBody:
            method === 'patch'
                ? AccommodationUpdateHttpSchema.partial().strict()
                : AccommodationUpdateHttpSchema,
        responseSchema: AccommodationProtectedSchema,
        handler: async () => null as never
    });

async function send(route: Hono<AppBindings>, method: string, body: Record<string, unknown>) {
    const app = createApp();
    app.use((c, next) => {
        c.set('actor', {
            id: OWNER_ID,
            roles: [RoleEnum.HOST],
            permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
        });
        return next();
    });
    app.route('/', route as never);
    const response = await app.request(`/${ID}`, {
        method,
        headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
        body: JSON.stringify(body)
    });
    const { metadata: _metadata, ...answer } = (await response.json()) as Record<string, unknown>;
    return { status: response.status, answer };
}

const hookState = () =>
    (update.mock.calls[0]?.[3] as { hookState?: HookState } | undefined)?.hookState;

beforeEach(() => {
    registerEntityFetcher('accommodation', async () => ({ data: { id: ID, ownerId: OWNER_ID } }));
    // What the service does with a common listing.
    update = vi.spyOn(AccommodationService.prototype, 'update').mockImplementation((async (
        _actor: unknown,
        _id: unknown,
        _data: unknown,
        ctx?: { hookState?: HookState }
    ) =>
        ctx?.hookState?.hasUnitOnlyValues
            ? {
                  error: new ServiceError(
                      ServiceErrorCode.VALIDATION_ERROR,
                      'refused',
                      undefined,
                      UNIT_ONLY_VALUES_REASON
                  )
              }
            : { data: { id: ID } }) as never);
});
afterEach(() => {
    clearEntityFetchers();
    vi.restoreAllMocks();
});

describe.each([
    ['PATCH', protectedPatchAccommodationRoute, strictRouteOf('patch')],
    ['PUT', protectedUpdateAccommodationRoute, strictRouteOf('put')]
] as const)('%s /protected/accommodations/:id', (method, route, strictRoute) => {
    it.each([
        ['no bathroom', { bathrooms: 0 }],
        ['a price with cents', { basePrice: 10.5 }],
        ['both', { bathrooms: 0, basePrice: 10.5, description: 'x'.repeat(40) }]
    ])('a common listing with %s gets the very same 400 as before', async (_name, body) => {
        const answer = await send(route, method, body);

        expect(answer.status).toBe(400);
        expect(answer).toEqual(await send(strictRoute, method, body));
        expect(update).toHaveBeenCalledTimes(1);
    });

    it('hands the values to the service, which knows the family', async () => {
        await send(route, method, { bathrooms: 0, basePrice: 10.5, currency: 'USD' });

        expect(update.mock.calls[0]?.[2]).toMatchObject({
            price: { price: 10.5, currency: 'USD' },
            extraInfo: { bathrooms: 0 }
        });
    });

    it.each([
        { bathrooms: -1 },
        { bathrooms: 0.5 },
        { bathrooms: 101 },
        { basePrice: -1 }
    ])('what no listing can have never reaches the service: %j', async (body) => {
        const { status, answer } = await send(route, method, body);

        expect(status).toBe(400);
        expect(answer.error).toMatchObject({
            code: ServiceErrorCode.VALIDATION_ERROR,
            details: [{ field: Object.keys(body)[0] }]
        });
        expect(update).not.toHaveBeenCalled();
    });

    it('tells the service which currency the client did not send', async () => {
        await send(route, method, { basePrice: 10 });
        expect(hookState()).toEqual({ hasUnitOnlyValues: false, isPriceCurrencyDefaulted: true });

        update.mockClear();
        await send(route, method, { basePrice: 10, currency: 'ARS' });
        expect(hookState()).toEqual({ hasUnitOnlyValues: false, isPriceCurrencyDefaulted: false });
    });

    it('answers DERIVED_FROM_UNITS with where to change the value', async () => {
        const details = { fields: ['price'], editPath: '/x' };
        update.mockResolvedValue({
            error: new ServiceError(
                ServiceErrorCode.DERIVED_FROM_UNITS,
                'no',
                details,
                ServiceErrorCode.DERIVED_FROM_UNITS
            )
        } as never);

        const { status, answer } = await send(route, method, { basePrice: 10 });

        expect(status).toBe(422);
        expect(answer.error).toMatchObject({
            code: ServiceErrorCode.DERIVED_FROM_UNITS,
            reason: ServiceErrorCode.DERIVED_FROM_UNITS,
            details
        });
    });
});
