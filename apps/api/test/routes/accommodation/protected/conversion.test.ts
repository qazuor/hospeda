/**
 * The conversion routes of the owner (HOS-4054): the order of the refusals (401, 403, 400, 404),
 * what a support session may do, which requests are taken, and what the owner is never told. What
 * they write is in `test/integration/listing-publication/conversion-routes.integration.test.ts`.
 */
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core/types';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const LISTING = '33333333-3333-4333-8333-333333333333';
const SOURCE = '44444444-4444-4444-8444-444444444444';
const CONVERSION = '55555555-5555-4555-8555-555555555555';

const doubles = vi.hoisted(() => ({
    owner: '' as string | null,
    service: { requestConversion: vi.fn(), preview: vi.fn(), accept: vi.fn(), decline: vi.fn() },
    readOwnListing: vi.fn(),
    findOwnOpenConversion: vi.fn(),
    assertOwnConversion: vi.fn()
}));
vi.mock('../../../../src/services/accommodation-conversion/conversion.service', () => ({
    conversionService: doubles.service
}));
vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: async () => ({
            facts: doubles.owner
                ? {
                      ownerId: doubles.owner,
                      publicationStatus: 'PUBLISHED',
                      businessLines: ['standard']
                  }
                : null,
            ownerId: doubles.owner
        }),
        // No plan: none of these routes asks for one.
        billing: { coverage: async () => ({ covered: false, sources: [] }) },
        effectiveSet: async () => {
            throw new Error('The plan is not read');
        }
    })
}));
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    readOwnListing: doubles.readOwnListing,
    findOwnOpenConversion: doubles.findOwnOpenConversion,
    assertOwnConversion: doubles.assertOwnConversion
}));

const { createErrorHandler } = await import('../../../../src/middlewares/response.js');
const { actAsGuard } = await import('../../../../src/middlewares/act-as-guard.js');
const { createGuestActor } = await import('../../../../src/utils/actor.js');
const { protectedAccommodationRoutes } = await import(
    '../../../../src/routes/accommodation/protected/index.js'
);

