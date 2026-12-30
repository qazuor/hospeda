/**
 * The conversion routes of the admin (HOS-4054): the permission comes before anything is looked for,
 * what each refusal answers, which requests are taken, and that the other routes of the listings
 * still resolve. What they write is in
 * `test/integration/listing-publication/conversion-*-routes.integration.test.ts`.
 */
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core/types';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const ADMIN = '11111111-1111-4111-8111-111111111111';
const EXISTING = '33333333-3333-4333-8333-333333333333';
const MISSING = '44444444-4444-4444-8444-444444444444';
const LISTING = '55555555-5555-4555-8555-555555555555';
const SOURCE = '66666666-6666-4666-8666-666666666666';

const doubles = vi.hoisted(() => ({
    service: {
        requestConversion: vi.fn(),
        propose: vi.fn(),
        preview: vi.fn(),
        savePlan: vi.fn(),
        send: vi.fn(),
        cancel: vi.fn()
    },
    apply: vi.fn(),
    listPage: vi.fn(),
    readForStaff: vi.fn()
}));
vi.mock('../../../../src/services/accommodation-conversion/conversion.service', () => ({
    conversionService: doubles.service
}));
vi.mock('../../../../src/services/accommodation-conversion/apply-conversion', () => ({
    applyConversionFromRoute: doubles.apply
}));
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    readConversionForStaff: doubles.readForStaff
}));
vi.mock('@repo/db', async () => ({
    ...(await import('../../../helpers/mocks/db-mock')).createDbMock(),
    accommodationConversionModel: { listPage: doubles.listPage }
}));

const { createErrorHandler } = await import('../../../../src/middlewares/response.js');
const { createGuestActor } = await import('../../../../src/utils/actor.js');
const { adminAccommodationRoutes } = await import(
    '../../../../src/routes/accommodation/admin/index.js'
);

