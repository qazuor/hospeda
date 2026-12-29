/**
 * `POST /:id/units/visibility` and the body of `POST /:id/publish` (HOS-4483): the order of the
 * refusals (401, 403, 400, 404), which bodies are taken, that a refusal keeps its `details`, and
 * that `visibility` is not read as the id of a unit. What they write is in
 * `test/integration/listing-publication/unit-visibility.integration.test.ts`.
 */
import { ServiceError } from '@repo/service-core/types';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const LISTING = '33333333-3333-4333-8333-333333333333';
const UNIT = 'aaaaaaaa-5555-4555-8555-555555555555';
const OTHER = 'bbbbbbbb-5555-4555-8555-555555555555';
const PATH = `/${LISTING}/units/visibility`;

const state = vi.hoisted(() => ({
    owner: '' as string | null,
    status: 'PUBLISHED',
    change: vi.fn()
}));
vi.mock('../../../../src/services/listing-publication/unit-visibility.service', () => ({
    changeUnitVisibility: state.change
}));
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
            billing: { coverage: async () => ({ covered: true, sources: [{ type: 'BASE' }] }) },
            effectiveSet: async ({ userId, vertical }: { userId: string; vertical: never }) =>
                rehydrateEffectiveSet({
                    version: 1,
                    userId,
                    vertical,
                    hasLiveNonTrialTitle: true,
                    inheritsTouristVip: false,
                    entries: [
                        { key: 'edit_accommodation_info', value: 1, strategy: 'MAX' },
                        { key: 'publish_accommodations', value: 1, strategy: 'MAX' },
                        { key: 'max_complex_units', value: 8, strategy: 'SUM' }
                    ]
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
const { createGuestActor } = await import('../../../../src/utils/actor.js');
const { protectedAccommodationRoutes } = await import(
    '../../../../src/routes/accommodation/protected/index.js'
);
const { ListingPublicationService } = await import(
    '../../../../src/services/listing-publication/listing-publication.service.js'
);
const { unitReadService, unitService } = await import(
    '../../../../src/routes/accommodation/protected/units/unit-routes.shared.js'
);
registerEntityFetcher('accommodation', async () => ({ data: { id: LISTING, ownerId: OWNER } }));

const list = vi.spyOn(unitReadService, 'list');
const patchUnit = vi.spyOn(unitService, 'patch');
const publishListing = vi.spyOn(ListingPublicationService.prototype, 'publish');

type ActorKind = 'owner' | 'guest' | 'unverified';
async function request(method: string, path: string, body?: unknown, as: ActorKind = 'owner') {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((ctx, next) => {
        const actor =
            as === 'guest'
                ? createGuestActor()
                : { id: OWNER, roles: [], permissions: [], emailVerified: as === 'owner' };
        ctx.set('actor', actor as never);
        return next();
    });
    app.route('/', protectedAccommodationRoutes);
    const response = await app.request(path, {
        method,
        headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    return { status: response.status, ...(await response.json()) };
}
const good = { publish: [UNIT], hide: [] };

beforeEach(() => {
    vi.clearAllMocks();
    state.owner = OWNER;
    state.status = 'PUBLISHED';
    state.change.mockResolvedValue(undefined);
    list.mockResolvedValue({
        data: {
            ownerId: OWNER,
            family: 'COMPLEX',
            unitNoun: 'CABIN',
            plannedUnitCount: 12,
            groups: [],
            publishedUnits: 3
        }
    } as never);
});

describe('POST /:id/units/visibility', () => {
    it('answers the groups and the usage, and nothing else', async () => {
        const { status, data } = await request('POST', PATH, {
            publish: [UNIT.toUpperCase()],
            hide: [OTHER]
        });

        expect(status).toBe(200);
        expect(data).toEqual({
            groups: [],
            usage: { limitKey: 'max_complex_units', published: 3, max: 8 }
        });
        expect(state.change).toHaveBeenCalledExactlyOnceWith({
            actor: expect.objectContaining({ id: OWNER }),
            accommodationId: LISTING,
            publish: [UNIT],
            hide: [OTHER],
            unitReadService
        });
        expect(patchUnit).not.toHaveBeenCalled();
    });

    it.each([
        ['both lists empty', { publish: [], hide: [] }],
        ['a repeated id', { publish: [UNIT, UNIT], hide: [] }],
        ['an id repeated in upper case', { publish: [], hide: [UNIT, UNIT.toUpperCase()] }],
        ['an id in both lists', { publish: [UNIT], hide: [UNIT] }],
        ['a missing list', { publish: [UNIT] }],
        ['something that is not an id', { publish: ['x'], hide: [] }],
        ['an unknown key', { ...good, force: true }],
        [
            'more than 300 ids',
            { publish: Array.from({ length: 301 }, () => crypto.randomUUID()), hide: [] }
        ],
        ['no body', undefined]
    ])('answers 400 to %s, before looking for the listing', async (_name, body) => {
        state.owner = null;

        expect(await request('POST', PATH, body)).toMatchObject({
            status: 400,
            error: { code: 'VALIDATION_ERROR' }
        });
        expect(state.change).not.toHaveBeenCalled();
    });

    it('answers 401, 403 and 404 in that order', async () => {
        expect((await request('POST', PATH, {}, 'guest')).status).toBe(401);
        expect((await request('POST', PATH, {}, 'unverified')).error.code).toBe(
            'EMAIL_NOT_VERIFIED'
        );
        const answers = [];
        for (const owner of [OTHER, null]) {
            state.owner = owner;
            answers.push(await request('POST', PATH, good));
        }
        expect(answers[0]).toMatchObject({ status: 404, error: { code: 'NOT_FOUND' } });
        expect(answers[1].error).toEqual(answers[0].error);
        expect(state.change).not.toHaveBeenCalled();
    });

    it.each([
        [403, 'LIMIT_REACHED', { limitKey: 'max_complex_units', currentCount: 8, maxAllowed: 8 }],
        [422, 'UNIT_INCOMPLETE', { units: [{ id: UNIT, missing: ['photo'] }] }],
        [409, 'LAST_OPERATIVE_UNIT', undefined],
        [409, 'LISTING_NOT_PUBLISHED', { status: 'DRAFT' }]
    ])('answers %i %s with its details', async (status, code, details) => {
        state.change.mockRejectedValue(new ServiceError(code as never, 'Refused', details, code));

        const answer = await request('POST', PATH, good);

        expect(answer.status).toBe(status);
        expect(answer.error).toMatchObject({ code, reason: code });
        expect(answer.error.details).toEqual(details);
        expect(list).not.toHaveBeenCalled();
    });

    it('is not a unit: only POST reaches it', async () => {
        expect((await request('PATCH', PATH, { name: 'Coral' })).status).toBe(400);
        expect(patchUnit).not.toHaveBeenCalled();
        expect(state.change).not.toHaveBeenCalled();
    });
});

describe('POST /:id/publish', () => {
    it.each([
        ['without a body', undefined, {}],
        ['with an empty object', {}, {}],
        ['with units', { unitIds: [UNIT] }, { unitIds: [UNIT] }]
    ])('asks to publish %s, and a refusal keeps its details', async (_name, body, extra) => {
        state.status = 'DRAFT';
        const details = { units: [{ id: UNIT, missing: ['price'] }] };
        publishListing.mockRejectedValue(
            new ServiceError('UNIT_INCOMPLETE' as never, 'Refused', details, 'UNIT_INCOMPLETE')
        );

        expect(await request('POST', `/${LISTING}/publish`, body)).toMatchObject({
            status: 422,
            error: { code: 'UNIT_INCOMPLETE', reason: 'UNIT_INCOMPLETE', details }
        });
        expect(publishListing).toHaveBeenCalledExactlyOnceWith({
            actor: expect.objectContaining({ id: OWNER }),
            id: LISTING,
            ...extra
        });
    });
});