type As = 'owner' | 'guest' | 'unverified' | 'support';
async function call(method: string, path: string, body?: unknown, as: As = 'owner') {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((ctx, next) => {
        const actor =
            as === 'guest'
                ? createGuestActor()
                : { id: OWNER, roles: [], permissions: [], emailVerified: as !== 'unverified' };
        ctx.set('actor', actor as never);
        if (as === 'support')
            ctx.set('actAs' as never, { operatorId: SOURCE, subjectId: OWNER } as never);
        return next();
    });
    app.use(actAsGuard());
    app.route('/', protectedAccommodationRoutes);
    const response = await app.request(`/${path}`, {
        method,
        headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const { data, error } = (await response.json()) as {
        data?: Record<string, unknown> | null;
        error?: { code: string; reason?: string; details?: unknown };
    };
    return { status: response.status, data, error };
}

/** What nobody but the team may read, in every column that has it. */
const PRIVATE = 'private-of-the-team';
const row = {
    id: CONVERSION,
    kind: 'MERGE',
    status: 'SENT',
    ownerId: OWNER,
    targetAccommodationId: LISTING,
    targetFamily: 'COMPLEX',
    note: PRIVATE,
    plan: { reason: PRIVATE },
    planHash: 'stored-hash',
    preparedById: PRIVATE,
    preparedAt: new Date('2026-01-02'),
    acceptedAt: null,
    acceptedById: PRIVATE,
    appliedAt: null,
    appliedById: PRIVATE,
    snapshot: { note: PRIVATE },
    result: { note: PRIVATE },
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-03'),
    createdById: PRIVATE,
    updatedById: PRIVATE
};
const own = {
    id: CONVERSION,
    kind: 'MERGE',
    status: 'SENT',
    targetAccommodationId: LISTING,
    targetFamily: 'COMPLEX',
    acceptedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z'
};
const preview = {
    stays: {
        listingId: LISTING,
        slug: 'cabanas',
        name: 'Cabañas',
        summary: 's',
        description: 'd',
        family: 'COMPLEX',
        type: 'CABIN',
        unitNoun: 'CABIN',
        coverPhotoId: null,
        priceFrom: null,
        groups: []
    },
    moves: {
        reviews: 0,
        conversations: 0,
        photos: 0,
        favorites: 0,
        calendars: 0,
        calendarExports: 0
    },
    lost: { listings: [], items: ['SEO'], featureIds: [], amenityIds: [] },
    plan: { maxUnits: null, unitsInUse: 0, planRequired: false, units: [], storedUnitIds: [] },
    notices: [{ code: 'NO_COVER' }],
    impediments: []
};
const REQUESTS = `${LISTING}/conversion-requests`;
const ACCEPT = `${LISTING}/conversion/${CONVERSION}/accept`;
const DECLINE = `${LISTING}/conversion/${CONVERSION}/decline`;
const routes = [
    ['POST', REQUESTS, { sourceIds: [] }],
    ['GET', `${LISTING}/conversion`, undefined],
    ['POST', ACCEPT, { planHash: 'hash' }],
    ['POST', DECLINE, undefined]
] as const;
const called = () =>
    [
        ...Object.values(doubles.service),
        doubles.readOwnListing,
        doubles.findOwnOpenConversion,
        doubles.assertOwnConversion
    ].some((double) => double.mock.calls.length > 0);

beforeEach(() => {
    vi.resetAllMocks();
    doubles.owner = OWNER;
    doubles.readOwnListing.mockResolvedValue({ id: LISTING, family: 'SINGLE' });
    doubles.findOwnOpenConversion.mockResolvedValue(row);
    doubles.service.requestConversion.mockResolvedValue({ conversion: row, alreadyExisted: false });
    doubles.service.preview.mockResolvedValue({ preview, planHash: 'stored-hash' });
    doubles.service.accept.mockResolvedValue({ ...row, status: 'ACCEPTED' });
    doubles.service.decline.mockResolvedValue({ ...row, status: 'DECLINED' });
});

describe('the order of the refusals', () => {
    it.each(
        routes
    )('%s %s: 401, then 404 to a foreign listing and to none', async (method, path, body) => {
        expect((await call(method, path, body, 'guest')).status).toBe(401);
        const answers = [];
        for (const owner of [SOURCE, null]) {
            doubles.owner = owner;
            answers.push(await call(method, path, body));
        }
        expect(answers[0]).toMatchObject({ status: 404, error: { code: 'NOT_FOUND' } });
        expect(answers[1]).toEqual(answers[0]);
        expect(called()).toBe(false);
    });

    it.each(routes)('%s %s refuses a malformed id', async (method, path, body) => {
        const bad = [path.replace(LISTING, 'not-an-id')];
        if (path.includes(CONVERSION)) bad.push(path.replace(CONVERSION, 'not-an-id'));
        for (const url of bad) {
            expect(await call(method, url, body)).toMatchObject({
                status: 400,
                error: { code: 'VALIDATION_ERROR' }
            });
        }
        expect(called()).toBe(false);
    });

    it('asks for a verified email before the body, except to read', async () => {
        for (const path of [REQUESTS, ACCEPT, DECLINE]) {
            expect((await call('POST', path, { bad: true }, 'unverified')).error?.code).toBe(
                'EMAIL_NOT_VERIFIED'
            );
        }
        expect((await call('GET', `${LISTING}/conversion`, undefined, 'unverified')).status).toBe(
            200
        );
    });

    it('a conversion of another listing is a 404 that moves nothing', async () => {
        doubles.assertOwnConversion.mockRejectedValue(
            new ServiceError(ServiceErrorCode.NOT_FOUND, 'Conversion not found')
        );
        expect((await call('POST', ACCEPT, { planHash: 'hash' })).status).toBe(404);
        expect((await call('POST', DECLINE)).status).toBe(404);
        expect(doubles.assertOwnConversion).toHaveBeenCalledWith({
            actor: expect.objectContaining({ id: OWNER }),
            accommodationId: LISTING,
            conversionId: CONVERSION
        });
        expect(doubles.service.accept).not.toHaveBeenCalled();
        expect(doubles.service.decline).not.toHaveBeenCalled();
    });
});

describe('a support session', () => {
    it.each([
        [ACCEPT, { planHash: 'hash' }],
        [DECLINE, undefined]
    ])('cannot answer for the owner: %s', async (path, body) => {
        expect(await call('POST', path, body, 'support')).toMatchObject({
            status: 403,
            error: { code: 'FORBIDDEN', reason: 'ACT_AS_FORBIDDEN' }
        });
        expect(called()).toBe(false);
    });

    it('may ask for it and see it', async () => {
        expect((await call('POST', REQUESTS, { sourceIds: [] }, 'support')).status).toBe(201);
        expect((await call('GET', `${LISTING}/conversion`, undefined, 'support')).status).toBe(200);
    });
});

describe('POST /:id/conversion-requests', () => {
    it.each([
        ['no origins convert the listing', { sourceIds: [] }, 'SINGLE', 'CONVERT', 'COMPLEX'],
        ['origins join it', { sourceIds: [SOURCE] }, 'SINGLE', 'MERGE', 'COMPLEX'],
        ['a hotel stays a hotel', { sourceIds: [SOURCE] }, 'HOTEL', 'MERGE', 'HOTEL'],
        [
            'the family may be chosen',
            { sourceIds: [], targetFamily: 'HOTEL' },
            'SINGLE',
            'CONVERT',
            'HOTEL'
        ]
    ])('%s', async (_name, body, family, kind, targetFamily) => {
        doubles.readOwnListing.mockResolvedValue({ id: LISTING, family });

        const answer = await call('POST', REQUESTS, { ...body, note: 'Hola' });

        expect(answer).toEqual({ status: 201, data: { ...own, alreadyExisted: false } });
        expect(doubles.service.requestConversion).toHaveBeenCalledExactlyOnceWith({
            actor: expect.objectContaining({ id: OWNER }),
            input: {
                kind,
                targetId: LISTING,
                sourceIds: body.sourceIds,
                targetFamily,
                note: 'Hola'
            }
        });
    });

    it('answers 200 with the one that was open (AC-17.3)', async () => {
        doubles.service.requestConversion.mockResolvedValue({
            conversion: row,
            alreadyExisted: true
        });
        expect(await call('POST', REQUESTS, { sourceIds: [SOURCE] })).toEqual({
            status: 200,
            data: { ...own, alreadyExisted: true }
        });
    });

    it.each([
        [422, 'FAMILY_NOT_AVAILABLE'],
        [422, 'CONVERSION_SOURCES_INVALID']
    ])('answers %i %s', async (status, code) => {
        doubles.service.requestConversion.mockRejectedValue(
            new ServiceError(code as never, 'Refused', undefined, code)
        );
        expect(await call('POST', REQUESTS, { sourceIds: [] })).toMatchObject({
            status,
            error: { code, reason: code }
        });
    });
});

describe('GET /:id/conversion', () => {
    it.each([
        'SENT',
        'ACCEPTED'
    ])('%s: the preview and the hash, and nothing of the team', async (status) => {
        doubles.findOwnOpenConversion.mockResolvedValue({ ...row, status });

        const answer = await call('GET', `${LISTING}/conversion`);

        expect(answer).toEqual({
            status: 200,
            data: { ...own, status, preview, planHash: 'stored-hash' }
        });
    });

    it.each(['REQUESTED', 'PREPARED'])('%s: nothing to see yet', async (status) => {
        doubles.findOwnOpenConversion.mockResolvedValue({ ...row, status });

        expect((await call('GET', `${LISTING}/conversion`)).data).toEqual({
            ...own,
            status,
            preview: null,
            planHash: null
        });
        expect(doubles.service.preview).not.toHaveBeenCalled();
    });

    it('nothing to accept once the listings changed after it was sent', async () => {
        doubles.service.preview.mockResolvedValue({ preview, planHash: 'another-hash' });
        expect((await call('GET', `${LISTING}/conversion`)).data).toMatchObject({
            status: 'SENT',
            preview: null,
            planHash: null
        });
    });

    it('null without one', async () => {
        doubles.findOwnOpenConversion.mockResolvedValue(null);
        expect(await call('GET', `${LISTING}/conversion`)).toEqual({ status: 200, data: null });
    });

    it('has no preview while the plan does not fit, but does not hide a failure', async () => {
        for (const code of ['CONVERSION_STALE', 'CONVERSION_SOURCES_INVALID', 'NOT_FOUND']) {
            doubles.service.preview.mockRejectedValueOnce(new ServiceError(code as never, 'No'));
            expect((await call('GET', `${LISTING}/conversion`)).data, code).toMatchObject({
                status: 'SENT',
                preview: null,
                planHash: null
            });
        }
        doubles.service.preview.mockRejectedValueOnce(new Error('Broken'));
        expect((await call('GET', `${LISTING}/conversion`)).status).toBe(500);
    });
});

describe('the answer of the owner', () => {
    it('passes the hash they saw, and answers the new status', async () => {
        expect(await call('POST', ACCEPT, { planHash: 'hash' })).toEqual({
            status: 200,
            data: { ...own, status: 'ACCEPTED' }
        });
        expect(doubles.service.accept).toHaveBeenCalledExactlyOnceWith({
            actor: expect.objectContaining({ id: OWNER }),
            conversionId: CONVERSION,
            planHash: 'hash'
        });
        expect(await call('POST', DECLINE)).toEqual({
            status: 200,
            data: { ...own, status: 'DECLINED' }
        });
    });

    it.each([
        undefined,
        {},
        { planHash: '' },
        { planHash: 'hash', force: true }
    ])('needs a hash to accept: %j', async (body) => {
        expect((await call('POST', ACCEPT, body)).status).toBe(400);
        expect(doubles.service.accept).not.toHaveBeenCalled();
    });
});