type As = 'admin' | 'editor' | 'guest';
/** Everything an editor of listings may do, except converting. */
const EDITOR = [
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.ACCOMMODATION_VIEW_ALL,
    PermissionEnum.ACCOMMODATION_UPDATE_ANY
];
async function call(method: string, path: string, body?: unknown, as: As = 'admin') {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((ctx, next) => {
        ctx.set(
            'actor',
            (as === 'guest'
                ? createGuestActor()
                : {
                      id: ADMIN,
                      roles: [],
                      permissions:
                          as === 'admin'
                              ? [...EDITOR, PermissionEnum.ACCOMMODATION_CONVERT]
                              : EDITOR
                  }) as never
        );
        return next();
    });
    app.route('/', adminAccommodationRoutes);
    const response = await app.request(path, {
        method,
        headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const { metadata: _metadata, ...answer } = (await response.json()) as Record<string, never>;
    return { status: response.status, ...answer } as {
        status: number;
        data?: Record<string, unknown>;
        error?: { code: string; reason?: string; details?: unknown };
    };
}

const row = {
    id: EXISTING,
    kind: 'CONVERT',
    status: 'SENT',
    ownerId: ADMIN,
    targetAccommodationId: LISTING,
    targetFamily: 'COMPLEX',
    note: null,
    plan: { groups: [] },
    planHash: 'hash',
    preparedById: null,
    preparedAt: null,
    acceptedAt: null,
    acceptedById: null,
    appliedAt: null,
    appliedById: null,
    snapshot: { listings: ['private'] },
    result: null,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    createdById: null,
    updatedById: null
};
const request = {
    kind: 'MERGE',
    targetId: LISTING,
    sourceIds: [SOURCE],
    targetFamily: 'COMPLEX'
};
const plan = {
    family: 'COMPLEX',
    type: 'CABIN',
    unitNoun: 'CABIN',
    texts: { name: LISTING, summary: LISTING, description: LISTING },
    groups: [
        {
            id: SOURCE,
            sourceListingId: LISTING,
            name: 'Cabin',
            saleMode: 'UNIT',
            priceMinor: 100,
            currency: 'ARS',
            capacity: 2,
            bedrooms: 1,
            bathrooms: 1,
            bathroomKind: 'PRIVATE',
            beds: [],
            areaM2: null
        }
    ],
    units: [{ id: MISSING, groupId: SOURCE, name: 'One', sourceListingId: LISTING }],
    amenities: [],
    addedFeatureIds: [],
    photos: [],
    coverPhotoId: null,
    verifiedAddresses: [],
    priceCorrections: []
};
/** Every route that names a conversion. */
const onConversion = [
    ['GET', '', undefined],
    ['PUT', '/plan', { plan }],
    ['GET', '/preview', undefined],
    ['POST', '/send', undefined],
    ['POST', '/cancel', undefined],
    ['POST', '/apply', undefined]
] as const;
const called = () =>
    [...Object.values(doubles.service), doubles.apply, doubles.listPage, doubles.readForStaff].some(
        (double) => double.mock.calls.length > 0
    );

beforeEach(() => {
    vi.clearAllMocks();
    for (const double of [
        doubles.service.savePlan,
        doubles.service.send,
        doubles.service.cancel,
        doubles.apply
    ]) {
        double.mockResolvedValue(row);
    }
    doubles.service.propose.mockResolvedValue(plan);
    doubles.readForStaff.mockResolvedValue({ conversion: row, listings: [] });
});

describe('without the permission (AC-19.3)', () => {
    it.each(
        onConversion
    )('%s /conversions/:id%s answers the same 403 whether it exists or not', async (method, path, body) => {
        const answers = [];
        for (const id of [EXISTING, MISSING, 'not-an-id']) {
            answers.push(await call(method, `/conversions/${id}${path}`, body, 'editor'));
        }

        expect(answers[0]).toMatchObject({ status: 403, error: { code: 'FORBIDDEN' } });
        expect(answers[1]).toEqual(answers[0]);
        expect(answers[2]).toEqual(answers[0]);
        expect(called()).toBe(false);
    });

    it.each([
        ['GET', undefined],
        ['POST', request],
        ['POST', { bad: true }]
    ])('%s /conversions answers 403, and 401 to a guest', async (method, body) => {
        expect((await call(method, '/conversions', body, 'editor')).status).toBe(403);
        expect((await call(method, '/conversions', body, 'guest')).status).toBe(401);
        expect(called()).toBe(false);
    });
});

describe('what each refusal answers', () => {
    it.each([
        [404, 'NOT_FOUND'],
        [409, 'CONVERSION_NOT_ACCEPTED'],
        [409, 'CONVERSION_STALE'],
        [409, 'CONVERSION_PLAN_REQUIRED'],
        [409, 'CONVERSION_ALREADY_APPLIED'],
        [409, 'CALENDAR_ALREADY_CONNECTED'],
        [422, 'CONVERSION_SOURCES_INVALID'],
        [422, 'CONVERSION_ADDRESS_MISMATCH'],
        [422, 'CONVERSION_CURRENCY_MISMATCH']
    ])('%i %s, on every move', async (status, code) => {
        const refusal = new ServiceError(code as never, 'Refused', { family: 'X' }, code);
        for (const double of [
            doubles.service.savePlan,
            doubles.service.preview,
            doubles.service.send,
            doubles.service.cancel,
            doubles.apply,
            doubles.readForStaff
        ]) {
            double.mockRejectedValue(refusal);
        }

        for (const [method, path, body] of onConversion) {
            expect(await call(method, `/conversions/${EXISTING}${path}`, body)).toMatchObject({
                status,
                error: { code, reason: code }
            });
        }
    });

    it('publishes the details only of the codes of the closed list', async () => {
        const details = { reason: 'DELETED', listingIds: [LISTING] };
        const detailsOf = async (code: string) => {
            doubles.service.send.mockRejectedValue(
                new ServiceError(code as never, 'Refused', details, code)
            );
            return (await call('POST', `/conversions/${EXISTING}/send`)).error?.details;
        };

        expect(await detailsOf('CONVERSION_SOURCES_INVALID')).toEqual(details);
        expect(await detailsOf('CONVERSION_ADDRESS_MISMATCH')).toBeUndefined();
    });

    it('503 with its reason when the application kept losing a race', async () => {
        doubles.apply.mockRejectedValue(
            new ServiceError(
                ServiceErrorCode.SERVICE_UNAVAILABLE,
                'Busy',
                undefined,
                'CONVERSION_APPLY_BUSY'
            )
        );

        expect(await call('POST', `/conversions/${EXISTING}/apply`)).toMatchObject({
            status: 503,
            error: { code: 'SERVICE_UNAVAILABLE', reason: 'CONVERSION_APPLY_BUSY' }
        });
    });
});

describe('what each route takes', () => {
    it.each(
        onConversion
    )('%s /conversions/:id%s refuses a malformed id', async (method, path, body) => {
        expect(await call(method, `/conversions/not-an-id${path}`, body)).toMatchObject({
            status: 400,
            error: { code: 'VALIDATION_ERROR' }
        });
        expect(called()).toBe(false);
    });

    it.each([
        ['the hash of the plan', { plan, planHash: 'mine' }],
        ['an unknown key in the plan', { plan: { ...plan, force: true } }],
        ['a plan that contradicts itself', { plan: { ...plan, coverPhotoId: SOURCE } }],
        ['no plan', {}]
    ])('PUT /plan answers 400 to %s', async (_name, body) => {
        expect((await call('PUT', `/conversions/${EXISTING}/plan`, body)).status).toBe(400);
        expect(doubles.service.savePlan).not.toHaveBeenCalled();
    });

    it('PUT /plan hands over the plan as it came', async () => {
        expect((await call('PUT', `/conversions/${EXISTING}/plan`, { plan })).status).toBe(200);
        expect(doubles.service.savePlan).toHaveBeenCalledExactlyOnceWith({
            actor: expect.objectContaining({ id: ADMIN }),
            conversionId: EXISTING,
            input: { plan }
        });
    });

    it.each([
        [201, false],
        [200, true]
    ])('POST /conversions answers %i when it already existed is %s', async (status, alreadyExisted) => {
        doubles.service.requestConversion.mockResolvedValue({ conversion: row, alreadyExisted });

        const answer = await call('POST', '/conversions', request);

        expect(answer).toMatchObject({ status, data: { id: EXISTING, alreadyExisted } });
        expect(doubles.service.requestConversion.mock.calls[0]?.[0].input).toEqual(request);
    });

    it('GET /conversions passes the page and the status, and refuses others', async () => {
        doubles.listPage.mockResolvedValue({ items: [], total: 0 });

        expect((await call('GET', '/conversions?page=2&pageSize=5&status=SENT')).status).toBe(200);
        expect(doubles.listPage).toHaveBeenCalledExactlyOnceWith({
            page: 2,
            pageSize: 5,
            status: 'SENT'
        });
        for (const query of ['status=OPEN', 'limit=3']) {
            expect((await call('GET', `/conversions?${query}`)).status).toBe(400);
        }
    });
});

describe('GET /conversions/:id', () => {
    it('never answers the copy of the listings, and the proposal only while it is open', async () => {
        const open = await call('GET', `/conversions/${EXISTING}`);
        doubles.readForStaff.mockResolvedValue({
            conversion: { ...row, status: 'APPLIED' },
            listings: []
        });
        const closed = await call('GET', `/conversions/${EXISTING}`);

        expect(open.data).toMatchObject({ plan: row.plan, proposal: { family: 'COMPLEX' } });
        expect(open.data).not.toHaveProperty('snapshot');
        expect(closed.data).toMatchObject({ status: 'APPLIED', proposal: null });
        expect(doubles.service.propose).toHaveBeenCalledOnce();
    });

    it('is still read when the listings allow no proposal, but not over a failure', async () => {
        doubles.service.propose.mockRejectedValueOnce(
            new ServiceError(ServiceErrorCode.CONVERSION_SOURCES_INVALID, 'No')
        );
        expect(await call('GET', `/conversions/${EXISTING}`)).toMatchObject({
            status: 200,
            data: { proposal: null }
        });
        doubles.service.propose.mockRejectedValueOnce(new Error('Broken'));
        expect((await call('GET', `/conversions/${EXISTING}`)).status).toBe(500);
    });
});

describe('the other routes of the listings', () => {
    it('`conversions` is not the id of a listing, and an id still is one', () => {
        const paths = adminAccommodationRoutes.routes
            .filter(({ method }) => method === 'GET')
            .map(({ path }) => path);
        const last = (path: string) => paths.lastIndexOf(path);
        const first = (path: string) => paths.indexOf(path);

        expect(first('/:id')).toBeGreaterThan(last('/conversions'));
        expect(first('/:id')).toBeGreaterThan(-1);
        for (const literal of ['/options', '/videos/review', '/location-duplicates']) {
            expect(first(literal), literal).toBeGreaterThan(-1);
            expect(first(literal), literal).toBeLessThan(first('/:id'));
        }
    });
});
